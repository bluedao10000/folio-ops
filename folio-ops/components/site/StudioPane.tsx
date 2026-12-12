"use client";

import { Download, EditPencil, Link as LinkIcon, MediaImage, OpenNewWindow, RefreshDouble, ShieldCheck, Sparks } from "iconoir-react";
import { useEffect, useRef, useState } from "react";
import { providers, type Asset, type Brief, type License, type Pack, type Provider } from "@/src/contracts/ops-types";
import { channelLabels, formatDate, imageAssets, imageModelLabel, licenseLabels, mediaPath, packLabels, packName, safeLink } from "./ops-data";
import { exportPack } from "./export-pack";

export function Receipt({ asset }: { asset?: Asset }) {
  const receipt = asset?.copyright;
  const status = receipt?.status ?? "PENDING";
  const tone = { PASS: "green", REVIEW: "orange", BLOCK: "red", PENDING: "neutral" }[status];
  return (
    <span className="ops-tag" data-tone={tone} title={status === "REVIEW" ? "需要人工复核" : status === "BLOCK" ? "未通过检测" : undefined}>
      {status === "PENDING" ? "待检测" : status}{receipt?.score !== undefined ? ` · ${receipt.score}%` : ""}{receipt?.mock ? " · 模拟" : ""}
    </span>
  );
}

export function LicenseBadge({ license }: { license: License }) {
  const status = license.licenseStatus;
  const tone = status.startsWith("LICENSED_") ? "green" : status === "CONTRACTING" ? "orange" : status === "NEGOTIATING" ? "purple" : "neutral";
  const expired = license.validUntil && Date.parse(license.validUntil) <= Date.now();
  return <span className="ops-tag" data-tone={expired ? "red" : tone}>{licenseLabels[status]}{expired ? " · 已过期" : ""}</span>;
}

