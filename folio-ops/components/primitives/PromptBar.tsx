"use client";

import { ArrowUp, AtSign, Check, NavArrowDown, Plus, Square, Xmark } from "iconoir-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { styleLabels, visualStyles, type Brief, type Channel, type Episode, type Mode, type Provider, type VisualStyle } from "@/src/contracts/ops-types";
import { channelLabels, commands, imageModelLabel } from "../site/ops-data";
import { ReferenceSummaryContext } from "./ReferencePicker";

type Panel = "options" | "model";

export function PromptBar({
  controls, mode, value, episodes, episode, channel, provider, imageModels, visualStyle, busy, disabled, focusKey, onChange, onEpisode,
  onChannel, onProvider, onVisualStyle, onSend, onStop, onDetach,
}: {
  controls?: ReactNode; mode: Mode; value: string; episodes: Episode[]; episode?: Episode; channel: Channel; provider: Provider;
  imageModels?: Brief["imageModels"]; visualStyle: VisualStyle; busy: boolean; disabled: boolean; focusKey: number;
  onChange(value: string): void; onEpisode(episode: Episode): void; onChannel(channel: Channel): void;
  onProvider(provider: Provider): void; onVisualStyle(style: VisualStyle): void; onSend(value: string): void; onStop(): void; onDetach(): void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastFocus = useRef(0);
  const optionsTrigger = useRef<HTMLButtonElement>(null);
  const summaryTrigger = useRef<HTMLButtonElement>(null);
  const optionsOpener = useRef<HTMLButtonElement | null>(null);
  const modelTrigger = useRef<HTMLButtonElement>(null);
  const optionsPanel = useRef<HTMLDivElement>(null);
  const modelPanel = useRef<HTMLDivElement>(null);
  const completionPanel = useRef<HTMLDivElement>(null);
  const listId = useId();
  const optionsId = useId();
  const modelId = useId();
  const [summary, setSummary] = useState<HTMLSpanElement | null>(null);
  const [panel, setPanel] = useState<Panel>();
  const [cursor, setCursor] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const fullCursor = cursor ?? value.length;
  const left = value.slice(0, fullCursor);
  const mentionMatch = /(?:^|\s)@([^@\n/]*)$/.exec(left);
  const attachedMention = episode && `${episode.workTitle} 第${episode.episode}集 `;
  const mention = attachedMention && mentionMatch?.[1].startsWith(attachedMention) ? null : mentionMatch;
  const command = /^\/[a-z]*$/i.test(left) ? left.toLowerCase() : null;
  const query = mention?.[1]?.trim().toLowerCase() ?? "";
  const mentionOptions = mention ? episodes.filter((item) => {
    const terms = `${item.workTitle} ${item.workSlug} 第${item.episode}集 ${item.characterName}`.toLowerCase();
    return terms.includes(query);
  }).slice(0, 6) : [];
  const commandOptions = command ? commands.filter(({ token }) => token.startsWith(command)) : [];
  const options = mention ? mentionOptions.length : commandOptions.length;
  const menuOpen = focused && !composing && !panel && Boolean(mention || options) && dismissed !== left;
  const active = Math.min(index, Math.max(0, options - 1));
  const production = mode === "studio" || mode === "morning";
  const modelLabel = imageModelLabel(provider, imageModels);

  function focus(end?: number) {
    input.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      if (end !== undefined) input.current?.setSelectionRange(end, end);
    });
  }

  useEffect(() => {
    if (lastFocus.current === focusKey) return;
    lastFocus.current = focusKey;
    if (focusKey > 0) {
      const area = input.current;
      area?.focus({ preventScroll: true });
      if (area) area.setSelectionRange(area.value.length, area.value.length);
    }
  }, [focusKey]);

  useLayoutEffect(() => {
    const area = input.current;
    const root = wrap.current;
    if (!area || !root) return;
    function resize() {
      if (!area) return;
      area.style.height = "0px";
      area.style.height = `${area.scrollHeight}px`;
    }
    resize();
    let width = root.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === root.clientWidth) return;
      width = root.clientWidth;
      resize();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [value]);

  const popup = panel ?? (menuOpen ? "completion" : undefined);
  useLayoutEffect(() => {
    const root = wrap.current;
    const body = popup === "model" ? modelPanel.current : popup === "options" ? optionsPanel.current : completionPanel.current;
    const anchor = popup === "model" ? modelTrigger.current : popup === "options" ? optionsTrigger.current : root;
    if (!popup || !root || !body || !anchor) return;
    const viewport = window.visualViewport;
    function place() {
      if (!root || !body || !anchor) return;
      const margin = 8;
      const gap = 6;
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const right = left + (viewport?.width ?? window.innerWidth);
      const bounds = anchor.getBoundingClientRect();
      const above = bounds.top - top - margin - gap;
      const below = bottom - bounds.bottom - margin - gap;
      const maxWidth = popup === "options" ? 380 : popup === "model" ? 250 : Infinity;
      const width = Math.min(root.clientWidth, right - left - margin * 2, maxWidth);
      const x = Math.max(left + margin, Math.min(bounds.left, right - margin - width));
      const preferAbove = popup === "completion" || below < (popup === "options" ? 310 : 112);
      const useAbove = preferAbove && above >= Math.min(below, 220);
      const room = useAbove ? above : below;
      const overlap = room < 90;
      Object.assign(body.style, {
        width: `${width}px`, left: `${x}px`,
        maxHeight: `${overlap ? bottom - top - margin * 2 : room}px`,
        top: overlap ? `${top + margin}px` : useAbove ? "auto" : `${bounds.bottom + gap}px`,
        bottom: useAbove && !overlap ? `${window.innerHeight - bounds.top + gap}px` : "auto",
      });
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(root);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [popup]);

  useLayoutEffect(() => {
    if (!panel) return;
    const body = panel === "options" ? optionsPanel.current : modelPanel.current;
    const trigger = panel === "options" ? optionsTrigger.current : modelTrigger.current;
    const referenceEntry = panel === "options" && optionsOpener.current === summaryTrigger.current
      ? body?.querySelector<HTMLElement>(".ops-reference-library") : undefined;
    const first = referenceEntry
      ?? body?.querySelector<HTMLElement>("button[aria-pressed=true]:not(:disabled), input:not(:disabled), select:not(:disabled)") ?? body;
    first?.focus({ preventScroll: true });
    referenceEntry?.scrollIntoView({ block: "nearest" });
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && (body?.contains(event.target) || trigger?.contains(event.target)
        || (panel === "options" && summaryTrigger.current?.contains(event.target)))) return;
      setPanel(undefined);
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      setPanel(undefined);
      const opener = panel === "options" ? optionsOpener.current : trigger;
      (opener?.isConnected ? opener : trigger)?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);

  useEffect(() => {
    if (menuOpen) completionPanel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [menuOpen, active]);

  function pick(position: number) {
    if (mention) {
      const item = mentionOptions[position];
      if (!item) return;
      const start = left.lastIndexOf("@");
      const insert = `@${item.workTitle} 第${item.episode}集 `;
      onChange(`${value.slice(0, start)}${insert}${value.slice(fullCursor)}`);
      setCursor(start + insert.length);
      setDismissed(left.slice(0, start) + insert);
      if (production) onEpisode(item);
      focus(start + insert.length);
    } else {
      const selected = commandOptions[position];
      if (!selected) return;
      const insert = `${selected.token} `;
      onChange(`${insert}${value.slice(fullCursor)}`);
      setCursor(insert.length);
      focus(insert.length);
    }
  }

  function send() {
    if (busy || disabled || !value.trim()) return;
    setPanel(undefined);
    setDismissed(left);
    onSend(value);
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (menuOpen && event.key === "Escape") {
      event.preventDefault();
      setDismissed(left);
      return;
    }
    if (menuOpen && options && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      setIndex((active + (event.key === "ArrowDown" ? 1 : options - 1)) % options);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (menuOpen && options && !event.metaKey && !event.ctrlKey) pick(active);
    else send();
  }

  function insertToken(token: "@" | "/") {
    const right = value.slice(fullCursor);
    const prefix = token === "/" ? "" : left && !/\s$/.test(left) ? `${left} ` : left;
    const next = token === "/" ? `/${value.replace(/^\/+/, "")}` : `${prefix}@${right}`;
    setPanel(undefined);
    onChange(next);
    setCursor(prefix.length + 1);
    setDismissed(undefined);
    setIndex(0);
    focus(prefix.length + 1);
  }

  function toggleOptions(trigger: HTMLButtonElement) {
    optionsOpener.current = trigger;
    setPanel(panel === "options" ? undefined : "options");
  }

  return (
    <div ref={wrap} className="ops-prompt-wrap" data-testid="chat-composer">
      <div className="ops-prompt">
        {production && (
          <div className="ops-prompt-details">
            {episode && <div className="ops-prompt-context">
              <AtSign width={13} height={13} aria-hidden="true" /> <span>{episode.workTitle} · 第 {episode.episode} 集</span>
              <button type="button" aria-label="移除剧集上下文" title="移除剧集上下文" onClick={() => { onDetach(); focus(); }}>
                <Xmark width={13} height={13} aria-hidden="true" />
              </button>
            </div>}
            {controls && (
              <button ref={summaryTrigger} type="button" className="ops-prompt-reference" aria-haspopup="dialog" aria-expanded={panel === "options"}
                aria-controls={optionsId} onClick={(event) => toggleOptions(event.currentTarget)}>
                <span id={`${optionsId}-reference`} ref={setSummary} />
              </button>
            )}
          </div>
        )}
        <textarea ref={input} aria-label="给 Pi 发送指令" data-testid="prompt-input" value={value} rows={1} maxLength={4_000}
          aria-autocomplete="list" aria-controls={menuOpen ? listId : undefined}
          aria-activedescendant={menuOpen && options > 0 ? `${listId}-${active}` : undefined}
          placeholder={mode === "gallery" ? "查找海报、登记发布链接或归档…" : mode === "insights" ? "想复盘哪部作品或哪个渠道？" : mode === "morning" ? "描述想做的海报，或输入 @ 选集" : "说说你的想法…"}
          onChange={(event) => { onChange(event.target.value); setCursor(event.target.selectionStart); setIndex(0); setDismissed(undefined); }}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
          onFocus={() => { setFocused(true); setPanel(undefined); }} onBlur={() => setFocused(false)}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart)} onKeyDown={keyDown} />
        {menuOpen && (
          <div ref={completionPanel} id={listId} className="ops-prompt-popover ops-completion" role="listbox" aria-label={mention ? "剧集建议" : "指令建议"}>
            {options === 0 && <p>没有匹配的剧集</p>}
            {mention ? mentionOptions.map((item, position) => (
              <button id={`${listId}-${position}`} role="option" aria-selected={position === active} type="button" tabIndex={-1}
                key={`${item.workSlug}:${item.chapterSlug}`} onPointerDown={(event) => event.preventDefault()} onClick={() => pick(position)}>
                <AtSign width={15} height={15} aria-hidden="true" /><span>{item.workTitle}</span><small>第 {item.episode} 集 · {item.characterName}</small>
              </button>
            )) : commandOptions.map((item, position) => (
              <button id={`${listId}-${position}`} role="option" aria-selected={position === active} type="button" tabIndex={-1}
                key={item.token} onPointerDown={(event) => event.preventDefault()} onClick={() => pick(position)}>
                <code>{item.token}</code><span>{item.label}</span>
              </button>
            ))}
          </div>
        )}
        <div className="ops-prompt-toolbar">
          {production && <>
            <button ref={optionsTrigger} type="button" className="ops-icon-button ops-prompt-option-trigger" data-testid="options-trigger"
              aria-label="创作设置" title="创作设置 · 构图、渠道和参考图" aria-haspopup="dialog"
              aria-expanded={panel === "options"} aria-controls={optionsId} aria-describedby={controls ? `${optionsId}-reference` : undefined}
              onClick={(event) => toggleOptions(event.currentTarget)}>
              <Plus width={18} height={18} aria-hidden="true" />
            </button>
            <div ref={optionsPanel} id={optionsId} className="ops-prompt-popover ops-prompt-options" role="dialog" aria-label="创作设置" tabIndex={-1} hidden={panel !== "options"}>
              <div className="ops-prompt-section" role="group" aria-label="构图预设">
                <span className="ops-prompt-field-label">构图</span>
                <div className="ops-style-pills">
                  {visualStyles.map((style) => (
                    <button key={style} type="button" data-testid={`visual-style-${style}`} aria-pressed={style === visualStyle}
                      disabled={busy || disabled} onClick={() => onVisualStyle(style)}>{styleLabels[style]}</button>
                  ))}
                </div>
              </div>
              <label className="ops-prompt-field">
                <span className="ops-prompt-field-label">投递渠道</span>
                <select value={channel} onChange={(event) => onChannel(event.target.value as Channel)}>
                  {Object.entries(channelLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <ReferenceSummaryContext.Provider value={summary}>{controls}</ReferenceSummaryContext.Provider>
            </div>
          </>}
          <button type="button" className="ops-icon-button ops-prompt-shortcut" onClick={() => insertToken("@")} title="选择剧集 (@)" aria-label="选择剧集">
            <AtSign width={15} height={15} aria-hidden="true" />
          </button>
          <button type="button" className="ops-icon-button ops-prompt-shortcut" onClick={() => insertToken("/")} title="输入指令 (/)" aria-label="输入指令">/</button>
          <button ref={modelTrigger} type="button" className="ops-prompt-model-trigger" data-testid="model-trigger" title={modelLabel}
            aria-label={`下轮创作模型 ${modelLabel}`} aria-haspopup="dialog" aria-expanded={panel === "model"} aria-controls={modelId}
            onClick={() => setPanel(panel === "model" ? undefined : "model")}>
            <span>{modelLabel}</span><NavArrowDown width={12} height={12} aria-hidden="true" />
          </button>
          <div ref={modelPanel} id={modelId} className="ops-prompt-popover ops-prompt-models" role="dialog" aria-label="下轮创作模型" tabIndex={-1} hidden={panel !== "model"}>
            {(["gemini", "openai"] as const).map((id) => (
              <button key={id} type="button" aria-pressed={provider === id} data-testid={`provider-${id}`}
                onClick={() => { onProvider(id); setPanel(undefined); modelTrigger.current?.focus({ preventScroll: true }); }}>
                <span>{imageModelLabel(id, imageModels)}</span>
                {provider === id && <Check width={14} height={14} aria-hidden="true" />}
              </button>
            ))}
          </div>
          {busy ? (
            <button type="button" className="ops-send" aria-label="停止生成" title="停止生成" onClick={onStop}><Square width={12} height={12} fill="currentColor" aria-hidden="true" /></button>
          ) : (
            <button type="button" className="ops-send" aria-label="发送指令" data-testid="prompt-send" title="发送指令 (Enter)" disabled={disabled || !value.trim()}
              onClick={send}><ArrowUp width={17} height={17} aria-hidden="true" /></button>
          )}
        </div>
      </div>
    </div>
  );
}
