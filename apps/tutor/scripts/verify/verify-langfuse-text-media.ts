import assert from "node:assert/strict";
import { enqueueObservation, flushObservations } from "../../lib/obs/langfuseOtlp";

const originalFetch = globalThis.fetch;
const input = "data: ordinary lesson text";
const traceId = "a".repeat(32);
const rootId = "b".repeat(16);
let posts = 0;
globalThis.fetch = async (url, init) => {
  posts++;
  assert.equal(new URL(String(url)).pathname, "/api/public/otel/v1/traces");
  const spans = JSON.parse(String(init?.body)).resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 2);
  assert.equal(spans[0].startTimeUnixNano, "1000000");
  assert.equal(spans[0].endTimeUnixNano, "2000000");
  assert.equal(spans[1].parentSpanId, spans[0].spanId);
  assert.equal(spans[1].traceId, spans[0].traceId);
  const fields = Object.fromEntries(spans[1].attributes.map(({ key, value }: {
    key: string; value: { stringValue: string };
  }) => [key, value.stringValue]));
  assert.equal(fields["langfuse.observation.input"], input);
  assert.deepEqual(JSON.parse(fields["langfuse.observation.metadata.lesson"]), { input });
  assert.deepEqual(JSON.parse(fields["langfuse.observation.usage_details"]), { input: 3 });
  assert.deepEqual(JSON.parse(fields["langfuse.observation.cost_details"]), { total: 0.001 });
  return Response.json({});
};

async function main() {
  try {
    enqueueObservation({ traceId, spanId: rootId, name: "lesson", type: "span", startMs: 1, endMs: 2, traceAttributes: {} });
    enqueueObservation({
      traceId, parentSpanId: rootId, name: "generation", type: "generation", startMs: 1, endMs: 2, traceAttributes: {},
      input, metadata: { lesson: { input } }, usage: { input: 3 }, cost: { total: 0.001 },
    });
    const config = { host: "https://fake-observability.invalid", publicKey: "synthetic", secretKey: "synthetic" };
    await Promise.all([flushObservations(config), flushObservations(config)]);
    assert.equal(posts, 1);
    console.log("Langfuse OTLP wire format preserves text, hierarchy, timing and pricing");
  } finally { globalThis.fetch = originalFetch; }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
