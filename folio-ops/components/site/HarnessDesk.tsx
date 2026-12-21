"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type {
  HarnessSummary,
  HarnessTaskFamily,
  ReleasePointer,
  StoredEvalRun,
} from "@/src/server/harness";

const familyTitle: Record<HarnessTaskFamily, string> = {
  "role-dialogue": "角色对话 (role-dialogue)",
  "story-qa": "剧情问答 (story-qa)",
};

const stateLabel: Record<ReleasePointer["state"], string> = {
  baseline: "基线 (baseline)",
  canary: "灰度中 (canary)",
  active: "全量生效 (active)",
  rolled_back: "已回滚 (rolled_back)",
};

function fmtScore(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toFixed(3);
}

function fmtDelta(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(3)}`;
}

function fmtMs(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value)}ms`;
}

function fmtPct(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function formatMetrics(values?: Record<string, number>): string {
  if (!values || Object.keys(values).length === 0) return "暂无维度分数";
  return Object.entries(values)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v.toFixed(2)}`)
    .join(" · ");
}

export function HarnessDesk({ compact = false }: { compact?: boolean }) {
  const [summary, setSummary] = useState<HarnessSummary | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"all" | HarnessTaskFamily>("all");
  const [selectedRun, setSelectedRun] = useState<StoredEvalRun | null>(null);
  const [importDraft, setImportDraft] = useState("");
  const [canaryPct, setCanaryPct] = useState<Record<HarnessTaskFamily, number>>({
    "role-dialogue": 10,
    "story-qa": 10,
  });

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/harness/summary", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as HarnessSummary;
      setSummary(data);
      setError("");
    } catch {
      setError("Harness 指标服务暂不可用");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function inspectRun(runId: string) {
    setNotice("");
    try {
      const response = await fetch(`/api/harness/runs/${encodeURIComponent(runId)}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const { run } = (await response.json()) as { run: StoredEvalRun };
      setSelectedRun(run);
    } catch {
      setNotice(`无法读取评测记录 ${runId}`);
    }
  }

  async function submitImport() {
    if (!importDraft.trim() || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const parsed = JSON.parse(importDraft) as unknown;
      const response = await fetch("/api/harness/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const payload = (await response.json()) as { error?: string; run?: StoredEvalRun; created?: boolean };
      if (!response.ok) {
        setNotice(payload.error || "导入失败");
      } else {
        setImportDraft("");
        setNotice(payload.created ? `已导入不可变评测记录 ${payload.run?.runId}` : `记录 ${payload.run?.runId} 已存在（幂等跳过）`);
        await load();
      }
    } catch {
      setNotice("请输入合法的 EvalArtifact JSON");
    } finally {
      setBusy(false);
    }
  }

  async function promote(family: HarnessTaskFamily, run: StoredEvalRun, pointer: ReleasePointer) {
    if (busy) return;
    const pct = canaryPct[family] || 10;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/harness/release/promote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskFamily: family,
          runId: run.runId,
          canaryPercent: pct,
          expectedVersion: pointer.version,
          reason: `Ops 面板灰度推进 ${run.selectedCandidateId} (${pct}%)`,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setNotice(payload.error || "灰度推进失败");
      } else {
        setNotice(`${family} 已切至 ${run.selectedCandidateId}（${pct}%）`);
        await load();
      }
    } catch {
      setNotice("灰度推进请求失败");
    } finally {
      setBusy(false);
    }
  }

  async function rollback(family: HarnessTaskFamily, pointer: ReleasePointer) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/harness/release/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskFamily: family,
          expectedVersion: pointer.version,
          reason: `Ops 面板手动回滚至 ${pointer.previousCandidateId}`,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setNotice(payload.error || "回滚失败");
      } else {
        setNotice(`${family} 已回滚至上一指针 ${pointer.previousCandidateId}（Artifact 保留）`);
        await load();
      }
    } catch {
      setNotice("回滚请求失败");
    } finally {
      setBusy(false);
    }
  }

  const runs = (summary?.recentRuns ?? []).filter((r) => filter === "all" || r.taskFamily === filter);

  return (
    <section className="newsroom" data-testid="harness-desk" aria-label="FolioHarness 指标与灰度面板">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h2>
          FolioHarness 评测与灰度　
          <small>独立 harness 数据域 · 仅限运营访问</small>
        </h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" disabled={busy} onClick={() => void load()}>刷新</button>
          {compact && (
            <Link href="/harness" style={{ fontSize: 13, textDecoration: "underline" }}>
              打开完整面板
            </Link>
          )}
        </div>
      </div>

      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      {summary && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12, marginTop: 8 }}>
            {(["role-dialogue", "story-qa"] as const).map((family) => {
              const item = summary.families[family];
              const p = item.pointer;
              const latest = item.latestRun;
              const canPromoteLatest = Boolean(
                latest &&
                latest.source === "staging" &&
                latest.qualityGateStatus === "PASS" &&
                latest.stagingStatus === "PASS",
              );
              return (
                <div
                  key={family}
                  className="edition-row"
                  data-testid={`harness-family-${family}`}
                  style={{ display: "grid", gap: 6, padding: 12, borderRadius: 10 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong>{familyTitle[family]}</strong>
                    <span className="ops-tag" data-tone={p.state === "canary" ? "orange" : p.state === "active" ? "green" : "blue"}>
                      {stateLabel[p.state]} {p.canaryPercent > 0 ? `· ${p.canaryPercent}%` : ""}
                    </span>
                  </div>
                  <small>
                    当前指针：<code>{p.activeCandidateId}</code>　·　上一指针：<code>{p.previousCandidateId}</code>　·　v{p.version}
                  </small>
                  <small>
                    回滚阈值：错误率 &gt; {fmtPct(p.thresholds.maxErrorRate)} · 超时率 &gt; {fmtPct(p.thresholds.maxTimeoutRate)} · 质量回归 &gt; {fmtScore(p.thresholds.maxQualityRegression)}
                  </small>
                  <small>
                    累计 Staging Runs：{item.totalRuns}（双 PASS：{item.passedRuns}）
                  </small>
                  {latest ? (
                    <div style={{ fontSize: 12, display: "grid", gap: 3 }}>
                      <div>
                        最近 Run：<code>{latest.runId}</code> · Candidate <code>{latest.selectedCandidateId}</code>
                      </div>
                      <div>
                        Gate：<b>{latest.qualityGateStatus}</b> · Staging：<b>{latest.stagingStatus}</b> · Holdout 错误：{latest.candidateSummary.holdoutErrors}/{latest.candidateSummary.holdoutTotal}
                      </div>
                      <div>
                        综合分：{fmtScore(latest.metrics.candidateComposite)}（Delta {fmtDelta(latest.metrics.compositeDelta)}） · 维度：{formatMetrics(latest.metrics.candidate)}
                      </div>
                      <div>
                        延迟：TTFT avg {fmtMs(latest.latency.candidate.ttft.avgMs)} / p95 {fmtMs(latest.latency.candidate.ttft.p95Ms)} · Total avg {fmtMs(latest.latency.candidate.total.avgMs)} / p95 {fmtMs(latest.latency.candidate.total.p95Ms)}
                      </div>
                    </div>
                  ) : (
                    <small>尚未导入真实 staging 评测 Artifact。</small>
                  )}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
                    <label style={{ fontSize: 12 }}>
                      灰度比例{" "}
                      <select
                        aria-label={`${family} 灰度比例`}
                        value={canaryPct[family]}
                        disabled={busy}
                        onChange={(e) => setCanaryPct((prev) => ({ ...prev, [family]: Number(e.target.value) }))}
                      >
                        <option value={5}>5%</option>
                        <option value={10}>10%</option>
                        <option value={25}>25%</option>
                        <option value={50}>50%</option>
                        <option value={100}>100%</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={busy || !canPromoteLatest || !latest}
                      onClick={() => latest && void promote(family, latest, p)}
                    >
                      推进最近通过 Run
                    </button>
                    <button
                      type="button"
                      disabled={busy || (p.state === "baseline" && p.activeCandidateId === "baseline")}
                      onClick={() => void rollback(family, p)}
                    >
                      回滚至上一指针
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <details open={!compact} style={{ marginTop: 10 }}>
            <summary>评测记录列表（{runs.length}）</summary>
            <div style={{ margin: "8px 0", display: "flex", gap: 8, alignItems: "center" }}>
              <select aria-label="按任务族筛选" value={filter} onChange={(e) => setFilter(e.target.value as "all" | HarnessTaskFamily)}>
                <option value="all">全部任务族</option>
                <option value="role-dialogue">role-dialogue</option>
                <option value="story-qa">story-qa</option>
              </select>
            </div>
            {runs.length === 0 ? (
              <p>暂无已导入的评测记录。</p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ textAlign: "left", borderBottom: "1px solid currentColor" }}>
                      <th style={{ padding: "6px 8px" }}>Run</th>
                      <th style={{ padding: "6px 8px" }}>任务族</th>
                      <th style={{ padding: "6px 8px" }}>Candidate</th>
                      <th style={{ padding: "6px 8px" }}>综合分 / Delta</th>
                      <th style={{ padding: "6px 8px" }}>Holdout</th>
                      <th style={{ padding: "6px 8px" }}>TTFT / Total (p95)</th>
                      <th style={{ padding: "6px 8px" }}>Gate / Staging</th>
                      <th style={{ padding: "6px 8px" }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.slice(0, compact ? 5 : 30).map((r) => (
                      <tr key={r.runId} style={{ borderBottom: "1px solid rgba(128,128,128,0.2)" }}>
                        <td style={{ padding: "6px 8px" }}><code>{r.runId}</code></td>
                        <td style={{ padding: "6px 8px" }}>{r.taskFamily}</td>
                        <td style={{ padding: "6px 8px" }}><code>{r.selectedCandidateId}</code></td>
                        <td style={{ padding: "6px 8px" }}>
                          {fmtScore(r.metrics.candidateComposite)} ({fmtDelta(r.metrics.compositeDelta)})
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.candidateSummary.holdoutErrors === 0 ? "PASS" : `ERR ${r.candidateSummary.holdoutErrors}`}/{r.candidateSummary.holdoutTotal}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {fmtMs(r.latency.candidate.ttft.p95Ms)} / {fmtMs(r.latency.candidate.total.p95Ms)}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.qualityGateStatus} / {r.stagingStatus}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          <button type="button" onClick={() => void inspectRun(r.runId)}>详情</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>

          {selectedRun && (
            <div className="edition-row" style={{ marginTop: 10, padding: 12, borderRadius: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>Run 详情：{selectedRun.runId}</strong>
                <button type="button" onClick={() => setSelectedRun(null)}>关闭</button>
              </div>
              <p style={{ fontSize: 12 }}>
                manifestHash: <code>{selectedRun.manifestHash.slice(0, 16)}…</code> · trainingHash: <code>{selectedRun.trainingHash.slice(0, 16)}…</code> · artifactSha256: <code>{selectedRun.artifactSha256.slice(0, 16)}…</code>
              </p>
              <p style={{ fontSize: 12 }}>
                策略：{selectedRun.candidateConfig.strategy} · 模型：{selectedRun.candidateConfig.model || "—"} · Pairwise：{selectedRun.pairwise.winner}（+{selectedRun.pairwise.casesImproved} / -{selectedRun.pairwise.casesRegressed} / ={selectedRun.pairwise.casesTied}）
              </p>
              <p style={{ fontSize: 12 }}>
                Trace 摘要：{selectedRun.traceSummary.traceSchemaVersion} · 总计 {selectedRun.traceSummary.totalTraces} 条（错误 {selectedRun.traceSummary.errorTraces} · Holdout {selectedRun.traceSummary.holdoutTraces}）
              </p>
            </div>
          )}

          {!compact && (
            <details style={{ marginTop: 10 }}>
              <summary>导入不可变 Staging Artifact JSON</summary>
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                <textarea
                  aria-label="评测 Artifact JSON"
                  rows={6}
                  value={importDraft}
                  onChange={(e) => setImportDraft(e.target.value)}
                  placeholder='粘贴 staging_eval.go 产出的 folio-harness-artifact/v1 JSON'
                  style={{ width: "100%", fontFamily: "monospace", fontSize: 12, padding: 8 }}
                />
                <div>
                  <button type="button" disabled={busy || !importDraft.trim()} onClick={() => void submitImport()}>
                    校验并导入 Artifact
                  </button>
                </div>
              </div>
            </details>
          )}

          <details style={{ marginTop: 10 }}>
            <summary>灰度与发布审计记录（{summary.recentAudit.length}）</summary>
            {summary.recentAudit.length === 0 ? (
              <p>暂无审计记录。</p>
            ) : (
              summary.recentAudit.map((entry) => (
                <p key={entry.id} style={{ fontSize: 12 }}>
                  {new Date(entry.createdAt).toLocaleString("zh-CN")} · <b>{entry.action}</b> · {entry.taskFamily} ·{" "}
                  <code>{entry.fromCandidateId ?? "—"}</code> → <code>{entry.toCandidateId}</code> ({entry.toCanaryPercent}%) · {entry.actor} · {entry.reason}
                </p>
              ))
            )}
          </details>
        </>
      )}
    </section>
  );
}
