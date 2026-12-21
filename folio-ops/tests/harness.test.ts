import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { isolateDemo } from "../scripts/demo-env";
import { startPostgres } from "../scripts/postgres";
import { authorize, editorEmailHeader } from "../src/server/access";
import {
  computeArtifactSha256,
  evaluateAutoRollback,
  parseAndVerifyArtifact,
  type EvalArtifact,
  type HarnessTaskFamily,
} from "../src/server/harness";

type DatabaseModule = typeof import("../src/server/db");

let root: string;
let pg: Awaited<ReturnType<typeof startPostgres>>;
let db: DatabaseModule;

function buildArtifact(overrides: Partial<EvalArtifact> = {}): EvalArtifact {
  const family: HarnessTaskFamily = overrides.taskFamily ?? "role-dialogue";
  const base: Omit<EvalArtifact, "artifactSha256"> = {
    schemaVersion: "folio-harness-artifact/v1",
    runId: overrides.runId ?? `srun-${family}-001`,
    createdAt: overrides.createdAt ?? "2026-12-21T07:00:00Z",
    taskFamily: family,
    source: overrides.source ?? "staging",
    manifestId: overrides.manifestId ?? `${family}-propose-compose-001`,
    manifestHash: overrides.manifestHash ?? "a".repeat(64),
    fixtureSetId: overrides.fixtureSetId ?? `${family}-v1`,
    trainingHash: overrides.trainingHash ?? "b".repeat(64),
    selectedCandidateId: overrides.selectedCandidateId ?? "cand-1111222233334444",
    baselineCandidateId: overrides.baselineCandidateId ?? "cand-0000000000000000",
    candidateConfig: overrides.candidateConfig ?? {
      promptVersion: family === "role-dialogue" ? "roleplay-main" : "exploration-main",
      strategy: `${family}-staging-v1`,
      model: "codex/staging-model",
      parameters: family === "role-dialogue" ? { voice_cadence: "warm" } : { citation_boundary: "strict" },
    },
    qualityGate: overrides.qualityGate ?? {
      status: "PASS",
      checks: {
        selected: true,
        candidateEvaluated: true,
        holdoutEvaluated: true,
        candidateErrors: true,
        holdoutErrors: true,
        compositeScore: true,
        metricScore: true,
        candidateWins: true,
      },
    },
    stagingStatus: overrides.stagingStatus ?? "PASS",
    ...(overrides.stagingReasons ? { stagingReasons: overrides.stagingReasons } : {}),
    baselineSummary: overrides.baselineSummary ?? {
      candidateId: "cand-0000000000000000",
      total: 2,
      completed: 2,
      errors: 0,
      timeouts: 0,
      holdoutTotal: 1,
      holdoutErrors: 0,
      errorRate: 0,
      timeoutRate: 0,
      metrics: family === "role-dialogue" ? { voice: 0.72, emotion: 0.7, empathy: 0.71, characterConsistency: 0.73 } : { evidence: 0.74, citationSafety: 0.85 },
      compositeScore: family === "role-dialogue" ? 0.715 : 0.795,
      latency: {
        ttft: { samples: 2, avgMs: 140, p50Ms: 140, p95Ms: 160, maxMs: 160 },
        total: { samples: 2, avgMs: 420, p50Ms: 420, p95Ms: 460, maxMs: 460 },
      },
    },
    candidateSummary: overrides.candidateSummary ?? {
      candidateId: overrides.selectedCandidateId ?? "cand-1111222233334444",
      total: 2,
      completed: 2,
      errors: 0,
      timeouts: 0,
      holdoutTotal: 1,
      holdoutErrors: 0,
      errorRate: 0,
      timeoutRate: 0,
      metrics: family === "role-dialogue" ? { voice: 0.94, emotion: 0.92, empathy: 0.95, characterConsistency: 0.93 } : { evidence: 0.96, citationSafety: 1.0 },
      compositeScore: family === "role-dialogue" ? 0.935 : 0.98,
      latency: {
        ttft: { samples: 2, avgMs: 110, p50Ms: 110, p95Ms: 130, maxMs: 130 },
        total: { samples: 2, avgMs: 360, p50Ms: 360, p95Ms: 400, maxMs: 400 },
      },
    },
    pairwise: overrides.pairwise ?? {
      winner: "candidate",
      compositeDelta: family === "role-dialogue" ? 0.22 : 0.185,
      metricDelta: family === "role-dialogue" ? { voice: 0.22, emotion: 0.22, empathy: 0.24, characterConsistency: 0.2 } : { evidence: 0.22, citationSafety: 0.15 },
      ttftDeltaMs: -30,
      totalLatencyDeltaMs: -60,
      errorRateDelta: 0,
      timeoutRateDelta: 0,
      casesImproved: 2,
      casesRegressed: 0,
      casesTied: 0,
    },
    metrics: overrides.metrics ?? {
      baseline: family === "role-dialogue" ? { voice: 0.72, emotion: 0.7, empathy: 0.71, characterConsistency: 0.73 } : { evidence: 0.74, citationSafety: 0.85 },
      candidate: family === "role-dialogue" ? { voice: 0.94, emotion: 0.92, empathy: 0.95, characterConsistency: 0.93 } : { evidence: 0.96, citationSafety: 1.0 },
      delta: family === "role-dialogue" ? { voice: 0.22, emotion: 0.22, empathy: 0.24, characterConsistency: 0.2 } : { evidence: 0.22, citationSafety: 0.15 },
      baselineComposite: family === "role-dialogue" ? 0.715 : 0.795,
      candidateComposite: family === "role-dialogue" ? 0.935 : 0.98,
      compositeDelta: family === "role-dialogue" ? 0.22 : 0.185,
    },
    latency: overrides.latency ?? {
      baseline: {
        ttft: { samples: 2, avgMs: 140, p50Ms: 140, p95Ms: 160, maxMs: 160 },
        total: { samples: 2, avgMs: 420, p50Ms: 420, p95Ms: 460, maxMs: 460 },
      },
      candidate: {
        ttft: { samples: 2, avgMs: 110, p50Ms: 110, p95Ms: 130, maxMs: 130 },
        total: { samples: 2, avgMs: 360, p50Ms: 360, p95Ms: 400, maxMs: 400 },
      },
    },
    traceSummary: overrides.traceSummary ?? {
      traceSchemaVersion: "folio-trace/v1",
      totalTraces: 4,
      errorTraces: 0,
      holdoutTraces: 2,
    },
  };
  const sha = overrides.artifactSha256 ?? computeArtifactSha256(base as unknown as Record<string, unknown>);
  return { ...base, artifactSha256: sha };
}

