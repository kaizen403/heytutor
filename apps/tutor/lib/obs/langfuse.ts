import type { TtsProvider } from "../tts/providerConfig";
import { randomUUID } from "crypto";
import { enqueueObservation, flushObservations, observationId } from "./langfuseOtlp";
import { resolveFireworksModel } from "@/lib/llm/fireworksModels";
import { resolveLlmEndpoint } from "@/lib/llm/llmProvider";
import { langfuseTraceId, scopedSessionId } from "./traceOwnership";
import { TraceTagRegistry } from "./traceTags";
import {
  calculateLlmCostDetails,
  calculateTtsCostDetails,
  type CostDetails,
} from "./usageCost";

const traceTags = new TraceTagRegistry();

function getConfig() {
  const flag = process.env.LANGFUSE_ENABLED;
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  const host = process.env.LANGFUSE_HOST ?? process.env.LANGFUSE_BASE_URL;
  return flag !== "false" && flag !== "0" && publicKey && secretKey && host
    ? { host, publicKey, secretKey } : null;
}

export function isLangfuseConfigured(): boolean {
  return getConfig() !== null;
}

export function genTraceId(): string {
  return randomUUID();
}

function buildTraceTags(extra?: string[]): string[] {
  const env = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development";
  return [`env:${env}`, `llm:${resolveLlmEndpoint().provider}`, ...(extra ?? [])];
}

export interface TurnTrace {
  traceId: string;
  observation: {
    traceId: string;
    name: string;
    startMs: number;
    traceAttributes: Record<string, unknown>;
    input?: string;
  } | null;
  plannerRequestId?: string;
  model: string;
}

export interface StartTurnTraceParams {
  userId?: string;
  sessionId?: string;
  /** Parent-trace input: the student question. Omit when attaching so a planner prompt cannot replace it. */
  input?: string;
  /** Observation input: the prompt this generation actually sent. */
  generationInput?: string;
  traceId?: string;
  mock?: boolean;
  model?: string;
  name?: string;
  generationName?: string;
  /** A planner's `x-planner-request-id`, so a later client report can update this generation. */
  plannerRequestId?: string;
  tags?: string[];
}

function traceContext(userId: string | undefined, traceId: string, sessionId?: string, name = "tutor-turn", tags?: string[]) {
  const id = langfuseTraceId(traceId, userId);
  return {
    traceId: id,
    traceAttributes: {
      "langfuse.trace.name": name,
      "langfuse.user.id": userId,
      "langfuse.session.id": userId && sessionId ? scopedSessionId(userId, sessionId) : sessionId,
      "langfuse.environment": process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
      "langfuse.release": process.env.SENTRY_RELEASE,
      "langfuse.trace.tags": tags ?? traceTags.appendKnown(id, []) ?? buildTraceTags(),
    },
  };
}

export function startTurnTrace({
  userId,
  sessionId,
  input,
  generationInput,
  traceId = genTraceId(),
  mock = false,
  model,
  name = "tutor-turn",
  generationName = "fireworks-llm",
  plannerRequestId,
  tags,
}: StartTurnTraceParams): TurnTrace | null {
  if (!getConfig()) return null;

  const id = langfuseTraceId(traceId, userId);
  const currentTags = traceTags.remember(id, buildTraceTags([...(tags ?? []), ...(mock ? ["mock"] : [])]));
  const observation = {
    ...traceContext(userId, traceId, sessionId, name, currentTags),
    name: generationName,
    input: generationInput ?? input,
    startMs: Date.now(),
  };
  return { traceId, observation, model: model ?? resolveFireworksModel(), plannerRequestId };
}

export interface EndLlmGenerationParams {
  /** Server-selected planner tier; standard remains unchanged. */
  costMultiplier?: 1 | 2;
  output: string;
  usageDetails?: {
    input?: number;
    output?: number;
    total?: number;
    cachedInput?: number;
  };
  metadata?: Record<string, unknown>;
  mock?: boolean;
  /** Actual upstream model when it differs from the generation's start model. */
  model?: string;
  /**
   * Planner/continuation generations must not replace the parent lesson text
   * or overwrite `llm_cost_usd` with a single-call slice.
   */
  updateTrace?: boolean;
  level?: TurnEventLevel;
}

function zeroCostDetails(): CostDetails {
  return { input: 0, output: 0, total: 0 };
}

