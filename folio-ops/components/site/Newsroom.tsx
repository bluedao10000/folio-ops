"use client";
import { decisionAdvice, decisionSummary } from "./decisionAdvice";
import { useState, useEffect } from "react";
type Item = {
  work: string;
  chapter: string;
  series: string;
  title?: string;
  version: number;
  episode: number;
  stage: string;
  attempts: number;
  issue?: string;
  visual?: number;
  writing?: number;
  metrics: Record<string, number>;
};
type State = {
  plan?: string;
  policy: {
    rollout: boolean;
    paused: boolean;
    calls: number;
    images: number;
    daily_images: number;
    daily_calls: number;
  };
  rows: Item[];
  history: {
    work: string;
    chapter: string;
    created: string;
    action: string;
    note?: string;
  }[];
};
const label: Record<string, string> = {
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
export function Newsroom() {
  const [data, set] = useState<State | null>(null),
    [error, fail] = useState(false),
    [filter, choose] = useState("all");
  async function load() {
    try {
      const r = await fetch("/api/newsroom", { cache: "no-store" });
      if (!r.ok) throw Error();
      set(await r.json());
      fail(false);
    } catch {
      fail(true);
    }
  }
  useEffect(() => {
    void load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);
  async function act(x: Item, action: string) {
    if (
      action === "restore" &&
      !window.confirm("恢复上一版？没有历史版本时将回到原始章节。")
    )
      return;
    const r = await fetch("/api/newsroom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        work: x.work,
        chapter: x.chapter,
        version: x.version,
        stage: x.stage,
      }),
    });
    if (r.ok) await load();
    else fail(true);
  }
  if (!data) return error ? <p>编辑部暂时无法连接</p> : null;
  const { policy: p, rows, history } = data;
  const count = (name: string) => rows.filter((x) => x.stage === name).length;
  const pending = count("decision");
  return (
    <section className="newsroom">
      <h2>
        AI 编辑部　
        <small>
          {p.paused ? "已暂停" : p.rollout ? "自动运营" : "样板验收中"}
        </small>
      </h2>
      <p>
        已验收 {count("verified")} / {rows.length} 集　·　待决策 {pending}
        　·　今日文字与审校 {p.calls}/{p.daily_calls}　·　出图任务 {p.images}/
        {p.daily_images}
      </p>
      {error && <p role="alert">请求失败或版本变化，请刷新重试。</p>}
      {pending > 0 && <p>待决策分类　{decisionSummary(rows)}</p>}
      {data.plan && <p>选题建议　{data.plan}</p>}
      <details open={pending > 0}>
        <summary>内容进度与近七日表现</summary>
        <select
          aria-label="内容筛选"
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="all">全部作品</option>
          {Array.from(new Set(rows.map((x) => x.stage))).map((k) => (
            <option key={k} value={k}>
              {label[k]} ({count(k)})
            </option>
          ))}
        </select>
        {rows
          .filter((x) => filter === "all" || filter === x.stage)
          .map((x) => (
            <div className="edition-row" key={x.work + x.chapter}>
              <b>
                {x.series} · {x.episode}　{label[x.stage]}
              </b>
              <div>
                {x.title}　v{x.version}　文稿 {x.writing || "—"}　画面{" "}
                {x.visual || "—"}
              </div>
              <small>
                访问 {x.metrics.chapter_view || 0}　读完{" "}
                {x.metrics.chapter_complete || 0}　开聊 {x.metrics.turn1 || 0}
                　两轮 {x.metrics.turn2 || 0}（每日去重累加）
              </small>
              {x.stage === "decision" && (
                <p>
                  <strong>{decisionAdvice(x.issue)[0]}　</strong>
                  {decisionAdvice(x.issue)[1]}
                </p>
              )}
              {x.issue && <p>{x.issue}</p>}
              {x.stage === "verified" ? (
                <button onClick={() => act(x, "restore")}>恢复旧版</button>
              ) : (
                ["decision", "deferred"].includes(x.stage) && (
                  <>
                    <button onClick={() => act(x, "retry")}>重新制作</button>
                    {x.stage === "decision" && (
                      <button onClick={() => act(x, "defer")}>暂缓</button>
                    )}
                  </>
                )
              )}
            </div>
          ))}
      </details>
      <details>
        <summary>最近执行记录</summary>
        {history.map((x, i) => (
          <p key={i}>
            {new Date(x.created).toLocaleTimeString("zh-CN")}　
            {label[x.action] || x.action} · {x.work}/{x.chapter}　{x.note}
          </p>
        ))}
      </details>
    </section>
  );
}
