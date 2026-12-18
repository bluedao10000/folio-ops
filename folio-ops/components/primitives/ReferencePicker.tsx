"use client";

import { MediaImage, Plus } from "iconoir-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { layouts, type Episode, type Layout, type VisualReference } from "@/src/contracts/ops-types";

const kinds = { frame: "本集截图", costume: "同季服装", standard: "角色标准" };
const reference = z.object({ id: z.uuid(), label: z.string(), kind: z.enum(["frame", "costume", "standard"]), chapterSlug: z.string() });
const referenceError = z.object({ error: z.string() });
type Context = Pick<Episode, "characterName" | "characterSlug" | "workSlug" | "chapterSlug" | "episode">;

export const ReferenceSummaryContext = createContext<HTMLSpanElement | null>(null);

export function ReferencePicker({ subject, ids, layout, disabled, required, onSelect, onLayout, onBusy }: {
  subject?: Context; ids: string[]; layout: Layout; disabled: boolean; required: boolean;
  onSelect(ids: string[]): void; onLayout(layout: Layout): void; onBusy(busy: boolean): void;
}) {
  const summaryTarget = useContext(ReferenceSummaryContext);
  const [items, setItems] = useState<VisualReference[]>([]);
  const [kind, setKind] = useState<VisualReference["kind"]>("frame");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [uploading, setUploading] = useState(false);
  const uploadRequest = useRef<AbortController | null>(null);
  const params = subject && new URLSearchParams({
    workSlug: subject.workSlug, chapterSlug: subject.chapterSlug, characterSlug: subject.characterSlug,
  }).toString();

  useEffect(() => {
    if (!params) return;
    const controller = new AbortController();
    fetch("/api/references?" + params, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const rows = reference.array().parse(await response.json());
        controller.signal.throwIfAborted();
        setItems((prev) => [...prev, ...rows.filter((row) => !prev.some((item) => item.id === row.id))]);
        setLoadState("ready");
      }).catch(() => { if (!controller.signal.aborted) setLoadState("error"); });
    return () => controller.abort();
  }, [params]);

  useEffect(() => () => {
    if (uploadRequest.current) {
      uploadRequest.current.abort();
      onBusy(false);
    }
  }, [onBusy]);

  async function upload(file: File) {
    if (!params || !subject || disabled || uploadRequest.current) return;
    if (file.size > 6 * 1024 * 1024) return setError("单张图片不能超过 6 MB");
    const controller = new AbortController();
    uploadRequest.current = controller;
    setUploading(true);
    onBusy(true);
    setError("");
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(new Error("文件读取失败"));
        reader.onabort = () => reject();
        controller.signal.addEventListener("abort", () => reader.abort(), { once: true });
        reader.readAsDataURL(file);
      });
      const response = await fetch("/api/references", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ ...Object.fromEntries(new URLSearchParams(params)), kind, data,
          label: label.trim() || `${subject.characterName} · 第${subject.episode}集` }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const details = referenceError.safeParse(result);
        throw new Error(details.success ? details.data.error : "参考图上传失败");
      }
      const parsed = reference.safeParse(result);
      if (!parsed.success) throw new Error("参考图上传失败");
      controller.signal.throwIfAborted();
      const item = parsed.data;
      setItems((prev) => [item, ...prev.filter((row) => row.id !== item.id)]);
      onSelect([item.id]);
      setLabel("");
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "参考图上传失败");
    } finally {
      uploadRequest.current = null;
      if (!controller.signal.aborted) {
        setUploading(false);
        onBusy(false);
      }
    }
  }

  let status = "";
  if (uploading) status = "正在上传参考图…";
  else if (error) status = "参考图上传失败";
  else if (ids.length) status = `参考图 · 已选 ${ids.length} 张`;
  else if (subject) {
    if (required && items.length) status = "参考图 · 默认使用首图";
    else if (loadState === "error") status = "参考图读取失败";
    else if (required) status = loadState === "loading" ? "正在读取参考图…" : "此构图需要参考图";
  }

  return (
    <div className="ops-references">
      {status && summaryTarget && createPortal(
        <span className="ops-reference-status" data-attention={Boolean(error || (required && subject && !ids.length && !items.length && loadState !== "loading"))} aria-live="polite">
          <MediaImage width={13} height={13} aria-hidden="true" />{status}
        </span>, summaryTarget,
      )}
      <label className="ops-prompt-field">
        <span className="ops-prompt-field-label">封面排版</span>
        <select value={layout} disabled={disabled} onChange={(event) => onLayout(event.target.value as Layout)}>
          {Object.entries(layouts).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <div className="ops-reference-library" role="group" aria-label="参考图" tabIndex={-1}>
        <span className="ops-prompt-field-label">参考图</span>
        {!subject ? <small>用 @ 选集或打开草稿后可添加参考图。</small> : <>
          <small>{subject.characterName} · {status || "可选"}</small>
          {required && !items.length && loadState === "ready" && <small>请上传截图，或切换到自由创作。</small>}
          {!!items.length && <div className="ops-thumbs">{items.map((item, i) => {
            const order = ids.indexOf(item.id);
            return <button type="button" key={item.id} title={`${kinds[item.kind]} · ${item.label}`} aria-label={item.label}
              disabled={disabled || (order < 0 && ids.length >= 4)} aria-pressed={order >= 0 || (required && !ids.length && i === 0)}
              onClick={() => onSelect(order >= 0 ? ids.filter((id) => id !== item.id) : [...ids, item.id])}>
              <img loading="lazy" src={"/api/media/" + item.id} alt={item.label} />{order >= 0 && <b>{order + 1}</b>}
            </button>;
          })}</div>}
          <div className="ops-reference-upload">
            <select aria-label="参考图分类" value={kind} disabled={disabled} onChange={(event) => setKind(event.target.value as VisualReference["kind"])}>
              {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
            <input aria-label="参考图备注" placeholder="服装、神态（可选）" maxLength={64} value={label} disabled={disabled} onChange={(event) => setLabel(event.target.value)} />
            <label className="ops-reference-file" data-disabled={disabled}>
              <Plus width={14} height={14} aria-hidden="true" />{uploading ? "上传中…" : "上传截图"}
              <input type="file" aria-label="上传截图" disabled={disabled} accept="image/png,image/jpeg,image/webp"
                onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = ""; }} />
            </label>
          </div>
          {error && <small role="alert">{error}</small>}
        </>}
      </div>
    </div>
  );
}
