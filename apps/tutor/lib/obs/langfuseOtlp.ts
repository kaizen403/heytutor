import { randomBytes } from "node:crypto";

type AttributeValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: Array<{ stringValue: string }> } };
type Attribute = { key: string; value: AttributeValue };

interface Observation {
  traceId: string;
  name: string;
  type: "span" | "generation";
  startMs: number;
  endMs?: number;
  spanId?: string;
  parentSpanId?: string;
  traceAttributes: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  input?: string;
  output?: string;
  model?: string;
  usage?: Record<string, number | undefined>;
  cost?: Record<string, number>;
  level?: string;
}

function attribute(key: string, value: unknown): Attribute[] {
  if (value == null) return [];
  if (key === "langfuse.trace.tags" && Array.isArray(value)) {
    return [{ key, value: { arrayValue: { values: value.map(tag => ({ stringValue: String(tag) })) } } }];
  }
  if (typeof value === "boolean") return [{ key, value: { boolValue: value } }];
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? [{ key, value: { intValue: String(value) } }]
      : [{ key, value: { doubleValue: value } }];
  }
  return [{ key, value: { stringValue: typeof value === "string" ? value : JSON.stringify(value) } }];
}

const nanos = (ms: number) => (BigInt(Math.trunc(ms)) * 1_000_000n).toString();
export const observationId = () => randomBytes(8).toString("hex");

function serializeSpan(observation: Observation) {
  const attrs: Record<string, unknown> = {
    ...observation.traceAttributes,
    "langfuse.observation.type": observation.type,
    "langfuse.observation.input": observation.input,
    "langfuse.observation.output": observation.output,
    "langfuse.observation.model.name": observation.model,
    "langfuse.observation.usage_details": observation.usage,
    "langfuse.observation.cost_details": observation.cost,
    "langfuse.observation.level": observation.level,
  };
  for (const [key, value] of Object.entries(observation.metadata ?? {})) {
    attrs[`langfuse.observation.metadata.${key}`] = value;
  }

  const startMs = observation.startMs;
  return {
    traceId: observation.traceId,
    spanId: observation.spanId ?? observationId(),
    parentSpanId: observation.parentSpanId,
    name: observation.name,
    kind: 1,
    startTimeUnixNano: nanos(startMs),
    endTimeUnixNano: nanos(Math.max(startMs, observation.endMs ?? startMs)),
    attributes: Object.entries(attrs).flatMap(([key, value]) => attribute(key, value)),
  };
}

const MAX_PENDING_SPANS = 1_000;
const EXPORT_BATCH_SIZE = 24;
const pending: Array<ReturnType<typeof serializeSpan>> = [];
let flushing: Promise<void> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelayMs = 1_000;

type ExportConfig = { host: string; publicKey: string; secretKey: string };

function retryLater(config: ExportConfig): void {
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void flushObservations(config);
  }, retryDelayMs);
  retryTimer.unref();
  retryDelayMs = Math.min(retryDelayMs * 2, 30_000);
}

export function enqueueObservation(observation: Observation): void {
  if (!Number.isFinite(observation.startMs) || (observation.endMs !== undefined && !Number.isFinite(observation.endMs))) return;
  if (pending.length < MAX_PENDING_SPANS) pending.push(serializeSpan(observation));
}

export async function flushObservations(config: ExportConfig): Promise<void> {
  if (flushing) return flushing;
  if (pending.length === 0 || retryTimer) return;

  const authorization = "Basic " + Buffer.from(`${config.publicKey}:${config.secretKey}`).toString("base64");
  flushing = (async () => {
    const signal = AbortSignal.timeout(3_000);
    while (pending.length > 0 && !signal.aborted) {
      const spans = pending.slice(0, EXPORT_BATCH_SIZE);
      const body = { resourceSpans: [{ scopeSpans: [{ scope: { name: "accelute-tutor" }, spans }] }] };
      try {
        const response = await fetch(`${config.host.replace(/\/$/, "")}/api/public/otel/v1/traces`, {
          method: "POST",
          headers: { Authorization: authorization, "Content-Type": "application/json", "x-langfuse-ingestion-version": "4" },
          body: JSON.stringify(body),
          signal,
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          console.warn("[langfuse] OTLP export failed", response.status);
          if (response.status === 408 || response.status === 429 || response.status >= 500) break;
        } else {
          const result = await response.json().catch(() => null) as { partialSuccess?: { rejectedSpans?: number | string } } | null;
          if (Number(result?.partialSuccess?.rejectedSpans) > 0) console.warn("[langfuse] OTLP rejected spans");
        }
        // Accepted spans (including partial success) and permanent failures
        // cannot be replayed as a batch. Retry only unacknowledged work.
        pending.splice(0, spans.length);
        retryDelayMs = 1_000;
      } catch {
        console.warn("[langfuse] OTLP export failed");
        break;
      }
    }
    if (pending.length > 0) retryLater(config);
  })().finally(() => { flushing = undefined; });
  return flushing;
}
