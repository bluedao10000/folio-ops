"use client";

import { Check, GitPullRequest, Timer } from "iconoir-react";
import { useEffect, useState } from "react";
import type { DiffPreview, LicenseStatus, PackStatus } from "@/src/contracts/ops-types";
import { formatDate, licenseLabels, packLabels } from "../site/ops-data";

const fields: Record<string, string> = {
  status: "图文包状态", externalPostUrl: "外站帖子", licenseStatus: "授权状态", licensorName: "发行方",
  legalTicketNo: "法务单号", authorizedEdition: "授权版本", validUntil: "有效期",
};

function display(field: string, value?: string) {
  if (!value) return "—";
  if (field === "status") return packLabels[value as PackStatus] ?? value;
  if (field === "licenseStatus") return licenseLabels[value as LicenseStatus] ?? value;
  if (field === "validUntil") return formatDate(value);
  return value;
}

export function DiffTable({ preview, working, busy, blocked, error, onConfirm, onDismiss }: {
  preview: DiffPreview; working: boolean; busy: boolean; blocked?: string; error?: string;
  onConfirm(): void; onDismiss(): void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const expires = Date.parse(preview.expiresAt);
  const expired = !Number.isFinite(expires) || expires <= now;
  const finalizing = preview.patch.kind === "pack" && preview.patch.status === "APPROVED";
  const changes = preview.rows.flatMap((row) => {
    const keys = new Set([...Object.keys(row.before), ...Object.keys(row.after)]);
    return [...keys].filter((field) => row.before[field] !== row.after[field]).map((field) => ({ row, field }));
  });
  const warning = error || blocked || (expired ? "预览已过期，请重新生成。" : "");

  return (
    <section className="ops-diff" aria-label="变更预览">
      <div className="ops-diff-head">
        <GitPullRequest width={16} height={16} aria-hidden="true" />
        <div><h3>{finalizing ? "定稿确认" : "变更预览"}</h3><p>{preview.rows.length} 条记录待确认</p></div>
        <span className="ops-diff-expiry" title="上海时间"><Timer width={13} height={13} />{expired ? "已过期" : formatDate(preview.expiresAt)}</span>
      </div>
      {changes.length ? (
        <div className="ops-diff-scroll">
          <table>
            <thead><tr><th>项目</th><th>当前</th><th>变更后</th></tr></thead>
            <tbody>
              {changes.map(({ row, field }) => (
                <tr key={`${row.id}:${field}`}>
                  <th scope="row"><strong>{row.label}</strong><small>{fields[field] ?? field} · {row.version === 0 ? "新建" : `v${row.version}`}</small></th>
                  <td className="ops-diff-old">{display(field, row.version === 0 ? undefined : row.before[field])}</td>
                  <td className="ops-diff-new">{display(field, row.after[field])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="ops-diff-empty">没有需要确认的变更。</p>}
      {warning && <p className="ops-diff-warning" role={error ? "alert" : undefined}>{warning}</p>}
      <div className="ops-diff-actions">
        <button type="button" className="ops-button ops-secondary" disabled={working} onClick={onDismiss}>取消</button>
        <button type="button" className="ops-button ops-primary" data-testid="confirm-preview"
          disabled={working || busy || expired || Boolean(blocked) || !changes.length} onClick={onConfirm}>
          <Check width={15} height={15} aria-hidden="true" />{working ? "正在确认…" : finalizing ? "确认定稿" : "确认变更"}
        </button>
      </div>
    </section>
  );
}
