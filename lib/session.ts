import { randomUUID } from "node:crypto";
import { z } from "zod";
import { diagnose } from "./diagnosis.ts";
import { getEvidence, getFixture, replayGate, scenarioSchema, scenarios, type Scenario } from "./incident.ts";

const current = { sessionId: z.uuid(), revision: z.uuid() };
export const commandSchema = z.discriminatedUnion("command", [
  z.strictObject({ command: z.literal("start"), resume: z.uuid().optional() }),
  z.strictObject({ ...current, command: z.literal("select"), scenario: scenarioSchema }),
  z.strictObject({ ...current, command: z.literal("analyze") }),
  z.strictObject({ ...current, command: z.literal("approve"), approvalId: z.uuid() }),
  z.strictObject({ ...current, command: z.literal("reset") }),
]);

type Command = z.infer<typeof commandSchema>;
type Diagnosis = Awaited<ReturnType<typeof diagnose>>;
type EventKind = "Decision" | "Approval" | "Replay result";
export type AuditEvent = { id: string; at: string; kind: EventKind; message: string };

type Session = {
  id: string;
  revision: string;
  scenario: Scenario;
  diagnosis: Diagnosis | null;
  approvalId: string | null;
  replayId: string | null;
  audit: AuditEvent[];
  touchedAt: number;
};

function makeEvent(kind: EventKind, message: string): AuditEvent {
  return { id: randomUUID(), at: new Date().toISOString(), kind, message };
}

function snapshot(session: Session) {
  const fixture = getFixture(session.scenario);
  const gate = replayGate(fixture, session.replayId !== null);
  return {
    id: session.id,
    revision: session.revision,
    scenario: session.scenario,
    incident: {
      id: fixture.incidentId,
      batch: fixture.batch,
      timezone: fixture.timezone,
      observedAt: fixture.observedAt,
      feed: fixture.feed,
      write: fixture.write,
      jobs: fixture.jobs,
      owner: fixture.owner ?? "unassigned",
    },
    scenarios: scenarios.map((id) => ({ id, label: getFixture(id).label })),
    evidence: getEvidence(fixture),
    gate,
    proposedAction: session.replayId && session.scenario === "ready"
      ? "Review the simulated replay result in the audit trail."
      : fixture.fallback.action,
    diagnosis: session.diagnosis,
    approvalId: session.approvalId,
    audit: session.audit,
  };
}

export type Snapshot = ReturnType<typeof snapshot>;
export type SessionResponse = { state?: Snapshot; error?: string };

export class IncidentSessions {
  private readonly sessions = new Map<string, Session>();
  private readonly writeReplayAudit: (record: {
    incidentId: string; batch: string; sessionId: string; replayId: string; events: AuditEvent[];
  }) => void;
  private readonly analyzeFixture: typeof diagnose;

  constructor(writeReplayAudit: IncidentSessions["writeReplayAudit"], analyzeFixture = diagnose) {
    this.writeReplayAudit = writeReplayAudit;
    this.analyzeFixture = analyzeFixture;
  }

  async run(command: Command): Promise<{ status: number; body: SessionResponse }> {
    if (command.command === "start") {
      const limit = Date.now() - 2 * 60 * 60 * 1000;
      for (const [id, session] of this.sessions) {
        if (session.touchedAt < limit) this.sessions.delete(id);
      }
      const previous = command.resume && this.sessions.get(command.resume);
      if (previous) {
        previous.touchedAt = Date.now();
        return { status: 200, body: { state: snapshot(previous) } };
      }
      if (this.sessions.size >= 100) {
        return { status: 503, body: { error: "The local demo has too many active sessions." } };
      }
      const session: Session = {
        id: randomUUID(), revision: randomUUID(), scenario: "missing", diagnosis: null,
        approvalId: null, replayId: null, audit: [], touchedAt: Date.now(),
      };
      this.sessions.set(session.id, session);
      return { status: 200, body: { state: snapshot(session) } };
    }

    const session = this.sessions.get(command.sessionId);
    if (!session) return { status: 404, body: { error: "Demo session expired. Reload to start again." } };
    const success = () => ({ status: 200, body: { state: snapshot(session) } });
    const denied = (error: string) => ({ status: 409, body: { error, state: snapshot(session) } });
    session.touchedAt = Date.now();

    if (command.command === "approve" && session.replayId) {
      return denied("A simulated replay already ran for this batch.");
    }
    if (session.revision !== command.revision) return denied("Incident state changed. Review it and analyze again.");

    if (command.command === "select" || command.command === "reset") {
      session.scenario = command.command === "select" ? command.scenario : "missing";
      session.revision = randomUUID();
      session.diagnosis = null;
      session.approvalId = null;
      if (command.command === "reset") {
        session.replayId = null;
        session.audit = [];
      }
      return success();
    }

    const fixture = getFixture(session.scenario);
    if (command.command === "analyze") {
      session.revision = randomUUID();
      const analysisRevision = session.revision;
      session.approvalId = null;
      session.diagnosis = null;
      const diagnosis = await this.analyzeFixture(fixture);
      if (session.revision !== analysisRevision) return denied("Incident state changed during analysis.");
      const gate = replayGate(getFixture(session.scenario), session.replayId !== null);
      session.diagnosis = diagnosis;
      session.approvalId = gate.allowed ? randomUUID() : null;
      session.audit = [...session.audit.slice(-47), makeEvent("Decision", `${gate.decision} · ${gate.reason}`)];
      return success();
    }

    const gate = replayGate(fixture, session.replayId !== null);
    if (!gate.allowed) return denied(gate.reason);
    if (!session.approvalId || command.approvalId !== session.approvalId) {
      return denied("Approval is missing or stale. Analyze the current scenario again.");
    }

    // Keep the gate check, local append and state transition synchronous in this single-process demo.
    const replayId = session.approvalId;
    const events = [
      makeEvent("Approval", "Operator approved one simulated replay."),
      makeEvent("Replay result", "Simulated replay completed for Ingest → Reconcile → Publish."),
    ];
    try {
      this.writeReplayAudit({ incidentId: fixture.incidentId, batch: fixture.batch, sessionId: session.id, replayId, events });
    } catch {
      return { status: 503, body: { state: snapshot(session), error: "Could not write the local replay audit." } };
    }
    session.replayId = replayId;
    session.approvalId = null;
    session.revision = randomUUID();
    session.audit = [...session.audit, ...events];
    return success();
  }
}
