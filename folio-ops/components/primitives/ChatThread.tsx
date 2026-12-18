"use client";

import { ArrowDown, ArrowRight, MediaImage, WarningCircle } from "iconoir-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Mode, Pack, PackChange } from "@/src/contracts/ops-types";
import type { Turn } from "../site/useOps";
import { packLabels, postLink } from "../site/ops-data";

interface ActionProps {
  packs?: ReadonlyMap<string, Pack>;
  busy?: boolean;
  onSave?(changes: PackChange[]): Promise<boolean>;
}

function PackAction({ changes, packs, busy, onSave }: ActionProps & { changes: PackChange[] }) {
  const [result, setResult] = useState("");
  const [saved, setSaved] = useState(false);
  const stale = changes.some(({ packId, version }) => {
    const pack = packs?.get(packId);
    return pack && pack.version !== version;
  });

  async function save() {
    if (busy || saved || !onSave) return;
    setResult("");
    try {
      if (await onSave(changes)) {
        setSaved(true);
        setResult("操作已保存");
      }
    } catch (error) {
      setResult(error instanceof Error ? error.message : "无法保存图文包");
    }
  }

  if (!changes.length) return null;
  return (
    <section className="ops-pack-action">
      <h3>Pi 建议的操作</h3>
      <ul>
        {changes.map(({ packId, status, externalPostUrl }) => {
          const url = postLink(externalPostUrl);
          return <li key={packId}><span>{packs?.get(packId)?.title ?? packId}</span><strong>{packLabels[status]}</strong>
            {url && <a href={url} target="_blank" rel="noreferrer" title={url}>{url}</a>}</li>;
        })}
      </ul>
      {result && <p role={saved ? "status" : "alert"}>{result}</p>}
      {!result && stale && <p role="status">图文包已有变更，请重新查询。</p>}
      <button className="ops-button ops-primary" type="button" data-testid="pack-action-apply"
        disabled={busy || saved || stale || !onSave} onClick={save}>{saved ? "已应用" : "应用操作"}</button>
    </section>
  );
}

function AgentReply({ turn, onOpen, ...actions }: ActionProps & { turn: Turn; onOpen(id: string): void }) {
  const { ended, result, text, tools } = turn;
  const activeTool = tools.findLast(({ phase }) => phase === "start");
  const error = turn.error || (ended === "error" ? "本轮处理失败。" : "");
  return (
    <div className="ops-agent-reply" role="group" aria-label="助手回复">
      {ended && tools.length > 0 && (
        <details className="ops-trace">
          <summary>工具步骤（{tools.length}）</summary>
          <ul>
            {tools.map((step, index) => (
              <li key={`${step.tool}:${index}`}>
                <span>{step.label}</span>
                <span className="ops-trace-state" data-phase={step.phase}>
                  {step.phase === "end" ? "已完成" : step.phase === "error" ? "出错" : "未完成"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {text && <p className="ops-agent-text">{text}</p>}
      {turn.hooks && (
        <details className="ops-hooks">
          <summary>剧集钩子 · {turn.hooks.workTitle}</summary>
          <p>{turn.hooks.hook}</p>
          {turn.hooks.highlights.length > 0 && <ul>{turn.hooks.highlights.map((text, i) => <li key={i}>{text}</li>)}</ul>}
          {turn.hooks.questions.length > 0 && <p>{turn.hooks.questions.join("　")}</p>}
        </details>
      )}
      {error && <p className="ops-message-error" role="alert"><WarningCircle width={16} height={16} aria-hidden="true" />{error}</p>}
      {ended === "stopped" && <p className="ops-thread-stopped" role="status">已停止此轮。</p>}
      {result && <button type="button" className="ops-chat-pack" onClick={() => onOpen(result.packId)}>
        <MediaImage width={16} height={16} aria-hidden="true" /><span>{result.title}</span><ArrowRight width={15} height={15} aria-hidden="true" />
      </button>}
      {ended === "done" && turn.actions?.map((changes, index) => <PackAction key={index} changes={changes} {...actions} />)}
      {!ended && (
        <p className="ops-thread-progress" role="status">
          <span className="ops-thread-spinner" aria-hidden="true" />
          <span>{activeTool?.label ?? (text ? "正在回复" : "正在处理")}</span>
        </p>
      )}
    </div>
  );
}

function nearLatest(area: HTMLDivElement) {
  return area.scrollHeight - area.scrollTop - area.clientHeight <= 12;
}

export function ChatThread({ turns, mode, blank, leading, onOpen, ...actions }: ActionProps & {
  turns: Turn[]; mode: Mode; blank?: ReactNode; leading?: ReactNode; onOpen(id: string): void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previousId = useRef<number>(undefined);
  const [showLatest, setShowLatest] = useState(false);
  const current = turns.filter((turn) => turn.mode === mode);
  const last = current.at(-1);
  const hasTurns = Boolean(last);

  useLayoutEffect(() => {
    const area = scroll.current;
    if (!last || !area?.clientHeight) return;
    if (previousId.current !== last.id) {
      previousId.current = last.id;
      following.current = true;
    }
    if (following.current) area.scrollTop = area.scrollHeight;
    setShowLatest(!nearLatest(area));
  }, [last]);

  useEffect(() => {
    const area = scroll.current;
    const body = content.current;
    if (!hasTurns || !area || !body) return;
    const observer = new ResizeObserver((entries) => {
      if (!area.clientHeight) return;
      if (following.current && entries.some(({ target }) => target === area)) area.scrollTop = area.scrollHeight;
      setShowLatest(!nearLatest(area));
    });
    observer.observe(area);
    observer.observe(body);
    return () => observer.disconnect();
  }, [hasTurns]);

  function jumpToLatest() {
    const area = scroll.current;
    if (!area) return;
    following.current = true;
    area.scrollTop = area.scrollHeight;
    area.focus({ preventScroll: true });
    setShowLatest(false);
  }

  return (
    <div className="ops-thread-frame">
      <div ref={scroll} className="ops-thread-scroll" role="region" aria-label="对话区" tabIndex={0} onScroll={(event) => {
        const area = event.currentTarget;
        if (!hasTurns || !area.clientHeight) return;
        following.current = nearLatest(area);
        setShowLatest(!following.current);
      }}>
        <div ref={content}>
          {leading}
          {(hasTurns || blank) && <div className="ops-thread">
            {!hasTurns && blank}
            {current.map((turn) => (
              <div className="ops-turn" key={turn.id}>
                <div className="ops-user-msg" role="group" aria-label="你的消息">
                  {turn.selection && <blockquote>{turn.selection}</blockquote>}{turn.prompt}
                </div>
                <AgentReply turn={turn} onOpen={onOpen} {...actions} />
              </div>
            ))}
          </div>}
        </div>
      </div>
      {hasTurns && showLatest && <button type="button" className="ops-button ops-thread-latest" onClick={jumpToLatest}>
        <ArrowDown width={15} height={15} aria-hidden="true" />返回最新消息
      </button>}
    </div>
  );
}
