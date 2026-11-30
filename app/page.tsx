"use client";

import { useEffect, useRef, useState } from "react";
import { RelayScene } from "./components/relay-scene";
import type { SessionResponse, Snapshot } from "../lib/session";

const storageKey = "runrelay-session";
const writeLabels = { none: "Verified clear", found: "Prior write found", unknown: "Unverified" };

function displayTime(value: string) {
  return value.slice(11, 19) + " UTC";
}

async function send(command: Record<string, string>): Promise<SessionResponse> {
  const response = await fetch("/api/incident", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(command),
  });
  return response.json();
}

export default function Dashboard() {
  const [state, setState] = useState<Snapshot>();
  const [pending, setPending] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [openEvidence, setOpenEvidence] = useState<string>();
  const [error, setError] = useState("");
  const handling = useRef(false);
  const evidenceNodes = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    let active = true;
    send({ command: "start", ...(sessionStorage.getItem(storageKey) ? { resume: sessionStorage.getItem(storageKey)! } : {}) })
      .then(({ state, error }) => {
        if (!active) return;
        if (state) {
          setState(state);
          sessionStorage.setItem(storageKey, state.id);
        }
        if (error) setError(error);
      })
      .catch(() => { if (active) setError("Could not start the local demo. Reload to try again."); });
    return () => { active = false; };
  }, []);

  async function run(command: string, params: Record<string, string> = {}) {
    if (!state || handling.current) return;
    handling.current = true;
    setPending(command);
    setError("");
    setConfirmed(false);
    if (command === "select" || command === "reset") setOpenEvidence(undefined);
    try {
      const result = await send({ command, sessionId: state.id, revision: state.revision, ...params });
      if (result.state) setState(result.state);
      if (result.error) setError(result.error);
    } catch {
      setError("The server response was interrupted. Reload to recover the latest demo state.");
    } finally {
      handling.current = false;
      setPending("");
    }
  }

  function revealEvidence(id: string) {
    setOpenEvidence(id);
    evidenceNodes.current[id]?.scrollIntoView({ block: "nearest" });
    evidenceNodes.current[id]?.focus({ preventScroll: true });
  }

  const gateTone = state?.gate.allowed ? "ready" : state?.gate.decision === "REVIEW" ? "review" : "waiting";
  const disabledReason = state && (
    !state.gate.allowed ? state.gate.reason
      : !state.approvalId ? "Analyze the current scenario to request approval."
      : !confirmed ? "Confirm operator approval to enable the simulated replay."
      : "Approval applies to this incident state and can be used once."
  );

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <span className="wordmark"><span className="brand-icon" aria-hidden="true"><i /><i /><i /></span> RunRelay</span>
          <span className="simulation"><span aria-hidden="true" /> Synthetic data · simulated replay</span>
        </div>
      </header>
      <main className="workspace">
        <section className="page-heading" aria-labelledby="page-title">
          <div className="hero-copy">
            {state && <p className="incident-id"><span aria-hidden="true" /> {state.incident.id} / {state.incident.batch}</p>}
            <h1 id="page-title">Incident triage<span>.</span></h1>
            <p className="hero-description">Trace a failed batch to its source and decide whether it’s safe to replay.</p>
          </div>
          <RelayScene status={gateTone} />
        </section>
        {error && <p className="error" role="alert">{error}</p>}
        {!state && !error && <p role="status">Loading incident…</p>}
        {state && (
          <>
            <section className="incident-card" aria-labelledby="incident-heading">
              <div>
                <h2 id="incident-heading">Supplier feed reconciliation</h2>
                <p className="metadata">Observed {state.incident.observedAt.slice(0, 10)} at {displayTime(state.incident.observedAt)}</p>
              </div>
              <div className="scenario-controls">
                <div className="scenario-field">
                  <label htmlFor="scenario">Demo scenario</label>
                  <select id="scenario" value={state.scenario} disabled={!!pending}
                    onChange={(event) => void run("select", { scenario: event.target.value })}>
                    {state.scenarios.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </div>
                <button className="ghost" disabled={!!pending} onClick={() => void run("reset")}>
                  <span aria-hidden="true">↻</span> Reset demo
                </button>
              </div>
            </section>
            <div className="dashboard-grid">
              <div className="main-column">
                <section className="panel" aria-labelledby="pipeline-heading">
                  <div className="panel-heading"><h2 id="pipeline-heading">Affected jobs</h2><span className="metadata">Dependency chain</span></div>
                  <div className="pipeline">
                    {state.incident.jobs.map((job) => (
                      <div className="job" data-job-state={job.status.toLowerCase()} key={job.id}>
                        <div className="job-icon" aria-hidden="true"><i /><i /><i /></div>
                        <div className="job-heading"><strong>{job.name}</strong>
                          <span className={job.status === "Failed" ? "badge failure" : "badge blocked"}>{job.status}</span>
                        </div>
                        <button className="cite" onClick={() => revealEvidence(job.id)}>{job.id}</button>
                      </div>
                    ))}
                  </div>
                </section>
                <section className="panel decision-panel" data-signal={gateTone} aria-labelledby="decision-heading">
                  <div className="panel-heading">
                    <h2 id="decision-heading">Replay decision</h2>
                    <span data-testid="decision" className={`badge decision ${gateTone}`}>{state.gate.decision}</span>
                  </div>
                  <p className="decision-reason">{state.gate.reason}</p>
                  <dl className="facts">
                    <div><dt>Supplier feed</dt><dd>{state.incident.feed === "present" ? "Present" : "Missing"}</dd></div>
                    <div><dt>Destination write</dt><dd>{writeLabels[state.incident.write]}</dd></div>
                    <div><dt>Owner</dt><dd>{state.incident.owner}</dd></div>
                  </dl>
                  <p className="proposed"><strong>Proposed action</strong> {state.proposedAction}</p>
                  <div className="diagnosis" aria-live="polite">
                    <div className="diagnosis-heading">
                      <h3>Diagnosis</h3>
                      <button className="primary" disabled={!!pending} onClick={() => void run("analyze")}>
                        {pending === "analyze" ? "Analyzing…" : "Analyze incident"}
                      </button>
                    </div>
                    {state.diagnosis ? (
                      <>
                        <p className="mode"><strong>{state.diagnosis.mode}</strong><span> · {state.diagnosis.elapsedMs} ms · {state.diagnosis.detail}</span></p>
                        <p><strong>Likely cause</strong> {state.diagnosis.cause}</p>
                        {state.diagnosis.suggestedAction && <p><strong>Model suggestion</strong> {state.diagnosis.suggestedAction}</p>}
                        <p><strong>Check next</strong> {state.diagnosis.unknowns.join(" ") || "No additional checks suggested."}</p>
                        <div className="citations" aria-label="Cited evidence">
                          {state.diagnosis.evidenceIds.map((id) => <button className="cite" key={id} onClick={() => revealEvidence(id)}>{id}</button>)}
                        </div>
                      </>
                    ) : <p className="metadata">Analyze this scenario to identify the likely cause, citations, and next checks.</p>}
                  </div>
                  <div className="approval">
                    <label className="confirm"><input type="checkbox" checked={confirmed}
                      disabled={!state.gate.allowed || !state.approvalId || !!pending}
                      onChange={(event) => setConfirmed(event.target.checked)} /> I approve one simulated replay</label>
                    <button className="secondary" disabled={!state.gate.allowed || !state.approvalId || !confirmed || !!pending}
                      aria-describedby="approval-reason" onClick={() => state.approvalId && void run("approve", { approvalId: state.approvalId })}>
                      {pending === "approve" ? "Recording approval…" : "Approve simulated replay"}
                    </button>
                    <p className="metadata" id="approval-reason">{disabledReason}</p>
                  </div>
                </section>
              </div>
              <aside className="side-column">
                <section className="panel evidence-panel" aria-labelledby="evidence-heading">
                  <div className="panel-heading"><h2 id="evidence-heading">Evidence</h2><span className="metadata">{state.evidence.length} sources</span></div>
                  <div className="evidence-list">
                    {state.evidence.map(({ id, title, at, excerpt }) => (
                      <div key={id} className={openEvidence === id ? "evidence-item expanded" : "evidence-item"}>
                        <button ref={(node) => { evidenceNodes.current[id] = node; }} aria-expanded={openEvidence === id} aria-controls={`evidence-${id}`}
                          onClick={() => setOpenEvidence(openEvidence === id ? undefined : id)}>
                          <span className="evidence-label"><span className="file-icon" aria-hidden="true" /><span><strong>{title}</strong><small>{id}</small></span></span><span className="evidence-toggle" aria-hidden="true">{openEvidence === id ? "−" : "+"}</span>
                        </button>
                        <div className="excerpt" id={`evidence-${id}`} hidden={openEvidence !== id}>
                          <time dateTime={at}>{at.slice(0, 10)} · {displayTime(at)}</time><blockquote>{excerpt}</blockquote>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
                <section className="panel" aria-labelledby="audit-heading">
                  <div className="panel-heading"><h2 id="audit-heading">Audit trail</h2><span className="metadata">This session</span></div>
                  {state.audit.length ? <ol className="audit" aria-live="polite">
                    {[...state.audit].reverse().map(({ id, at, kind, message }) => (
                      <li key={id}><div><strong>{kind}</strong><time dateTime={at}>{displayTime(at)}</time></div><p>{message}</p></li>
                    ))}
                  </ol> : <p className="metadata">Decisions, approval, and replay results appear here.</p>}
                </section>
              </aside>
            </div>
          </>
        )}
      </main>
    </>
  );
}
