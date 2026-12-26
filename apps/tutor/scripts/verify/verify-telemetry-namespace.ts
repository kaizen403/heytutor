import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mock, test } from "node:test";

Object.assign(process.env, {
  LANGFUSE_ENABLED: "1", LANGFUSE_PUBLIC_KEY: "fake-public-key",
  LANGFUSE_SECRET_KEY: "fake-secret-key", LANGFUSE_HOST: "https://fake-observability.invalid",
});
globalThis.fetch = async () => { throw new Error("Only explicitly installed fake observation reads are permitted"); };
const root = resolve(import.meta.dirname, "../..");
const load = createRequire(import.meta.url);
mock.module(resolve(root, "lib/db/prisma.ts"), {
  namedExports: { prisma: { board: { findMany: async () => [{ id: "board-one", userId: "student-one" }] } } },
});
const namespace = load(resolve(root, "lib/obs/traceOwnership.ts")) as typeof import("../../lib/obs/traceOwnership");
const observations = load(resolve(root, "lib/obs/langfuse.ts")) as typeof import("../../lib/obs/langfuse");
const queries = load(resolve(root, "lib/obs/langfuseQuery.ts")) as typeof import("../../lib/obs/langfuseQuery");
const adminCosts = load(resolve(root, "lib/admin/costQueries.ts")) as typeof import("../../lib/admin/costQueries");

test("reusing a retired client trace id cannot target another account's vendor trace", () => {
  const victimId = namespace.scopedTraceId("student-one", "reusable-trace");
  const attackerId = namespace.scopedTraceId("student-two", "reusable-trace");
  assert.notEqual(victimId, attackerId);
  assert.match(victimId, /^[a-f0-9]{64}$/);
  assert.notEqual(victimId, namespace.scopedSessionId("student-one", "reusable-trace"));
});

test("LLM, speech, and client events use the same authenticated vendor trace and session", async () => {
  type Span = { traceId: string; name: string; attributes: Array<{ key: string; value: { stringValue: string } }> };
  const sent: Span[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/api/public/otel/v1/traces");
    assert.equal(new Headers(init?.headers).get("x-langfuse-ingestion-version"), "4");
    sent.push(...JSON.parse(String(init?.body)).resourceSpans[0].scopeSpans[0].spans);
    return Response.json({});
  };
  const context = { userId: "student-one", traceId: "reusable-trace", sessionId: "board-one" };
  observations.endLlmGeneration(observations.startTurnTrace(context), { output: "example" });
  observations.recordTtsSpan({ ...context, characters: 10, model: "sonic-3", voiceId: "fake", transport: "http" });
  const now = new Date().toISOString();
  observations.recordTurnEvents({ ...context, events: [{ name: "thinking", startTime: now, endTime: now }] });
  observations.updateTurnTrace({ ...context, metadata: { client_telemetry: { cancelled: true } } });
  await observations.flushSafely();
  assert.equal(sent.length, 4);
  const id = namespace.langfuseTraceId(context.traceId, context.userId);
  assert.match(id, /^[a-f0-9]{32}$/);
  assert(sent.every(row => row.traceId === id));
  const session = (row: Span) => row.attributes.find(attr => attr.key === "langfuse.session.id")?.value.stringValue;
  assert(sent.every(row => session(row) === namespace.scopedSessionId(context.userId, context.sessionId)));
  observations.updateTurnTrace({ ...context, userId: "student-two", metadata: {} });
  await observations.flushSafely();
  assert.notEqual(sent.at(-1)?.traceId, id);
  assert.notEqual(session(sent.at(-1)!), session(sent[0]!));
});

function usage(sessionId: string, traceId: string) {
  return { id: "fake-observation", name: "tts-segment", type: "GENERATION", model: "sonic-3", sessionId, traceId, usageDetails: { characters: 1000 } };
}

function servePagedObservations(rows: ReturnType<typeof usage>[], column: "traceId" | "sessionId" = "traceId") {
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/api/public/v2/observations");
    const filter = JSON.parse(url.searchParams.get("filter") ?? "[]") as Array<{ value: string[] }>;
    const matching = rows.filter(row => filter[0]?.value.includes(row[column]));
    const offset = Number(url.searchParams.get("cursor") ?? 0);
    const next = offset + Number(url.searchParams.get("limit"));
    return Response.json({ data: matching.slice(offset, next), meta: {
      cursor: next < matching.length ? String(next) : null,
    } });
  };
}

