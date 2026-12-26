import { randomUUID } from "node:crypto";
import { calculateLlmCostDetails, resolveLlmRateLane, type UsageCounts } from "../obs/usageCost";
import { completionTokenCap, providerChatBody, RELAY_HIDDEN_PROMPT_TOKENS, type LlmEndpoint } from "../llm/llmProvider";
import { COMPACT_TEACHING_INSTRUCTION, COMPACT_TEACHING_MAX_TOKENS } from "../llm/teachingTransport";
import { TUTOR_SYSTEM_PROMPT } from "../../../../packages/tutor-core/src/llm/systemPrompt";
import { billingResponse } from "./errors";
import type { SpendActor } from "./actor";
import { acquirePaidCall, getTurnGrant, syncGrantUsdRemaining, type PaidCallKind, type TurnGrant, PAID_CALL_LIMITS } from "./grant";
import { reservePeriodUsage, settlePeriodUsage, loadPeriodBalance, type UsageReservationDenial } from "./ledger";
import { prisma } from "../db/prisma";
import { BILLING_PLANS, isKnownPlanId } from "./catalog";
import { workerErrorCode } from "../obs/workerFailureLog";

export interface PaidUsageReservation {
  /** Fund the cumulative maximum before another upstream attempt dispatches. */
  ensureReserved(totalUsd: number): Promise<Response | null>;
  settle(actualUsd?: number): Promise<void>;
  finish(): Promise<void>;
  cancelBeforeDispatch(): Promise<void>;
}

/** Durable precharge plus finite admission. Only definitely undispatched work
 * may get a full refund. Cancellation/unknown vendor usage keeps the cap. */
export async function reservePaidUsage(input: {
  actor: SpendActor;
  grant?: TurnGrant | null;
  kind: PaidCallKind;
  traceId?: string;
  usd: number;
  keepForTeachingMillicents?: number;
  /** Return a lower opening cost if this logical call can use a smaller request. */
  onInsufficientBudget?: () => number | undefined;
}): Promise<PaidUsageReservation | Response> {
  const grant = input.grant ?? getTurnGrant(input.actor.userId);
  const acquired = grant ? acquirePaidCall(grant, input.kind, input.traceId) : { release: () => {} };
  if (!acquired) return billingResponse("concurrent_limit", null);
  // This helper is called only for configured, real providers. A missing LLM
  // key must not make an independently configured speech provider free.
  const bypass = input.actor.skipGates;
  const reservationTraceId = input.traceId ?? grant?.lessonTraceId ?? randomUUID();
  const unavailable = () => Response.json({ error: "Usage service is temporarily unavailable." }, { status: 503 });
  const retryUnavailable = (error: unknown) => {
    console.error("[billing] retry reservation failed", { error_code: workerErrorCode(error) });
    return unavailable();
  };
  const budgetDenial = async () => {
    if (bypass) return billingResponse("retry_budget", null);
    // Ancillary calls may have no grant, and the account may have changed plan
    // since its grant was minted. A denial must describe the current account.
    const user = await prisma.user.findUnique({ where: { id: input.actor.userId }, select: { planId: true } });
    if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
    const balance = await loadPeriodBalance({ userId: input.actor.userId, planId: isKnownPlanId(user.planId) ? user.planId : BILLING_PLANS.free });
    syncGrantUsdRemaining(input.actor.userId, balance.remainingMillicents);
    return billingResponse(balance.remainingMillicents > 0 ? "retry_budget" : "out_of_credits", balance.remainingPct);
  };
  let millicents = Math.max(1, Math.ceil(input.usd * 1000));
  let reduced = false;
  const tryReducedBudget = () => {
    if (reduced) return false;
    const usd = input.onInsufficientBudget?.();
    if (usd === undefined) return false;
    const smaller = Math.max(1, Math.ceil(usd * 1000));
    if (!Number.isSafeInteger(smaller) || smaller >= millicents || smaller > 100_000) return false;
    reduced = true;
    millicents = smaller;
    return true;
  };
  let receipt: Awaited<ReturnType<typeof reservePeriodUsage>> = null;
  try {
    if (!Number.isSafeInteger(millicents)) { acquired.release(); return unavailable(); }
    if (millicents > 100_000 && !tryReducedBudget()) {
      acquired.release();
      return await budgetDenial();
    }
    // Ancillary work (notes and suggestions) can start without a lesson grant.
    // Its allowance still comes from the authenticated account's server state.
    let planId = grant?.planId;
    if (!bypass && !planId) {
      const user = await prisma.user.findUnique({ where: { id: input.actor.userId }, select: { planId: true } });
      if (!user) { acquired.release(); return Response.json({ error: "unauthorized" }, { status: 401 }); }
      planId = isKnownPlanId(user.planId) ? user.planId : BILLING_PLANS.free;
    }
    let denial: UsageReservationDenial | undefined;
    if (!bypass) {
      const reserve = () => reservePeriodUsage({
        userId: input.actor.userId, planId: planId ?? BILLING_PLANS.free,
        traceId: reservationTraceId,
        kind: input.kind, millicents, maxCalls: PAID_CALL_LIMITS[input.kind],
        keepForTeachingMillicents: input.keepForTeachingMillicents,
        onDenied: reason => { denial = reason; },
      });
      receipt = await reserve();
      if (!receipt && denial === "insufficient_balance" && tryReducedBudget()) {
        denial = undefined;
        receipt = await reserve();
      }
    }
    if (!bypass && !receipt) {
      acquired.release();
      if (denial === "concurrent_limit" || denial === "call_limit") return billingResponse(denial === "call_limit" ? "rate_limited" : "concurrent_limit", null);
      return await budgetDenial();
    }
    if (receipt) syncGrantUsdRemaining(input.actor.userId, receipt.remainingMillicents);
  } catch (error) {
    acquired.release();
    console.error("[billing] paid reservation failed", error);
    return Response.json({ error: "Usage service is temporarily unavailable." }, { status: 503 });
  }
  let finished = false;
  let reservedMillicents = millicents;
  let operation = Promise.resolve();
  const serialize = <T>(run: () => Promise<T>): Promise<T> => {
    const next = operation.then(run);
    operation = next.then(() => undefined, () => undefined);
    return next;
  };
  const ensureReserved = (totalUsd: number): Promise<Response | null> => serialize(async () => {
    if (finished) return unavailable();
    const total = Math.max(1, Math.ceil(totalUsd * 1000));
    if (!Number.isSafeInteger(total)) return unavailable();
    if (total > 100_000) {
      try { return await budgetDenial(); } catch (error) { return retryUnavailable(error); }
    }
    if (total <= reservedMillicents) return null;
    if (bypass) { reservedMillicents = total; return null; }
    if (!receipt) return unavailable();
    try {
      let denial: UsageReservationDenial | undefined;
      const extended = await reservePeriodUsage({
        userId: input.actor.userId, planId: receipt.planId,
        traceId: reservationTraceId, kind: input.kind,
        reservationId: receipt.id, millicents: total - reservedMillicents,
        maxCalls: PAID_CALL_LIMITS[input.kind],
        keepForTeachingMillicents: input.keepForTeachingMillicents,
        onDenied: reason => { denial = reason; },
      });
      if (!extended) return denial === "insufficient_balance" || denial === "request_limit" ? await budgetDenial() : unavailable();
      receipt = extended;
      reservedMillicents = extended.amountMillicents;
      syncGrantUsdRemaining(input.actor.userId, extended.remainingMillicents);
      return null;
    } catch (error) {
      // The existing funded attempt remains charged; no unreserved retry runs.
      return retryUnavailable(error);
    }
  });
  const settle = (usd?: number) => serialize(async () => {
    if (finished) return;
    finished = true;
    try {
      if (receipt) await settlePeriodUsage({
        userId: input.actor.userId, reservationId: receipt.id,
        actualMillicents: usd === undefined ? undefined : Math.max(usd > 0 ? 1 : 0, Math.ceil(usd * 1000)),
      });
      if (receipt) {
        const balance = await loadPeriodBalance({ userId: input.actor.userId, planId: receipt.planId });
        syncGrantUsdRemaining(input.actor.userId, balance.remainingMillicents);
      }
    } finally { acquired.release(); }
  });
  return { ensureReserved, settle, finish: () => settle(), cancelBeforeDispatch: () => settle(0) };
}