function Slide({ asset, position }: { asset?: Asset; position: 1 | 2 }) {
  const url = mediaPath(asset?.mediaUrl);
  const [failed, setFailed] = useState<string>();
  const label = position === 1 ? "引流梗图" : "站内试聊";
  return (
    <figure className="ops-slide">
      <figcaption><span>图 {position} <b>·</b> {label}</span>{url && <small>3:4</small>}</figcaption>
      {url && failed !== url ? (
        <a className="ops-slide-frame" href={url} target="_blank" rel="noreferrer" title={`查看${label}原图`}>
          {/* Media is served by the same-origin private media route. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} data-testid={`slide-${position}`} onError={() => setFailed(url)} />
        </a>
      ) : <div className="ops-slide-frame ops-slide-placeholder"><MediaImage width={26} height={26} /><span>{failed === url && url ? "图片加载失败" : "等待生成"}</span></div>}
    </figure>
  );
}

export function StudioPane({ pack, running, working, imageModels, snapshot = false, onEdit, onPreview, onRegenerate, hasPreview }: {
  pack?: Pack; running: boolean; working?: boolean; snapshot?: boolean;
  imageModels?: Brief["imageModels"]; hasPreview?: boolean;
  onEdit?(selection?: string): void; onPreview?(): void; onRegenerate?(provider: Provider): void;
}) {
  const copy = pack?.assets.find(({ slot }) => slot === "social_copy");
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLParagraphElement>(null);
  const [selected, setSelected] = useState<{ packId: string; text: string }>();
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  const link = safeLink(pack?.link.targetUrl);

  useEffect(() => {
    const trackSelection = () => {
      const selection = window.getSelection();
      const text = selection?.toString();
      if (snapshot || !pack?.id || !selection?.anchorNode || !selection.focusNode || !text?.trim()) {
        setSelected(undefined);
        return;
      }
      const within = (element: HTMLElement | null) => element?.contains(selection.anchorNode) && element.contains(selection.focusNode);
      const inTitle = within(title.current) && text === copy?.copyTitle;
      const inBody = within(body.current) && copy?.copyBody?.includes(text);
      setSelected(inTitle || inBody ? { packId: pack.id, text } : undefined);
    };
    document.addEventListener("selectionchange", trackSelection);
    return () => document.removeEventListener("selectionchange", trackSelection);
  }, [copy?.copyBody, copy?.copyTitle, pack?.id, snapshot]);

  useEffect(() => () => exportRequest.current?.abort(), []);

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNotice("试聊链接已复制");
    } catch {
      setNotice("剪贴板不可用，可打开链接后复制地址");
    }
  }

  async function download() {
    if (!pack || exportRequest.current) return;
    const request = new AbortController();
    exportRequest.current = request;
    setExporting(true);
    setNotice("");
    try {
      await exportPack(pack, request.signal);
      if (!request.signal.aborted) setNotice("图文包已下载");
    } catch (error) {
      if (!request.signal.aborted) setNotice(error instanceof Error ? error.message : "导出失败，请重试");
    } finally {
      exportRequest.current = null;
      if (!request.signal.aborted) setExporting(false);
    }
  }

  if (!pack) return (
    <div className="ops-canvas ops-canvas-empty" data-testid="pack-canvas">
      <div className="ops-slides"><Slide position={1} /><Slide position={2} /></div>
      <p className="ops-canvas-hint">{running ? "Pi 正在制作素材，完成后将在这里预览。" : "生成图文包后，可在这里预览双图、文案与试聊链接。"}</p>
    </div>
  );

  const [meme, dialogue] = imageAssets(pack);
  const selection = selected?.packId === pack.id ? selected.text : undefined;
  const readyToExport = mediaPath(meme?.mediaUrl) && mediaPath(dialogue?.mediaUrl);
  const license = pack.license;

  return (
    <div className="ops-canvas" data-testid="pack-canvas">
      <div className="ops-pack-heading">
        <div><h2>{pack.title}</h2><p>{packName(pack)} · {channelLabels[pack.link.channel]}</p></div>
        <span className="ops-tag" data-tone={pack.status === "PUBLISHED" || pack.status === "APPROVED" ? "green" : "neutral"}>{packLabels[pack.status]}</span>
      </div>
      <div className="ops-slides"><Slide asset={meme} position={1} /><Slide asset={dialogue} position={2} /></div>
      {copy && (
        <section className="ops-copy">
          <div className="ops-section-label">发布文案</div>
          <h3 ref={title}>{copy.copyTitle}</h3>
          <p className="ops-copy-text" ref={body}>{copy.copyBody}</p>
          {selection && (
            <button className="ops-selection-action" type="button" onPointerDown={(event) => event.preventDefault()}
              onClick={() => onEdit?.(selection)} disabled={running || working}>
              <Sparks width={14} height={14} /> 润色所选文案
            </button>
          )}
          {link && (
            <div className="ops-link-row">
              <LinkIcon width={15} height={15} aria-hidden="true" />
              <a href={link} title={link} target="_blank" rel="noreferrer">打开角色试聊 <OpenNewWindow width={12} height={12} /></a>
              <button type="button" className="ops-button ops-secondary ops-small-button" data-testid="copy-link" onClick={copyLink}>复制链接</button>
            </div>
          )}
        </section>
      )}
      {!snapshot && (
        <section className="ops-governance">
          <div className="ops-governance-section">
            <h3><ShieldCheck width={15} height={15} /> 图片版权检测</h3>
            <div className="ops-governance-row"><span>图 1 · 引流梗图</span><Receipt asset={meme} /></div>
            <div className="ops-governance-row"><span>图 2 · 站内试聊</span><Receipt asset={dialogue} /></div>
          </div>
          <div className="ops-governance-section">
            <div className="ops-governance-row"><h3>发行方授权</h3><LicenseBadge license={license} /></div>
            {[license.licensorName, license.authorizedEdition, license.legalTicketNo, license.validUntil && `截至 ${formatDate(license.validUntil)}`].some(Boolean) && (
              <p>{[license.licensorName, license.authorizedEdition, license.legalTicketNo, license.validUntil && `截至 ${formatDate(license.validUntil)}`].filter(Boolean).join(" · ")}</p>
            )}
          </div>
        </section>
      )}
      <div className="ops-canvas-actions">
        {!snapshot && <button type="button" className="ops-button ops-secondary" disabled={running || working} onClick={() => onEdit?.()}><EditPencil width={15} height={15} />改图</button>}
        <button type="button" className="ops-button ops-secondary" data-testid="export-pack" disabled={!readyToExport || exporting} onClick={download}>
          <Download width={15} height={15} />{exporting ? "正在导出…" : "导出图文包"}
        </button>
        {!snapshot && pack.status === "DRAFT" && !hasPreview && <button type="button" className="ops-button ops-primary" disabled={running || working} onClick={onPreview}>预览定稿</button>}
        {!snapshot && onRegenerate && (
          <div className="ops-regenerate" role="group" aria-label="同题重出一版">
            <span><RefreshDouble width={14} height={14} aria-hidden="true" />同题重出一版</span>
            <div className="ops-regenerate-options">
              {providers.map((provider) => {
                const label = imageModelLabel(provider, imageModels);
                return <button key={provider} type="button" className="ops-button ops-secondary ops-small-button" data-testid={`regenerate-${provider}`}
                  aria-label={`用 ${label} 同题重出一版`} title={label}
                  disabled={running || working} onClick={() => onRegenerate(provider)}>
                  <i className={`ops-model-dot ${provider}`} aria-hidden="true" /><span className="ops-model-label">{label}</span>
                </button>;
              })}
            </div>
          </div>
        )}
      </div>
      {notice && <p className="ops-canvas-notice" role="status">{notice}</p>}
    </div>
  );
}
