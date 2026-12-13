"use client";

import { ArrowUp, AtSign, Eye, MediaImage, NavArrowDown, SplitArea, Square, ViewColumns2, Xmark } from "iconoir-react";
import { type ReactNode, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { styleLabels, visualStyles, type Brief, type Channel, type Episode, type Mode, type Provider, type VisualStyle } from "@/src/contracts/ops-types";
import { channelLabels, commands, imageModelLabel } from "../site/ops-data";

const styleIcons = { original: MediaImage, scene: Eye, free: ViewColumns2, diagonal_split: SplitArea, micro_expression: Eye, contrast_comic: ViewColumns2, clue_board: MediaImage };

export function PromptBar({
  controls, mode, value, episodes, episode, channel, provider, imageModels, visualStyle, busy, disabled, focusKey, onChange, onEpisode,
  onChannel, onProvider, onVisualStyle, onSend, onStop, onDetach,
}: {
  controls?: ReactNode; mode: Mode; value: string; episodes: Episode[]; episode?: Episode; channel: Channel; provider: Provider;
  imageModels?: Brief["imageModels"]; visualStyle: VisualStyle; busy: boolean; disabled: boolean; focusKey: number;
  onChange(value: string): void; onEpisode(episode: Episode): void; onChannel(channel: Channel): void;
  onProvider(provider: Provider): void; onVisualStyle(style: VisualStyle): void; onSend(value: string): void; onStop(): void; onDetach(): void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const lastFocus = useRef(0);
  const listId = useId();
  const [cursor, setCursor] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const fullCursor = cursor ?? value.length;
  const left = value.slice(0, fullCursor);
  const mention = /(?:^|\s)@([^@\n/]*)$/.exec(left);
  const command = /^\/[a-z]*$/i.test(left) ? left.toLowerCase() : null;
  const query = mention?.[1]?.trim().toLowerCase() ?? "";
  const mentionOptions = mention ? episodes.filter((item) => {
    const terms = `${item.workTitle} ${item.workSlug} 第${item.episode}集 ${item.characterName}`.toLowerCase();
    return terms.includes(query);
  }).slice(0, 6) : [];
  const commandOptions = command ? commands.filter(({ token }) => token.startsWith(command)) : [];
  const options = mention ? mentionOptions.length : commandOptions.length;
  const menuOpen = focused && (mention || command) && dismissed !== left;
  const active = Math.min(index, Math.max(0, options - 1));
  const production = mode === "studio" || mode === "morning";

  function focus(end?: number) {
    requestAnimationFrame(() => {
      input.current?.focus();
      if (end !== undefined) input.current?.setSelectionRange(end, end);
    });
  }

  useEffect(() => {
    if (lastFocus.current === focusKey) return;
    lastFocus.current = focusKey;
    if (focusKey > 0) {
      const area = input.current;
      area?.focus();
      if (area) area.setSelectionRange(area.value.length, area.value.length);
    }
  }, [focusKey]);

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

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (menuOpen && event.key === "Escape") {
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
    else if (!busy && !disabled && value.trim()) onSend(value);
  }

  function insertToken(token: "@" | "/") {
    const right = value.slice(fullCursor);
    const prefix = token === "/" ? "" : left && !/\s$/.test(left) ? `${left} ` : left;
    const next = token === "/" ? `/${value.replace(/^\/+/, "")}` : `${prefix}@${right}`;
    onChange(next);
    setCursor(prefix.length + 1);
    setDismissed(undefined);
    setIndex(0);
    focus(prefix.length + 1);
  }

  return (
    <div className="ops-prompt-wrap" data-testid="chat-composer">
      {menuOpen && (options > 0 || mention) && (
        <div id={listId} className="ops-completion" role="listbox" aria-label={mention ? "剧集建议" : "指令建议"}>
          {options === 0 && <p>没有匹配的剧集</p>}
          {mention ? mentionOptions.map((item, position) => (
            <button id={`${listId}-${position}`} role="option" aria-selected={position === active} type="button"
              key={`${item.workSlug}:${item.chapterSlug}`} onPointerDown={(event) => event.preventDefault()} onClick={() => pick(position)}>
              <AtSign width={15} height={15} /> <span>{item.workTitle}</span><small>第 {item.episode} 集 · {item.characterName}</small>
            </button>
          )) : commandOptions.map((item, position) => (
            <button id={`${listId}-${position}`} role="option" aria-selected={position === active} type="button"
              key={item.token} onPointerDown={(event) => event.preventDefault()} onClick={() => pick(position)}>
              <code>{item.token}</code><span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
      <div className="ops-prompt">
        {production && (
          <div className="ops-style-pills" role="group" aria-label="构图预设">
            {visualStyles.map((style) => {
              const Icon = styleIcons[style];
              return <button key={style} type="button" data-testid={`visual-style-${style}`} aria-pressed={style === visualStyle}
                disabled={busy || disabled} onClick={() => onVisualStyle(style)}><Icon width={13} height={13} />{styleLabels[style]}</button>;
            })}
          </div>
        )}
        {production && controls}
        {production && episode && (
          <div className="ops-prompt-context">
            <AtSign width={13} height={13} aria-hidden="true" /> <span>{episode.workTitle} · 第 {episode.episode} 集</span>
            <button type="button" aria-label="移除剧集上下文" title="移除剧集上下文" onClick={onDetach}><Xmark width={13} height={13} /></button>
          </div>
        )}
        <textarea ref={input} aria-label="给 Pi 发送指令" data-testid="prompt-input" value={value} rows={2} maxLength={4_000}
          aria-controls={menuOpen && (options > 0 || mention) ? listId : undefined}
          aria-activedescendant={menuOpen && options > 0 ? `${listId}-${active}` : undefined}
          placeholder={mode === "gallery" ? "查找海报、登记发布链接或归档…" : mode === "insights" ? "想复盘哪部作品或哪个渠道？" : "输入 @ 选剧集，描述你想讨论的剧情…"}
          onChange={(event) => { onChange(event.target.value); setCursor(event.target.selectionStart); setIndex(0); setDismissed(undefined); }}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onSelect={(event) => setCursor(event.currentTarget.selectionStart)} onKeyDown={keyDown} />
        <div className="ops-prompt-toolbar">
          <div className="ops-prompt-tools">
            <div className="ops-models" role="group" aria-label="下轮创作模型">
              {(["gemini", "openai"] as const).map((id) => {
                const label = imageModelLabel(id, imageModels);
                return <button key={id} type="button" aria-pressed={provider === id} data-testid={`provider-${id}`} onClick={() => onProvider(id)} title={label}>
                  <span className={`ops-model-dot ${id}`} aria-hidden="true" /><span className="ops-model-label">{label}</span>
                </button>;
              })}
            </div>
            <div className="ops-prompt-controls">
              {production && (
                <label className="ops-channel">
                  <select aria-label="投递渠道" value={channel} onChange={(event) => onChannel(event.target.value as Channel)}>
                    {Object.entries(channelLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                  <NavArrowDown width={12} height={12} aria-hidden="true" />
                </label>
              )}
              <button type="button" className="ops-icon-button ops-shortcut" onClick={() => insertToken("@")} title="选择剧集" aria-label="选择剧集"><AtSign width={15} height={15} /></button>
              <button type="button" className="ops-icon-button ops-shortcut" onClick={() => insertToken("/")} title="输入指令" aria-label="输入指令">/</button>
            </div>
          </div>
          {busy ? (
            <button type="button" className="ops-send" aria-label="停止生成" title="停止生成" onClick={onStop}><Square width={16} height={16} /></button>
          ) : (
            <button type="button" className="ops-send" aria-label="发送指令" data-testid="prompt-send" title="发送指令 (Enter)" disabled={disabled || !value.trim()}
              onClick={() => onSend(value)}><ArrowUp width={17} height={17} /></button>
          )}
        </div>
      </div>
    </div>
  );
}
