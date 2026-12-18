"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

const textField = z.string().nullish();
const numericField = z.union([z.number(), z.string()]);
const newsroomSchema = z.object({
  plan: textField,
  policy: z.object({
    rollout: z.boolean(),
    paused: z.boolean(),
    calls: numericField,
    images: numericField,
    daily_images: z.number(),
    daily_calls: z.number(),
  }),
  rows: z.array(z.object({
    work: z.string(),
    chapter: z.string(),
    series: textField,
    title: textField,
    version: z.number(),
    episode: z.number(),
    stage: z.string(),
    issue: textField,
    visual: numericField.nullish(),
    writing: numericField.nullish(),
    metrics: z.record(z.string(), z.number()),
  })),
  history: z.array(z.object({
    work: z.string(),
    chapter: z.string(),
    created: z.string(),
    action: z.string(),
    note: textField,
  })),
}).nullable();

type NewsroomData = z.infer<typeof newsroomSchema>;
type Edition = NonNullable<NewsroomData>["rows"][number];
type Action = "restore" | "retry" | "defer";
type Request = { controller: AbortController; kind: "read" | "write" };

const labels: Record<string, string> = {
  decision: "需要决策",
  deferred: "已暂缓",
  verified: "已验收",
  queued: "等待编辑",
  art: "配图中",
  ready: "等待发布",
  staged: "线上验收中",
  review: "文稿审核",
  visual: "视觉审核",
  retry: "重新处理",
  master: "图片已入库",
  restore: "恢复旧版",
  defer: "暂缓",
  plan: "选题建议",
  experiment: "标题实验",
  health: "巡检",
  refresh: "资料更新",
  winner: "实验结论",
  retain: "保留原标题",
  alert: "已通知",
  prompt2: "调整提问",
  prompt3: "调整提问",
};

export function useNewsroom() {
  const [data, setData] = useState<NewsroomData>();
  const [error, setError] = useState(false);
  const [actionIssue, setActionIssue] = useState("");
  const [saving, setSaving] = useState(false);
  const request = useRef<Request | null>(null);

  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = { controller, kind: "read" };
    try {
      const response = await fetch("/api/newsroom", {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) throw new Error();
      const next = newsroomSchema.parse(await response.json());
      if (!controller.signal.aborted) {
        setData(next);
        setError(false);
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current?.controller === controller) request.current = null;
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(load, 60_000);
    return () => {
      window.clearInterval(interval);
      request.current?.controller.abort();
      request.current = null;
    };
  }, [load]);

  async function act(edition: Edition, action: Action) {
    if (request.current?.kind === "write") return;
    if (action === "restore" && !window.confirm("恢复上一版？没有历史版本时将回到原始章节。")) return;
    request.current?.controller.abort();
    const controller = new AbortController();
    request.current = { controller, kind: "write" };
    setActionIssue("");
    setSaving(true);
    try {
      const { work, chapter, version, stage } = edition;
      const response = await fetch("/api/newsroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, work, chapter, version, stage }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (response.status === 409) setActionIssue("内容版本已变化，请核对最新状态后再操作。");
      else if (!response.ok) throw new Error();
    } catch {
      if (!controller.signal.aborted) setActionIssue("操作未能确认，请核对最新状态后重试。");
    } finally {
      if (request.current?.controller === controller) {
        request.current = null;
        setSaving(false);
        void load();
      }
    }
  }

  return { data, error, actionIssue, saving, load, act, pending: data?.rows.filter(({ stage }) => stage === "decision").length ?? 0 };
}

export function Newsroom({ data, error, actionIssue, saving, load, act, pending }: ReturnType<typeof useNewsroom>) {
  const [filter, setFilter] = useState("all");
  if (data === null && !error) return null;
  const policy = data?.policy;
  const stageCounts = new Map<string, number>();
  for (const { stage } of data?.rows ?? []) stageCounts.set(stage, (stageCounts.get(stage) ?? 0) + 1);
  const visibleRows = data?.rows.filter(({ stage }) => filter === "all" || filter === stage) ?? [];

  return (
    <section className="ops-newsroom" aria-labelledby="ops-newsroom-title">
      <header>
        <h2 id="ops-newsroom-title">AI 编辑部</h2>
        {policy && <span>{policy.paused ? "已暂停" : policy.rollout ? "自动运营" : "样板验收中"}</span>}
      </header>
      {error && (
        <p className="ops-newsroom-alert" role="alert">
          编辑部暂时无法连接
          <button type="button" onClick={() => void load()}>重试</button>
        </p>
      )}
      {actionIssue && <p className="ops-newsroom-alert" role="alert">{actionIssue}</p>}
      {data === undefined && !error && <p role="status">正在读取编辑部…</p>}
      {data && (
        <>
          <p>已验收 {stageCounts.get("verified") ?? 0}/{data.rows.length} 集 · 待决策 {pending} · 文字与审校 {data.policy.calls}/{data.policy.daily_calls} · 出图 {data.policy.images}/{data.policy.daily_images}</p>
          {data.plan && <p>{data.plan}</p>}
          <details open={pending > 0 || undefined}>
            <summary>内容进度与近七日表现</summary>
            <select aria-label="内容筛选" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">全部进度</option>
              {Array.from(stageCounts, ([stage, count]) => (
                <option key={stage} value={stage}>{labels[stage] ?? stage}（{count}）</option>
              ))}
            </select>
            <div className="ops-newsroom-editions">
              {visibleRows.map((edition) => (
                <article className="ops-newsroom-edition" key={`${edition.work}:${edition.chapter}`}>
                  <strong>{edition.series || edition.work} · 第 {edition.episode} 集 · {labels[edition.stage] ?? edition.stage}</strong>
                  <div>{edition.title && `${edition.title} · `}v{edition.version} · 文稿 {edition.writing ?? "—"} · 画面 {edition.visual ?? "—"}</div>
                  <small>访问 {edition.metrics.chapter_view ?? 0} · 读完 {edition.metrics.chapter_complete ?? 0} · 开聊 {edition.metrics.turn1 ?? 0} · 两轮 {edition.metrics.turn2 ?? 0}（每日去重累加）</small>
                  {edition.issue && <p>{edition.issue}</p>}
                  {edition.stage === "decision" && <p>连续复核未通过。建议先暂缓，资料更新后再制作。当前线上内容保持不变。</p>}
                  {edition.stage === "verified" && (
                    <button type="button" disabled={saving} onClick={() => void act(edition, "restore")}>恢复旧版</button>
                  )}
                  {(edition.stage === "decision" || edition.stage === "deferred") && (
                    <>
                      <button type="button" disabled={saving} onClick={() => void act(edition, "retry")}>重新制作</button>
                      {edition.stage === "decision" && <button type="button" disabled={saving} onClick={() => void act(edition, "defer")}>暂缓</button>}
                    </>
                  )}
                </article>
              ))}
            </div>
          </details>
          <details>
            <summary>最近执行记录</summary>
            <ol className="ops-newsroom-history">
              {data.history.map((item, index) => (
                <li key={index}>
                  {new Date(item.created).toLocaleTimeString("zh-CN")} · {labels[item.action] ?? item.action} · {item.work}/{item.chapter}{item.note && ` · ${item.note}`}
                </li>
              ))}
            </ol>
          </details>
        </>
      )}
    </section>
  );
}