test("the admin trace cost lookup resolves raw persisted ids to the owner-scoped observation", async () => {
  const traceId = namespace.scopedTraceId("student-one", "reusable-trace");
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://fake-observability.invalid");
    assert.equal(url.pathname, "/api/public/v2/observations");
    const filter = JSON.parse(url.searchParams.get("filter") ?? "[]") as Array<{ column: string; value: string[] }>;
    assert.equal(filter[0]?.column, "traceId");
    assert(filter[0]?.value.includes(traceId));
    return Response.json({ data: [usage("board-one", traceId)] });
  };
  const result = await queries.fetchRunCostForTraces(["reusable-trace"], new Map([["reusable-trace", "student-one"]]));
  assert.equal(result.error, undefined);
  assert.equal(result.byTraceId["reusable-trace"]?.observationTraceId, traceId);
  assert((result.byTraceId["reusable-trace"]?.ttsUsd ?? 0) > 0);
});

test("admin board cost lookup maps owner-scoped session reports back to the stored board", async () => {
  const sessionId = namespace.scopedSessionId("student-one", "board-one");
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://fake-observability.invalid");
    const filter = JSON.parse(url.searchParams.get("filter") ?? "[]") as Array<{ value: string[] }>;
    assert(filter[0]?.value.includes(sessionId));
    return Response.json({ data: [usage(sessionId, "trace-one")] });
  };
  const result = await queries.fetchRunCostForSessions(["board-one"]);
  assert.equal(result.error, undefined);
  assert.equal(result.report.bySession[0]?.sessionId, "board-one");
  assert((result.report.bySession[0]?.ttsUsd ?? 0) > 0);
});

test("a syllabus batch larger than the observation page budget retains every lecture cost", async () => {
  const ids = Array.from({ length: 40 }, (_, index) => `lecture-${index}`);
  const rows = ids.flatMap(sessionId => Array.from({ length: 80 }, (_, index) => ({
    ...usage(sessionId, `trace-${sessionId}`), id: `${sessionId}-${index}`,
  })));
  servePagedObservations(rows, "sessionId");
  const result = await queries.fetchRunCostForSessions(ids);
  assert.equal(result.error, undefined);
  assert.equal(result.report.bySession.length, 40, "all 40 recorded lectures must show usage");
  assert(result.report.bySession.every(row => row.ttsUsd === 4), "all 80 voice segments count exactly once");
});

test("an oversized lecture cannot undercount itself or hide other lecture costs", async () => {
  const scopedId = namespace.scopedSessionId("student-one", "board-one");
  servePagedObservations([
    ...Array.from({ length: 3001 }, (_, index) => ({ ...usage("oversized", "long-trace"), id: `long-${index}` })),
    usage(scopedId, "scoped-trace"), usage("legacy-board", "legacy-trace"),
  ], "sessionId");
  const result = await queries.fetchRunCostForSessions(["oversized", "board-one", "legacy-board"]);
  assert.equal(result.error, "langfuse_unavailable");
  assert.equal(result.report.bySession.find(row => row.sessionId === "oversized"), undefined);
  assert.equal(result.report.bySession.find(row => row.sessionId === "board-one")?.ttsUsd, 0.05, "split queries preserve owner-scoped session mapping");
  assert.equal(result.report.bySession.find(row => row.sessionId === "legacy-board")?.ttsUsd, 0.05);
});

test("user details retain healthy costs before, within, and after a partial batch", async () => {
  const ids = Array.from({ length: 81 }, (_, index) => `user-board-${index}`);
  const oversizedId = ids[40]!;
  servePagedObservations(ids.flatMap(sessionId => Array.from({ length: sessionId === oversizedId ? 3001 : 1 }, (_, index) => ({
    ...usage(sessionId, `trace-${sessionId}`), id: `${sessionId}-${index}`,
  }))), "sessionId");
  const result = await adminCosts.fetchUserBoardCosts(ids);
  assert.equal(Object.keys(result.byBoardId).length, 80, "one oversized lecture must not erase healthy board costs");
  assert.equal(result.byBoardId[oversizedId], undefined);
  for (const index of [0, 41, 80]) assert.equal(result.byBoardId[ids[index]!]!.ttsUsd, 0.05);
  assert.equal(result.inference.totalUsd, 4);
  assert.equal(result.inference.observations, 80);
  assert.equal(result.inference.error, "langfuse_unavailable");
  assert.equal(result.inference.truncated, true, "the retained total must disclose that usage is incomplete");
});

test("a stalled observation cursor returns unavailable instead of a partial lecture price", async () => {
  globalThis.fetch = async () => Response.json({ data: [usage("board-one", "trace")], meta: { cursor: "stuck" } });
  const result = await queries.fetchRunCostForSessions(["board-one"]);
  assert.equal(result.error, "langfuse_unavailable");
  assert.deepEqual(result.report.bySession, []);
});

test("admin logs retain a priced turn when another trace has no ingested observations", async () => {
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === "/api/public/v2/observations") {
      return Response.json({ data: [usage("board-one", "priced-trace")] });
    }
    if (url.pathname === "/api/public/traces/priced-trace") {
      return Response.json({ observations: [usage("board-one", "priced-trace")] });
    }
    return new Response(null, { status: 404 });
  };
  const result = await queries.fetchRunCostForTraces(["priced-trace", "not-ingested"]);
  assert((result.byTraceId["priced-trace"]?.totalUsd ?? 0) > 0,
    "a missing trace must not blank costs for the entire log page");
  assert.equal(result.byTraceId["not-ingested"], undefined);
});

