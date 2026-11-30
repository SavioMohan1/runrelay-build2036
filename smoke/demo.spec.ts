import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Snapshot } from "../lib/session";

test("desktop demo moves from wait to one approved replay and then review", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Incident triage" })).toBeVisible();
  await expect(page.getByText("Synthetic data · simulated replay")).toBeVisible();
  const scenario = page.getByLabel("Demo scenario");
  const decision = page.getByTestId("decision");
  const analyze = page.getByRole("button", { name: "Analyze incident" });
  const approve = page.getByRole("button", { name: "Approve simulated replay" });

  await expect(decision).toHaveText("WAIT");
  await expect(approve).toBeDisabled();
  await analyze.click();
  await expect(page.getByText("Rules-only fallback")).toBeVisible();
  await page.getByRole("button", { name: "LOG-FEED-MISSING", exact: true }).click();
  await expect(page.getByText("No file at the supplier drop location after the daily intake cutoff.")).toBeVisible();

  await scenario.selectOption("ready");
  await expect(decision).toHaveText("REQUEST REPLAY");
  await expect(approve).toBeDisabled();
  await analyze.click();
  await page.getByRole("checkbox", { name: "I approve one simulated replay" }).check();
  await approve.click();
  await expect(page.getByText("Simulated replay completed for Ingest → Reconcile → Publish.")).toBeVisible();
  await expect(approve).toBeDisabled();
  await page.reload();
  await expect(page.getByText("Simulated replay completed for Ingest → Reconcile → Publish.")).toBeVisible();
  await expect(approve).toBeDisabled();

  await scenario.selectOption("existing");
  await expect(decision).toHaveText("REVIEW");
  await expect(page.getByText("A prior destination write was found.").first()).toBeVisible();
  await expect(approve).toBeDisabled();
  await scenario.selectOption("unknown");
  await expect(page.getByText("Prior write status is unverified.").first()).toBeVisible();
  await expect(approve).toBeDisabled();
});

test("HTTP API rejects stale input and persists exactly one replay for concurrent approvals", async ({ request }) => {
  const post = (data: object) => request.post("/api/incident", { data });
  const stateFrom = async (data: object): Promise<Snapshot> => {
    const response = await post(data);
    expect(response.ok()).toBe(true);
    return (await response.json()).state;
  };
  const initial = await stateFrom({ command: "start" });
  const ready = await stateFrom({ command: "select", sessionId: initial.id, revision: initial.revision, scenario: "ready" });
  const analyzed = await stateFrom({ command: "analyze", sessionId: ready.id, revision: ready.revision });
  const approval = { command: "approve", sessionId: analyzed.id, revision: analyzed.revision, approvalId: analyzed.approvalId };
  expect((await post({ ...approval, revision: initial.revision })).status()).toBe(409);
  expect((await post({ ...approval, approvalId: null })).status()).toBe(400);
  const responses = await Promise.all([post(approval), post(approval)]);
  expect(responses.map((response) => response.status()).sort()).toEqual([200, 409]);
  const audit = await readFile(".runrelay/audit.jsonl", "utf8");
  const persisted = audit.trim().split("\n").map((line) => JSON.parse(line))
    .filter((record) => record.sessionId === initial.id);
  expect(persisted).toHaveLength(1);
  expect(persisted[0].replayId).toBe(analyzed.approvalId);
  expect(persisted[0].events.map((event: { kind: string }) => event.kind)).toEqual(["Approval", "Replay result"]);
});

test("the 3D scene tilts on hover and respects reduced motion", async ({ page }) => {
  await page.goto("/");
  const scene = page.locator(".relay-scene");
  const tilt = scene.locator(".scene-tilt");
  const neutral = "matrix(1, 0, 0, 1, 0, 0)";
  await expect(tilt).toHaveCSS("transform", neutral);
  await scene.hover({ position: { x: 40, y: 50 } });
  await expect(tilt).not.toHaveCSS("transform", neutral);
  await page.getByRole("heading", { name: "Incident triage" }).hover();
  await expect(tilt).toHaveCSS("transform", neutral);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await scene.hover({ position: { x: 40, y: 50 } });
  await expect(tilt).toHaveCSS("transform", "none");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("Demo scenario")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