function jsonReq(url: string, body?: unknown, email = "ops@example.test"): Request {
  if (body === undefined) {
    return new Request(url, { headers: { [editorEmailHeader]: email } });
  }
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", [editorEmailHeader]: email },
    body: JSON.stringify(body),
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), "folio-ops-harness-"));
  pg = await startPostgres(join(root, "postgres"));
  isolateDemo(root, pg.url);
  db = await import("../src/server/db");
  await Promise.all([db.migrate(), db.migrate()]);
});

beforeEach(async () => {
  await db.pool.query("TRUNCATE harness.release_audit, harness.release_pointers, harness.eval_runs RESTART IDENTITY");
  await db.pool.query("INSERT INTO harness.release_pointers (task_family) VALUES ('role-dialogue'), ('story-qa')");
});

after(async () => {
  try {
    await db?.pool.end();
  } finally {
    try {
      await pg?.stop();
    } finally {
      if (root) await rm(root, { recursive: true, force: true });
    }
  }
});

test("Harness routes stay behind Ops access middleware and are never public", async () => {
  const env = { OPS_ACCESS_TOKEN: "secret-pass", OPS_ORIGIN: "https://ops.example.test" };
  const authHeader = "Basic " + btoa("ops:secret-pass");

  for (const path of ["/harness", "/api/harness/summary", "/api/harness/runs", "/api/harness/release/status"]) {
    const denied = await authorize(new Request("https://ops.example.test" + path), env);
    assert.ok(denied instanceof Response && denied.status === 401);
    const allowed = await authorize(
      new Request("https://ops.example.test" + path, { headers: { authorization: authHeader } }),
      env,
    );
    assert.ok(!(allowed instanceof Response));
  }

  // Mutations enforce origin and application/json.
  const badOrigin = await authorize(
    new Request("https://ops.example.test/api/harness/release/promote", {
      method: "POST",
      headers: { authorization: authHeader, origin: "https://evil.example.test", "content-type": "application/json" },
    }),
    env,
  );
  assert.ok(badOrigin instanceof Response && badOrigin.status === 403);
});

