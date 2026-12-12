import { ArrowUpRight, BookStack, MediaImage, ShieldCheck } from "iconoir-react";
import type { DiffPreview, License, Pack } from "@/src/contracts/ops-types";
import { channelLabels, formatNumber, formatRate, imageAssets, mediaPath, packLabels, packName, providerLabels } from "../site/ops-data";
import { LicenseBadge, Receipt } from "../site/StudioPane";

export function RecordsTable({ packs, licenses, searched, pending, preview, onOpen, onReset }: {
  packs: Pack[]; licenses: License[]; searched: boolean; pending: boolean; preview?: DiffPreview;
  onOpen(pack: Pack): void; onReset(): void;
}) {
  const changes = new Set(preview?.rows.map(({ id }) => id));

  return (
    <div className="ops-records" data-testid="records-table">
      <div className="ops-records-toolbar">
        <div className="ops-records-counts">
          {searched && <span>查询结果</span>}
          <span>图文包 <strong>{packs.length}</strong></span>
          {licenses.length > 0 && <span>作品授权 <strong>{licenses.length}</strong></span>}
        </div>
        {packs.length > 0 && !searched && !licenses.length && <small className="ops-scroll-hint">横向滑动查看授权与转化</small>}
        {searched && <button type="button" className="ops-text-button" onClick={onReset}>查看全部</button>}
      </div>
      {packs.length || licenses.length ? (
        <div className="ops-records-scroll" tabIndex={0} aria-label="滚动查看图文包与授权记录">
          {licenses.length > 0 && (
            <ul className="ops-license-list" aria-label="单独登记的作品授权">
              {licenses.map((license) => {
                const highlighted = preview?.patch.kind === "license" && changes.has(license.workSlug);
                return <li key={license.workSlug} className="ops-license-row" data-changed={highlighted} data-testid={`license-row-${license.workSlug}`}>
                  <ShieldCheck width={16} height={16} aria-hidden="true" />
                  <div className="ops-license-details">
                    <strong>{license.workTitle}</strong>
                    {license.legalTicketNo && <small className="ops-cell-note">法务单号 {license.legalTicketNo}</small>}
                  </div>
                  {highlighted && <small className="ops-license-review">待确认</small>}
                  <LicenseBadge license={license} />
                </li>;
              })}
            </ul>
          )}
          {packs.length > 0 && <table>
            <thead><tr><th>图文包</th><th>剧集 / 角色</th><th>创作模型</th><th>图片版权检测</th><th>发行方授权</th><th>首轮开聊率</th><th>运营状态</th></tr></thead>
            <tbody>
              {packs.map((pack) => {
                const [meme, dialogue] = imageAssets(pack);
                const image = mediaPath(meme?.mediaUrl);
                const highlighted = changes.has(preview?.patch.kind === "license" ? pack.workSlug : pack.id);
                const authorized = [pack.license.authorizedEdition, pack.license.legalTicketNo].filter(Boolean).join(" · ");
                return (
                  <tr key={pack.id} className={highlighted ? "ops-record-changed" : undefined}>
                    <th scope="row">
                      <button type="button" className="ops-record-title" onClick={() => onOpen(pack)} title={pack.title}>
                        <span className="ops-record-image">
                          {image ? <img src={image} alt="" loading="lazy" /> : <MediaImage width={16} height={16} />}
                        </span>
                        <span>{pack.title}{highlighted && <small>待确认</small>}</span><ArrowUpRight width={13} height={13} aria-hidden="true" />
                      </button>
                    </th>
                    <td>{packName(pack)}<small className="ops-cell-note">@{pack.characterName}</small></td>
                    <td><span className="ops-record-provider">{providerLabels[pack.selectedProvider]}</span><small className="ops-cell-note">{pack.selectedModel}</small></td>
                    <td><div className="ops-receipt-cell"><span>图 1</span><Receipt asset={meme} /><span>图 2</span><Receipt asset={dialogue} /></div></td>
                    <td><LicenseBadge license={pack.license} />{authorized && <small className="ops-cell-note">{authorized}</small>}</td>
                    <td>{pack.link.syncedAt ? <><strong>{formatRate(pack.link.guestTurn1Users, pack.link.clicks)}</strong>
                      <small className="ops-cell-note">{formatNumber(pack.link.guestTurn1Users)} / {formatNumber(pack.link.clicks)}</small></> : <span className="ops-muted">—</span>}</td>
                    <td><span className="ops-tag" data-tone={pack.status === "PUBLISHED" || pack.status === "APPROVED" ? "green" : "neutral"}>{packLabels[pack.status]}</span>
                      <small className="ops-cell-note">{channelLabels[pack.link.channel]}</small></td>
                  </tr>
                );
              })}
            </tbody>
          </table>}
        </div>
      ) : (
        <div className="ops-empty" role="status"><BookStack width={25} height={25} />
          <h2>{pending ? "正在读取资产台账…" : searched ? "没有匹配的图文包或作品授权" : "暂无图文包或作品授权"}</h2>
          {!pending && <p>{searched ? "可在 Pi 资产助手里调整查询条件。" : "制作图文包或登记作品授权后，台账将显示对应记录。"}</p>}
        </div>
      )}
    </div>
  );
}
