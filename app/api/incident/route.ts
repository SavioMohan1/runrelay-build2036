import { appendFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandSchema, IncidentSessions } from "../../../lib/session";

export const runtime = "nodejs";

const processState = globalThis as typeof globalThis & { runRelaySessions?: IncidentSessions };
const sessions = processState.runRelaySessions ??= new IncidentSessions((record) => {
  const directory = process.env.VERCEL === "1" ? join(tmpdir(), "runrelay") : join(process.cwd(), ".runrelay");
  mkdirSync(directory, { recursive: true });
  appendFileSync(join(directory, "audit.jsonl"), JSON.stringify(record) + "\n", "utf8");
});

async function readCommand(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let count = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > 2048) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    return commandSchema.safeParse(JSON.parse(body + decoder.decode()));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const command = await readCommand(request);
  if (!command?.success) {
    return Response.json({ error: "Missing or invalid incident command." }, { status: 400 });
  }

  const { status, body } = await sessions.run(command.data);
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
