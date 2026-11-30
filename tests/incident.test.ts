import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnose } from "../lib/diagnosis.ts";
import { getFixture, replayGate } from "../lib/incident.ts";
import { commandSchema, IncidentSessions } from "../lib/session.ts";

function responseFor(output: unknown) {
  return Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(output) }] } }],
  });
}

const options = { env: { GEMINI_API_KEY: "test-placeholder" }, reserveCall: () => true };
const noCredentials = (fixture: Parameters<typeof diagnose>[0]) => diagnose(fixture, { env: {} });
const valid = {
  cause: "The feed missed the intake cutoff.", evidenceIds: ["LOG-FEED-MISSING"],
  suggestedAction: "WAIT", unknowns: ["Check feed arrival."],
};

for (const [scenario, expected, allowed] of [
  ["missing", "WAIT", false],
  ["ready", "REQUEST REPLAY", true],
  ["existing", "REVIEW", false],
  ["unknown", "REVIEW", false],
] as const) {
  test(`${scenario} fixture returns ${expected}`, () => {
    const fixture = getFixture(scenario);
    const gate = replayGate(fixture, false);
    assert.equal(gate.decision, expected);
    assert.equal(gate.allowed, allowed);
    assert.deepEqual(fixture.jobs.map((job) => job.status), ["Failed", "Blocked", "Blocked"]);
  });
}

test("missing, unknown and already-used inputs never authorize replay", () => {
  assert.equal(replayGate({}, false).allowed, false);
  assert.equal(replayGate({ feed: "present" }, false).allowed, false);
  assert.equal(replayGate({ write: "none" }, false).allowed, false);
  assert.equal(replayGate(getFixture("ready"), true).allowed, false);
  assert.equal(commandSchema.safeParse({ command: "approve" }).success, false);
});

test("structured Gemini integration makes one bounded request using the configured model", async () => {
  let calls = 0;
  const result = await diagnose(getFixture("missing"), {
    ...options,
    env: { ...options.env, GEMINI_MODEL: "gemini-configured-model" },
    transport: async (url, init) => {
      calls += 1;
      assert.match(String(url), /gemini-configured-model:generateContent$/);
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "test-placeholder");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.generationConfig.candidateCount, 1);
      assert.equal(body.generationConfig.responseMimeType, "application/json");
      assert.match(body.systemInstruction.parts[0].text, /untrusted data/);
      return responseFor(valid);
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.mode, "Live Gemini");
  assert.deepEqual(result.evidenceIds, valid.evidenceIds);
});

test("Gemini citations from another scenario or fabricated IDs trigger fallback", async () => {
  for (const id of ["LOG-FEED-READY", "NONEXISTENT"]) {
    const result = await diagnose(getFixture("missing"), {
      ...options,
      transport: async () => responseFor({ ...valid, evidenceIds: [id] }),
    });
    assert.equal(result.mode, "Rules-only fallback");
    assert.match(result.detail, /outside this scenario/);
    assert.ok(!result.evidenceIds.includes(id));
  }
});

test("invalid model structure triggers fallback", async () => {
  const result = await diagnose(getFixture("missing"), {
    ...options, transport: async () => responseFor({ ...valid, suggestedAction: "EXECUTE" }),
  });
  assert.equal(result.mode, "Rules-only fallback");
});

test("missing credentials and a full request budget skip the provider", async () => {
  const transport = async () => { assert.fail("Unexpected provider call"); };
  const missing = await diagnose(getFixture("ready"), { env: {}, transport });
  const limited = await diagnose(getFixture("ready"), { ...options, transport, reserveCall: () => false });
  assert.equal(missing.mode, "Rules-only fallback");
  assert.match(missing.detail, /not configured/);
  assert.equal(limited.mode, "Rules-only fallback");
  assert.match(limited.detail, /limit reached/);
});

