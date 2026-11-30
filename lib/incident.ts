import { z } from "zod";
import fixtures from "../data/incidents.json" with { type: "json" };

export const scenarioSchema = z.enum(["missing", "ready", "existing", "unknown"]);
export type Scenario = z.infer<typeof scenarioSchema>;
export const scenarios = scenarioSchema.options;

const fixtureSchema = z.object({
  label: z.string(),
  incidentId: z.string(),
  batch: z.string(),
  timezone: z.string(),
  observedAt: z.iso.datetime(),
  feed: z.enum(["missing", "present"]),
  write: z.enum(["none", "found", "unknown"]),
  owner: z.string().nullable(),
  jobs: z.array(z.object({
    id: z.string(),
    name: z.string(),
    status: z.enum(["Failed", "Blocked"]),
    dependsOn: z.string().nullable(),
    at: z.iso.datetime(),
    excerpt: z.string(),
  })),
  logs: z.array(z.object({ id: z.string(), title: z.string(), at: z.iso.datetime(), excerpt: z.string() })),
  runbook: z.object({ id: z.string(), title: z.string(), at: z.iso.datetime(), excerpt: z.string() }),
  fallback: z.object({ cause: z.string(), action: z.string(), unknowns: z.array(z.string()) }),
});

export type Fixture = z.infer<typeof fixtureSchema>;
const incidents = z.record(scenarioSchema, fixtureSchema).parse(fixtures);

export function getFixture(scenario: Scenario) {
  return incidents[scenario];
}

export function getEvidence(fixture: Fixture) {
  return [...fixture.jobs.map((job) => ({ ...job, title: job.name })), ...fixture.logs, fixture.runbook];
}

export function replayGate(fixture: Partial<Pick<Fixture, "feed" | "write">>, used: boolean) {
  if (fixture.feed === "missing") {
    return { decision: "WAIT", allowed: false, reason: "The supplier feed has not arrived." } as const;
  }
  if (fixture.feed !== "present") {
    return { decision: "REVIEW", allowed: false, reason: "Feed status is unverified." } as const;
  }
  if (fixture.write === "found") {
    return { decision: "REVIEW", allowed: false, reason: "A prior destination write was found." } as const;
  }
  if (fixture.write !== "none") {
    return { decision: "REVIEW", allowed: false, reason: "Prior write status is unverified." } as const;
  }
  if (used) {
    return { decision: "REVIEW", allowed: false, reason: "A simulated replay already ran for this batch." } as const;
  }
  return { decision: "REQUEST REPLAY", allowed: true, reason: "Feed present and no prior write verified." } as const;
}
