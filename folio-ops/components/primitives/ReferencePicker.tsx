"use client";

import { useEffect, useState } from "react";
import { layouts, type Episode, type Layout, type VisualReference } from "@/src/contracts/ops-types";

const kinds = { frame: "本集截图", costume: "同季服装", standard: "角色标准" };
type Context = Pick<Episode, "characterName"|"characterSlug"|"workSlug"|"chapterSlug"|"episode">;

export function ReferencePicker({ subject, ids, layout, disabled, required, onSelect, onLayout, onBusy }: {
  subject?: Context; ids: string[]; layout: Layout; disabled: boolean; required: boolean;
  onSelect(ids: string[]): void; onLayout(layout: Layout): void; onBusy(busy: boolean): void;
}) {
  const [items, setItems] = useState<VisualReference[]>([]);
  const [kind, setKind] = useState<VisualReference["kind"]>("frame");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const params = subject && new URLSearchParams({workSlug:subject.workSlug, chapterSlug:subject.chapterSlug,
    characterSlug:subject.characterSlug}).toString();
  useEffect(() => {
    if (!params) return;
    const controller = new AbortController();
    fetch("/api/references?" + params,{signal:controller.signal,cache:"no-store"})
      .then(async response => {
        if (!response.ok) throw new Error();
        const rows: VisualReference[] = await response.json();
        setItems(prev => [...prev, ...rows.filter(row => !prev.some(item => item.id === row.id))]);
      }).catch(() => { if (!controller.signal.aborted) setError("读取参考图失败"); });
    return () => controller.abort();
  }, [params]);

  async function upload(file: File) {
    if (!params || !subject) return;
    if (file.size > 6 * 1024 * 1024) return setError("单张图片不能超过 6 MB");
    setUploading(true); onBusy(true); setError("");
    try {
      const data = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(new Error("文件读取失败"));
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/references",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...Object.fromEntries(new URLSearchParams(params)), kind, data,
          label:label.trim() || subject.characterName + " · 第" + subject.episode + "集"})});
      const item = await res.json();
      if (!res.ok) throw new Error(item.error || "参考图上传失败");
      setItems(prev => [item,...prev]);
      onSelect([item.id]);
      setLabel("");
    } catch (e) { setError(e instanceof Error ? e.message : "参考图上传失败"); }
    finally { setUploading(false); onBusy(false); }
  }

  return <div className="ops-references">
    <select aria-label="封面排版" value={layout} disabled={disabled}
      onChange={e => onLayout(e.target.value as Layout)}>
      {Object.entries(layouts).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
    </select>
    {!subject ? <small>用 @ 选集或打开草稿后可上传参考图</small> : <>
      <small>{subject.characterName} · {ids.length ? "已选 " + ids.length : required ? items.length ? "自动用首图" : "请上传参考图" : "参考可选"}</small>
      <select aria-label="参考图分类" value={kind} disabled={disabled} onChange={e=>setKind(e.target.value as VisualReference["kind"])}>
        {Object.entries(kinds).map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </select>
      <input aria-label="参考图备注" placeholder="服装、神态（可选）" maxLength={64} value={label} disabled={disabled} onChange={e=>setLabel(e.target.value)}/>
      <label>{uploading ? "上传中…" : "＋ 上传截图"}<input type="file" aria-label="上传截图" disabled={disabled}
        accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0]; if(file) void upload(file); e.target.value="";}}/></label>
      {!!items.length && <div className="ops-thumbs">{items.map((item,i)=>{
        const order=ids.indexOf(item.id);
        return <button type="button" key={item.id} title={kinds[item.kind]+" · "+item.label} aria-label={item.label}
          disabled={disabled || (order<0 && ids.length>=4)} aria-pressed={order>=0 || (required && !ids.length && i===0)}
          onClick={()=>onSelect(order>=0 ? ids.filter(id=>id!==item.id) : [...ids,item.id])}>
          <img loading="lazy" src={"/api/media/"+item.id} alt={item.label}/>{order>=0 && <b>{order+1}</b>}
        </button>;
      })}</div>}
      {error && <small role="alert">{error}</small>}
    </>}
  </div>;
}