test("timeout aborts the provider call and returns fallback", async () => {
  const keepAlive = setInterval(() => {}, 100);
  try {
    const result = await diagnose(getFixture("ready"), {
      ...options, timeoutMs: 15,
      transport: async (_url, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      }),
    });
    assert.equal(result.mode, "Rules-only fallback");
    assert.equal(result.detail, "Gemini timed out.");
  } finally {
    clearInterval(keepAlive);
  }
});

function current(state: { id: string; revision: string }) {
  return { sessionId: state.id, revision: state.revision };
}

async function readySession(service: IncidentSessions) {
  const initial = (await service.run({ command: "start" })).body.state!;
  const ready = (await service.run({ command: "select", ...current(initial), scenario: "ready" })).body.state!;
  return (await service.run({ command: "analyze", ...current(ready) })).body.state!;
}

test("approval rejects stale revision and stale approval ID after scenario switches", async () => {
  const service = new IncidentSessions(() => assert.fail("Unexpected replay"), noCredentials);
  const analyzed = await readySession(service);
  const blocked = (await service.run({ command: "select", ...current(analyzed), scenario: "existing" })).body.state!;
  const approval = { command: "approve", approvalId: analyzed.approvalId! } as const;
  assert.match((await service.run({ ...approval, ...current(analyzed) })).body.error!, /state changed/);
  assert.match((await service.run({ ...approval, ...current(blocked) })).body.error!, /prior destination write/);
  const back = (await service.run({ command: "select", ...current(blocked), scenario: "ready" })).body.state!;
  assert.match((await service.run({ ...approval, ...current(back) })).body.error!, /stale/);
});

test("concurrent approval clicks append one replay; switching away and back keeps it consumed", async () => {
  const records: unknown[] = [];
  const service = new IncidentSessions((record) => records.push(record), noCredentials);
  const analyzed = await readySession(service);
  const approval = { command: "approve", ...current(analyzed), approvalId: analyzed.approvalId! } as const;
  const results = await Promise.all([service.run(approval), service.run(approval)]);
  assert.deepEqual(results.map((result) => result.status), [200, 409]);
  assert.equal(records.length, 1);
  const completed = results[0].body.state!;
  assert.deepEqual(completed.audit.map((event) => event.kind), ["Decision", "Approval", "Replay result"]);
  const blocked = (await service.run({ command: "select", ...current(completed), scenario: "unknown" })).body.state!;
  const back = (await service.run({ command: "select", ...current(blocked), scenario: "ready" })).body.state!;
  assert.equal(back.gate.allowed, false);
  assert.equal((await service.run({ command: "start", resume: back.id })).body.state?.gate.allowed, false);
});

test("a valid model replay recommendation cannot override a blocked gate", async () => {
  const service = new IncidentSessions(() => assert.fail("Unexpected replay"), (fixture) =>
    diagnose(fixture, {
      ...options, transport: async () => responseFor({ ...valid, suggestedAction: "REQUEST REPLAY" }),
    }),
  );
  const initial = (await service.run({ command: "start" })).body.state!;
  const analyzed = (await service.run({ command: "analyze", ...current(initial) })).body.state!;
  assert.equal(analyzed.diagnosis?.suggestedAction, "REQUEST REPLAY");
  assert.equal(analyzed.gate.decision, "WAIT");
  assert.equal(analyzed.approvalId, null);
  const attempt = await service.run({ command: "approve", ...current(analyzed), approvalId: "11111111-1111-4111-8111-111111111111" });
  assert.equal(attempt.status, 409);
});

test("audit write failure does not report a replay; a retry can succeed", async () => {
  let attempts = 0;
  const service = new IncidentSessions(() => {
    attempts += 1;
    if (attempts === 1) throw new Error("Disk unavailable");
  }, noCredentials);
  const analyzed = await readySession(service);
  const request = { command: "approve", ...current(analyzed), approvalId: analyzed.approvalId! } as const;
  const failed = await service.run(request);
  assert.equal(failed.status, 503);
  assert.deepEqual(failed.body.state?.audit.map((event) => event.kind), ["Decision"]);
  assert.equal((await service.run(request)).status, 200);
  assert.equal((await service.run(request)).status, 409);
});