test("Artifact verifier catches tampering, sensitive keys, and leaked secrets", () => {
  const valid = buildArtifact();
  assert.equal(parseAndVerifyArtifact(valid).runId, valid.runId);

  const tampered = { ...valid, stagingStatus: "FAIL" as const };
  assert.throws(() => parseAndVerifyArtifact(tampered), /artifactSha256/);

  const sensitiveKey = buildArtifact({
    candidateConfig: {
      promptVersion: "roleplay-main",
      strategy: "bad",
      parameters: { "Auth-Token": "raw-val" },
    },
  });
  assert.throws(() => parseAndVerifyArtifact(sensitiveKey), /敏感参数键/);

  const leakedSecret = buildArtifact({
    candidateConfig: {
      promptVersion: "roleplay-main",
      strategy: "bad",
      parameters: { style: "Bearer leaked-staging-key-123456" },
    },
  });
  assert.throws(() => parseAndVerifyArtifact(leakedSecret), /敏感凭据/);
});

test("Harness runs API imports immutable artifacts, queries runs/summary, and leaves growth.packs untouched", async () => {
  const runsRoute = await import("../app/api/harness/runs/route");
  const runDetailRoute = await import("../app/api/harness/runs/[runId]/route");
  const summaryRoute = await import("../app/api/harness/summary/route");

  const roleArtifact = buildArtifact({ taskFamily: "role-dialogue", runId: "srun-role-1", selectedCandidateId: "cand-role-1" });
  const storyArtifact = buildArtifact({ taskFamily: "story-qa", runId: "srun-story-1", selectedCandidateId: "cand-story-1" });

  // First import returns 201, identical replay returns 200 idempotently.
  const createRes = await runsRoute.POST(jsonReq("http://localhost/api/harness/runs", roleArtifact));
  assert.equal(createRes.status, 201);
  const replayRes = await runsRoute.POST(jsonReq("http://localhost/api/harness/runs", roleArtifact));
  assert.equal(replayRes.status, 200);
  assert.equal((await replayRes.json()).created, false);

  // Conflicting artifact for same runId is rejected with 409 (immutability).
  const conflicting = buildArtifact({ taskFamily: "role-dialogue", runId: "srun-role-1", selectedCandidateId: "cand-different" });
  const conflictRes = await runsRoute.POST(jsonReq("http://localhost/api/harness/runs", conflicting));
  assert.equal(conflictRes.status, 409);

  // Import story-qa run.
  const storyRes = await runsRoute.POST(jsonReq("http://localhost/api/harness/runs", storyArtifact));
  assert.equal(storyRes.status, 201);

  // List runs (all and filtered).
  const listAll = await (await runsRoute.GET(jsonReq("http://localhost/api/harness/runs"))).json();
  assert.equal(listAll.runs.length, 2);
  const listStory = await (await runsRoute.GET(jsonReq("http://localhost/api/harness/runs?taskFamily=story-qa"))).json();
  assert.equal(listStory.runs.length, 1);
  assert.equal(listStory.runs[0].runId, "srun-story-1");

  // Get single run + 404 for missing.
  const singleRes = await runDetailRoute.GET(jsonReq("http://localhost/api/harness/runs/srun-role-1"), {
    params: Promise.resolve({ runId: "srun-role-1" }),
  });
  assert.equal(singleRes.status, 200);
  assert.equal((await singleRes.json()).run.artifactSha256, roleArtifact.artifactSha256);

  const missingRes = await runDetailRoute.GET(jsonReq("http://localhost/api/harness/runs/nope"), {
    params: Promise.resolve({ runId: "nope" }),
  });
  assert.equal(missingRes.status, 404);

  // Summary covers both families, default baseline pointers, metrics, latency, and audit.
  const summary = await (await summaryRoute.GET()).json();
  assert.equal(summary.families["role-dialogue"].totalRuns, 1);
  assert.equal(summary.families["story-qa"].totalRuns, 1);
  assert.equal(summary.families["role-dialogue"].pointer.state, "baseline");
  assert.equal(summary.families["role-dialogue"].pointer.activeCandidateId, "baseline");
  assert.equal(summary.families["story-qa"].pointer.canaryPercent, 0);

  // growth.packs remains completely independent and untouched.
  const packCount = await db.pool.query("SELECT count(*)::int AS c FROM growth.packs");
  assert.equal(packCount.rows[0].c, 0);
});