export { RELAY_HIDDEN_PROMPT_TOKENS };

/** Text-only input upper bound: at most one token per UTF-8 byte plus protocol
 * overhead. Models/output lengths are exclusively server-selected. */
export function maximumLlmCost(messages: unknown, maxTokens: number, models: readonly string[], attempts = 1): number {
  const input = new TextEncoder().encode(JSON.stringify(messages)).length + 2048;
  return Math.max(...models.map(model => calculateLlmCostDetails({
    input: input + (resolveLlmRateLane(model) === "openai-compat" ? RELAY_HIDDEN_PROMPT_TOKENS : 0),
    output: maxTokens,
  }, { model }).total ?? 0)) * attempts;
}

/** Lower bound for a compact lesson. Live teaching always sends the lesson
 * system prompt, and a compact retry also prepends the brief-lesson instruction.
 * An empty-message quote would admit a turn that the later teaching reservation
 * cannot fund. The final reservation still prices the actual prompt. */
export function minimumTeachingReservation(llm: LlmEndpoint, model: string): number {
  const messages = [
    { role: "system", content: COMPACT_TEACHING_INSTRUCTION },
    { role: "system", content: TUTOR_SYSTEM_PROMPT },
  ];
  const body = providerChatBody({ thinking: { type: "disabled" }, max_tokens: COMPACT_TEACHING_MAX_TOKENS, messages }, llm);
  return Math.max(1, Math.ceil(maximumLlmCost(messages, completionTokenCap(body), [model]) * 1000));
}

export function actualLlmCost(usage: UsageCounts | undefined, model: string): number | undefined {
  if (!usage || typeof usage.input !== "number" || !Number.isFinite(usage.input) || usage.input < 0 ||
    typeof usage.output !== "number" || !Number.isFinite(usage.output) || usage.output < 0) return undefined;
  return calculateLlmCostDetails(usage, { model }).total;
}

/** Release receipt admission for every stream exit, including cancellation.
 * Accounting is already durable when the stream is created. */
export function holdPaidUsage(body: ReadableStream<Uint8Array>, reservation: PaidUsageReservation, unknownCost?: () => number): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) { await reservation.settle(unknownCost?.()); controller.close(); }
        else controller.enqueue(chunk.value);
      } catch (error) { await reservation.settle(unknownCost?.()); controller.error(error); }
    },
    async cancel(reason) {
      try { await reader.cancel(reason); } finally { await reservation.settle(unknownCost?.()); }
    },
  });
}
