# RunRelay

RunRelay is a BUILD 2036 prototype for the Applied AI & Agentic Intelligence track. It helps an on-call data engineer diagnose a failed supplier batch, inspect the supporting evidence, and decide whether to approve a simulated replay.

**Synthetic data · simulated replay**

## Run locally

Use Node.js 22.18 or later and npm.

```sh
git clone --branch codex/runrelay https://github.com/SavioMohan1/runrelay-build2036.git
cd runrelay-build2036
npm ci
npm run dev
```

Open http://127.0.0.1:3000. You can also run `npm run build` followed by `npm start`.

The demo works without a Gemini key. To enable live diagnosis, copy `.env.example` to `.env.local`, set the key, and restart the app.

| Variable | Meaning |
| --- | --- |
| `GEMINI_API_KEY` | Optional server-side Gemini API key. Keep it in an ignored local environment file. |
| `GEMINI_MODEL` | Optional model ID. Defaults to `gemini-3.8-flash`. |

## Demo

[![RunRelay animated demo showing the interactive 3D dashboard, simulated replay, and review safeguard](docs/runrelay-demo.webp)](docs/runrelay-demo.mp4)

The recording shows the 3D hover effect and the workflow from **WAIT** through simulated replay to **REVIEW**. [Open the MP4](docs/runrelay-demo.mp4)

| Scenario | Server decision | Operator action |
| --- | --- | --- |
| Missing feed | **WAIT** | Click **Analyze incident**, then click a cited ID to open its fixture excerpt. Reconcile and Publish are blocked behind Ingest. |
| Feed arrived · verified no write | **REQUEST REPLAY** | Analyze, check **I approve one simulated replay**, click **Approve simulated replay**, and review the audit trail. |
| Feed arrived · existing write or unknown write | **REVIEW** | Select either variant. The replay control stays disabled and shows the reason. |

The same demo session can replay the batch once, even after switching scenarios or refreshing the tab. **Reset demo** starts a new simulation in that tab and clears the visible audit trail. Local replay records are appended to `.runrelay/audit.jsonl`. The Vercel demo uses temporary storage for its replay audit.

## Architecture

```mermaid
flowchart LR
    UI["Next.js triage dashboard"] --> API["Incident API"]
    API --> S["Server demo session"]
    S --> F["Synthetic incident fixtures"]
    S --> D["Zod-validated diagnosis"]
    D --> G["Gemini or rules-only fallback"]
    S --> P["Replay gate and explicit approval"]
    P --> A["Local simulated replay audit"]
```

The server loads a fixture, checks the feed and write status, and issues a single-use approval ID only for an eligible, analyzed revision. Approval rechecks current state and consumes the ID in the same synchronous step that appends the audit record. Gemini's recommendation is displayed in the diagnosis. Authorization comes from the replay gate.

**Live Gemini** indicates that the server received a valid structured Gemini response and validated every citation against the selected fixture. The request has a five-second timeout, at most six provider calls per minute per server process, and no retries. **Rules-only fallback** displays the selected fixture's diagnosis when live output is unavailable, malformed, outside the request budget, or cites another scenario. Both modes show elapsed time. [Gemini structured output docs](https://ai.google.dev/gemini-api/docs/structured-output)

## Verification

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:smoke
```

Set `RUNRELAY_SMOKE_BROWSER` to a local Chromium-compatible browser executable to use it for smoke testing.

Verified locally with Node 26.13.1 and npm 11.20.0. Lint, type checking, production build, 14 automated tests, and 3 production-server smoke tests passed. The smoke tests covered the desktop Chrome workflow, evidence expansion, approval, refresh, both REVIEW variants, concurrent HTTP requests persisting one replay, pointer tilt, reduced motion, and a 390px viewport. The suite covers mocked Gemini, invalid citations, unavailable credentials, timeouts, stale or missing approval, duplicate attempts, and model recommendations conflicting with the gate. The live Gemini smoke test is unverified because a key was unavailable.

## Limits

This is a single-instance simulation. Active state lives in server memory and can expire or clear when the instance changes. On Vercel, refresh the page and analyze again if your session expires. The audit file records completed simulations and is not used to restore sessions. The app uses local fixtures and has no database, authentication, live scheduler, or production integration.