test("Release canary enforces qualityGate+staging PASS, tracks previous pointer, auto-rollbacks, and never deletes artifacts", async () => {
  const runsRoute = await import("../app/api/harness/runs/route");
  const promoteRoute = await import("../app/api/harness/release/promote/route");
  const rollbackRoute = await import("../app/api/harness/release/rollback/route");
  const autoRollbackRoute = await import("../app/api/harness/release/auto-rollback/route");
  const statusRoute = await import("../app/api/harness/release/status/route");

  const failedGate = buildArtifact({
    runId: "srun-fail-gate",
    selectedCandidateId: "cand-fail-gate",
    qualityGate: { status: "FAIL", reasons: ["holdoutErrors check failed"], checks: { holdoutErrors: false } },
  });
  const failedStaging = buildArtifact({
    runId: "srun-fail-staging",
    selectedCandidateId: "cand-fail-staging",
    stagingStatus: "FAIL",
    stagingReasons: ["p95 total latency exceeded"],
  });
  const offlineOnly = buildArtifact({
    runId: "srun-offline-only",
    selectedCandidateId: "cand-offline-only",
    source: "canned-offline",
  });
  const passRun1 = buildArtifact({ runId: "srun-pass-1", selectedCandidateId: "cand-pass-1" });
  const passRun2 = buildArtifact({ runId: "srun-pass-2", selectedCandidateId: "cand-pass-2" });

  for (const a of [failedGate, failedStaging, offlineOnly, passRun1, passRun2]) {
    const res = await runsRoute.POST(jsonReq("http://localhost/api/harness/runs", a));
    assert.equal(res.status, 201);
  }

  // Gate/staging/source checks block promotion (422).
  for (const badRunId of ["srun-fail-gate", "srun-fail-staging", "srun-offline-only"]) {
    const res = await promoteRoute.POST(
      jsonReq("http://localhost/api/harness/release/promote", {
        taskFamily: "role-dialogue",
        runId: badRunId,
        canaryPercent: 10,
        reason: "should be blocked",
      }),
    );
    assert.equal(res.status, 422);
  }

  // Promote passRun1 to 10% canary.
  const p1Res = await promoteRoute.POST(
    jsonReq("http://localhost/api/harness/release/promote", {
      taskFamily: "role-dialogue",
      runId: "srun-pass-1",
      canaryPercent: 10,
      reason: "promote v1 canary",
    }),
  );
  assert.equal(p1Res.status, 200);
  const p1 = (await p1Res.json()).pointer;
  assert.equal(p1.state, "canary");
  assert.equal(p1.canaryPercent, 10);
  assert.equal(p1.activeCandidateId, "cand-pass-1");
  assert.equal(p1.previousCandidateId, "baseline");

  // Promote passRun2 to 25% canary -> previous pointer now points to passRun1.
  const p2Res = await promoteRoute.POST(
    jsonReq("http://localhost/api/harness/release/promote", {
      taskFamily: "role-dialogue",
      runId: "srun-pass-2",
      canaryPercent: 25,
      reason: "promote v2 canary",
    }),
  );
  assert.equal(p2Res.status, 200);
  const p2 = (await p2Res.json()).pointer;
  assert.equal(p2.activeCandidateId, "cand-pass-2");
  assert.equal(p2.previousCandidateId, "cand-pass-1");
  assert.equal(p2.previousRunId, "srun-pass-1");

  const { autoRollbackRelease } = await import("../src/server/harness");
  await assert.rejects(autoRollbackRelease({
    taskFamily: "role-dialogue", errorRate: 1, timeoutRate: 1, sampleSize: 1,
  }, "watch", p1.version), /旧版本观测/);

  // Healthy telemetry does NOT trigger auto-rollback.
  const healthyRes = await autoRollbackRoute.POST(
    jsonReq("http://localhost/api/harness/release/auto-rollback", {
      taskFamily: "role-dialogue",
      errorRate: 0.01,
      timeoutRate: 0.01,
      baselineComposite: 0.85,
      candidateComposite: 0.90,
      sampleSize: 100,
    }),
  );
  assert.equal(healthyRes.status, 200);
  assert.equal((await healthyRes.json()).rolledBack, false);

  // Pure evaluator check for quality regression threshold.
  const regEval = evaluateAutoRollback(p2, {
    errorRate: 0.0,
    timeoutRate: 0.0,
    baselineComposite: 0.90,
    candidateComposite: 0.80,
  });
  assert.equal(regEval.shouldRollback, true);
  assert.match(regEval.reasons[0], /qualityRegression/);

  // Breached errorRate + timeoutRate triggers automatic rollback to previous pointer (cand-pass-1).
  const autoRes = await autoRollbackRoute.POST(
    jsonReq("http://localhost/api/harness/release/auto-rollback", {
      taskFamily: "role-dialogue",
      errorRate: 0.12,
      timeoutRate: 0.08,
      baselineComposite: 0.90,
      candidateComposite: 0.82,
      sampleSize: 100,
      reason: "canary monitor alert",
    }),
  );
  assert.equal(autoRes.status, 200);
  const autoPayload = await autoRes.json();
  assert.equal(autoPayload.rolledBack, true);
  assert.equal(autoPayload.pointer.state, "rolled_back");
  assert.equal(autoPayload.pointer.activeCandidateId, "cand-pass-1");
  assert.equal(autoPayload.pointer.activeRunId, "srun-pass-1");
  assert.equal(autoPayload.audit.action, "auto_rollback");

  // Manual rollback returns to baseline.
  const manualRes = await rollbackRoute.POST(
    jsonReq("http://localhost/api/harness/release/rollback", {
      taskFamily: "role-dialogue",
      reason: "manual rollback to baseline",
    }),
  );
  assert.equal(manualRes.status, 200);
  const manualPayload = await manualRes.json();
  assert.equal(manualPayload.pointer.activeCandidateId, "baseline");
  assert.equal(manualPayload.pointer.canaryPercent, 0);
  assert.equal(manualPayload.audit.action, "rollback");

  // Status API returns full audit history AND all 5 immutable artifacts are still preserved.
  const statusRes = await statusRoute.GET(jsonReq("http://localhost/api/harness/release/status?taskFamily=role-dialogue"));
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  const actions = status.audit.map((a: { action: string }) => a.action);
  assert.ok(actions.includes("promote") && actions.includes("auto_rollback") && actions.includes("rollback") && actions.includes("import"));

  const remainingRuns = await db.pool.query("SELECT count(*)::int AS c FROM harness.eval_runs");
  assert.equal(remainingRuns.rows[0].c, 5);
});