test("admin logs fetch all 100 rows in bounded batches and prefer scoped over legacy traces", async () => {
  const ids = Array.from({ length: 100 }, (_, index) => `trace-${index}`);
  const scopedId = namespace.scopedTraceId("student-one", ids[0]!);
  const rows = [...ids, scopedId].map(id => usage("board-one", id));
  const paths: URL[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    paths.push(url);
    assert.equal(url.pathname, "/api/public/v2/observations");
    const filter = JSON.parse(url.searchParams.get("filter") ?? "[]") as Array<{ value: string[] }>;
    const matching = rows.filter(row => filter[0]?.value.includes(row.traceId));
    const offset = Number(url.searchParams.get("cursor") ?? 0);
    const next = offset + 20;
    return Response.json({ data: matching.slice(offset, next), meta: {
      cursor: next < matching.length ? String(next) : null,
    } });
  };
  const result = await queries.fetchRunCostForTraces(ids, new Map([
    [ids[0]!, "student-one"], [ids[1]!, "student-two"],
  ]));
  assert.equal(result.error, undefined);
  assert(paths.length <= 8, "a page of logs must not make a separate vendor request per turn");
  assert.equal(Object.keys(result.byTraceId).length, 100);
  assert.equal(result.byTraceId[ids[0]!]!.observationTraceId, scopedId);
  assert.equal(result.byTraceId[ids[1]!]!.observationTraceId, ids[1]);
  assert.equal(result.byTraceId[ids[0]!]!.totalUsd, result.byTraceId[ids[1]!]!.totalUsd,
    "the legacy copy must not double the scoped trace cost");
});

test("a 100-turn log with 31 speech segments per turn retains every complete cost", async () => {
  const ids = Array.from({ length: 100 }, (_, index) => `long-trace-${index}`);
  const rows = ids.flatMap(traceId => Array.from({ length: 31 }, (_, index) => ({
    ...usage("board-one", traceId), id: `${traceId}-speech-${index}`,
  })));
  servePagedObservations(rows);
  const result = await queries.fetchRunCostForTraces(ids);
  assert.equal(result.error, undefined, "3,100 observations must not exhaust a shared log-page limit");
  assert.equal(Object.keys(result.byTraceId).length, 100);
  assert(ids.every(id => result.byTraceId[id]!.ttsUsd === 1.55), "each turn includes all 31 speech segments exactly once");
});

test("an oversized group is split until every trace has a complete cost without counting retries", async () => {
  const ids = ["heavy-one", "heavy-two", "heavy-three", "heavy-four"];
  servePagedObservations(ids.flatMap(traceId => Array.from({ length: 800 }, (_, index) => ({
    ...usage("board-one", traceId), id: `${traceId}-${index}`,
  }))));
  const result = await queries.fetchRunCostForTraces(ids);
  assert.equal(result.error, undefined);
  assert.equal(Object.keys(result.byTraceId).length, 4);
  assert(ids.every(id => result.byTraceId[id]!.ttsUsd === 40), "discard partially fetched parents before retrying smaller groups");
});

test("one trace beyond the per-trace bound leaves other complete costs available", async () => {
  servePagedObservations([
    ...Array.from({ length: 3001 }, (_, index) => ({ ...usage("board-one", "oversized"), id: `speech-${index}` })),
    usage("board-one", "complete-one"), usage("board-one", "complete-two"),
  ]);
  const result = await queries.fetchRunCostForTraces(["oversized", "complete-one", "complete-two"]);
  assert.equal(result.error, "langfuse_unavailable");
  assert.equal(result.byTraceId.oversized, undefined, "an incomplete trace must not expose an undercounted total");
  assert.equal(result.byTraceId["complete-one"]?.ttsUsd, 0.05);
  assert.equal(result.byTraceId["complete-two"]?.ttsUsd, 0.05);
});

test("admin logs do not report a generation awaiting usage as a free turn", async () => {
  globalThis.fetch = async () => Response.json({ data: [{
    id: "pending-observation", traceId: "pending-trace", type: "GENERATION", name: "teaching",
  }] });
  const result = await queries.fetchRunCostForTraces(["pending-trace"]);
  assert.equal(result.error, undefined);
  assert.equal(result.byTraceId["pending-trace"], undefined, "unreported usage has unknown cost, not $0");
});

test("admin cost queries expose vendor failures without claiming zero spend", async () => {
  globalThis.fetch = async () => new Response(null, { status: 503 });
  const result = await queries.fetchRunCostForTraces(["unavailable-trace"]);
  assert.equal(result.configured, true);
  assert.equal(result.error, "langfuse_unavailable");
  assert.deepEqual(result.byTraceId, {});
});