export function endLlmGeneration(
  turn: TurnTrace | null,
  {
    output,
    usageDetails,
    metadata,
    mock = false,
    model,
    updateTrace = true,
    level,
    costMultiplier = 1,
  }: EndLlmGenerationParams,
): void {
  if (!turn?.observation) return;
  const observation = turn.observation;
  turn.observation = null;
  if (model) turn.model = model;

  const baseCost = mock ? zeroCostDetails() : usageDetails
    ? calculateLlmCostDetails(usageDetails, { model: turn.model }) : undefined;
  const cost = baseCost && Object.fromEntries(Object.entries(baseCost).map(([key, value]) => [key, value * costMultiplier]));
  enqueueObservation({
    ...observation,
    type: "generation",
    model: turn.model,
    endMs: Date.now(),
    output,
    level,
    usage: usageDetails,
    cost,
    metadata: {
      ...metadata,
      ...(turn.plannerRequestId ? { planner_request_id: turn.plannerRequestId } : {}),
      ...(cost ? { pricing_source: mock ? "mock" : "env" } : {}),
      ...(updateTrace && cost && !mock ? {
        llm_cost_usd: cost.total,
        llm_input_tokens: usageDetails?.input,
        llm_output_tokens: usageDetails?.output,
        llm_model: turn.model,
      } : {}),
    },
  });
}

export interface RecordTtsSpanParams {
  userId?: string;
  traceId?: string;
  sessionId?: string;
  characters: number;
  model: string;
  voiceId: string;
  provider?: TtsProvider;
  transport: "http" | "ws" | "browser-fallback";
  latencyMs?: number;
}

export function recordTtsSpan({
  userId,
  traceId,
  sessionId,
  characters,
  model,
  voiceId,
  provider,
  transport,
  latencyMs,
}: RecordTtsSpanParams): void {
  if (!getConfig() || !traceId || characters <= 0) return;

  const endMs = Date.now();
  const cost = transport === "browser-fallback"
    ? { characters: 0, total: 0 }
    : calculateTtsCostDetails(characters, { model, provider });
  enqueueObservation({
    ...traceContext(userId, traceId, sessionId), name: "tts-segment", type: "generation", model,
    startMs: endMs - Math.max(0, latencyMs ?? 0), endMs, usage: { characters }, cost,
    metadata: {
      voice_id: voiceId, provider, transport, latency_ms: latencyMs, tts_cost_usd: cost.total,
      pricing_source: transport === "browser-fallback" ? "free" : "env",
    },
  });
}

export type TurnEventLevel = "DEFAULT" | "DEBUG" | "WARNING" | "ERROR";

export interface TurnTelemetryEvent {
  name: string;
  startTime: string;
  endTime: string;
  metadata?: Record<string, unknown>;
  parentName?: string;
  level?: TurnEventLevel;
}

export interface RecordTurnEventsParams {
  userId?: string;
  traceId: string;
  sessionId?: string;
  events: TurnTelemetryEvent[];
}

export interface UpdateTurnTraceParams {
  userId?: string;
  traceId: string;
  sessionId?: string;
  metadata: Record<string, unknown>;
  tags?: string[];
}

export function recordTurnEvents({ userId, traceId, sessionId, events }: RecordTurnEventsParams): void {
  if (!getConfig() || !traceId) return;

  const context = traceContext(userId, traceId, sessionId);
  const rootEvents = events.filter(event => !event.parentName);
  const spanIds = new Map<string, string>();
  for (const event of [...rootEvents, ...events.filter(event => event.parentName)]) {
    const spanId = observationId();
    enqueueObservation({
      ...context, type: "span", spanId, name: event.name, level: event.level, metadata: event.metadata,
      startMs: Date.parse(event.startTime), endMs: Date.parse(event.endTime),
      parentSpanId: event.parentName ? spanIds.get(event.parentName) : undefined,
    });
    spanIds.set(event.name, spanId);
  }
}

export type PlannerAbortReport = "superseded" | "deadline" | "turn_cancelled";

/** V4 observations are immutable. Correlate the client report with the planner request ID. */
export function recordPlannerAbortReason({ userId, traceId, plannerRequestId, abortReason }: {
  userId?: string; traceId: string; plannerRequestId: string; abortReason: PlannerAbortReport;
}): void {
  if (!getConfig() || !traceId) return;
  enqueueObservation({
    ...traceContext(userId, traceId), type: "span", name: "planner-abort-attributed", startMs: Date.now(),
    metadata: { planner_request_id: plannerRequestId, abort_reason: abortReason, abort_reason_source: "client" },
  });
}

export function updateTurnTrace({ userId, traceId, sessionId, metadata, tags }: UpdateTurnTraceParams): void {
  if (!getConfig() || !traceId) return;
  const id = langfuseTraceId(traceId, userId);
  const mergedTags = tags ? traceTags.remember(id, buildTraceTags(tags)) : undefined;
  enqueueObservation({
    ...traceContext(userId, traceId, sessionId, undefined, mergedTags),
    type: "span", name: "turn-telemetry", startMs: Date.now(), metadata,
  });
}

/** Observability must not hold up a turn or surface exporter errors to students. */
export async function flushSafely(): Promise<void> {
  const config = getConfig();
  if (config) await flushObservations(config);
}

export function flushInBackground(): void {
  void flushSafely();
}
