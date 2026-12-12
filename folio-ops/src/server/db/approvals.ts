import type { ApprovalRequest, DiffPreview, DiffRow, License, Pack, PackFilters, Patch } from "../../contracts/ops-types";
import { listPacks } from "./packs";
import { inTransaction, pool, requireDatabase, type Database } from "./postgres";
import { approvalRequest, OpsError, parseOps, previewRequest } from "./validation";

type PackPatch = Extract<Patch, { kind: "pack" }>;
type LicensePatch = Extract<Patch, { kind: "license" }>;

type StoredPlan = {
  patch: Patch;
  rows: DiffRow[];
  packIds: string[];
  licenseVersions: Record<string, number>;
};

type ApprovalRow = {
  session_id: string;
  preview: StoredPlan;
  confirmed_at: Date | null;
  is_expired: boolean;
};

function requireTransition(pack: Pack, desired: PackPatch["status"]): void {
  const canApprove = desired === "APPROVED" && pack.status === "DRAFT";
  const canPublish = desired === "PUBLISHED" && pack.status === "APPROVED";
  const canArchive = desired === "ARCHIVED" && pack.status !== "ARCHIVED";
  if (!canApprove && !canPublish && !canArchive) {
    throw new OpsError(409, "图文包当前状态不支持此操作");
  }
}

function requireFinalReceipts(pack: Pack, publishing: boolean): void {
  const images = pack.assets.filter((asset) => asset.slot === "slide_1_meme" || asset.slot === "slide_2_chat");
  if (images.length !== 2 || images.some((asset) => asset.copyright?.status !== "PASS")) {
    throw new OpsError(409, "两张图片均通过检测后才能确认");
  }
  if (!publishing) return;
  if (process.env.OPS_DEMO !== "1" && images.some((asset) => asset.copyright?.mock)) {
    throw new OpsError(409, "正式发布需要真实检测回执");
  }
  const license = pack.license;
  const licensed = license.licenseStatus === "LICENSED_ORGANIC" || license.licenseStatus === "LICENSED_COMMERCIAL";
  if (!licensed || (license.validUntil && new Date(license.validUntil).getTime() <= Date.now())) {
    throw new OpsError(409, "发布需要有效的作品授权");
  }
}

function packDiff(pack: Pack, patch: PackPatch): DiffRow | null {
  const before = { status: pack.status, externalPostUrl: pack.link.externalPostUrl ?? "" };
  const after = { status: patch.status, externalPostUrl: patch.externalPostUrl ?? before.externalPostUrl };
  if (before.status === after.status && before.externalPostUrl === after.externalPostUrl) return null;
  requireTransition(pack, patch.status);
  return { id: pack.id, label: pack.title, version: pack.version, before, after };
}

function licenseDiff(license: License, patch: LicensePatch): DiffRow | null {
  const before = {
    licenseStatus: license.licenseStatus,
    licensorName: license.licensorName ?? "",
    legalTicketNo: license.legalTicketNo ?? "",
    authorizedEdition: license.authorizedEdition ?? "",
    validUntil: license.validUntil ?? "",
  };
  const after = {
    licenseStatus: patch.licenseStatus,
    licensorName: patch.licensorName ?? before.licensorName,
    legalTicketNo: patch.legalTicketNo ?? before.legalTicketNo,
    authorizedEdition: patch.authorizedEdition ?? before.authorizedEdition,
    validUntil: patch.validUntil ?? before.validUntil,
  };
  if (Object.entries(before).every(([key, value]) => after[key as keyof typeof after] === value)) return null;
  return { id: license.workSlug, label: license.workTitle, version: license.version, before, after };
}

export async function preview(sessionId: string, filters: PackFilters, patch: Patch): Promise<DiffPreview> {
  requireDatabase();
  const request = parseOps(previewRequest, { sessionId, filters, patch });
  const packs = await listPacks(request.filters);
  const missing = request.filters.packIds?.some((id) => !packs.some((pack) => pack.id === id));
  if (missing) throw new OpsError(404, "指定图文包不存在或未匹配筛选条件");
  if (packs.length > 500) throw new OpsError(400, "请缩小筛选范围至 500 条以内");

  const rows: DiffRow[] = [];
  const seenWorks = new Set<string>();
  const licenseVersions: Record<string, number> = {};
  for (const pack of packs) {
    if (request.patch.kind === "license" && seenWorks.has(pack.workSlug)) continue;
    seenWorks.add(pack.workSlug);
    const row = request.patch.kind === "pack" ? packDiff(pack, request.patch) : licenseDiff(pack.license, request.patch);
    if (!row) continue;
    rows.push(row);
    if (request.patch.kind === "pack" && request.patch.status === "PUBLISHED") {
      licenseVersions[pack.workSlug] = pack.license.version;
    }
  }
  if (!rows.length) throw new OpsError(409, "没有匹配的变更");

  const rowIds = new Set(rows.map((row) => row.id));
  const plan: StoredPlan = {
    patch: request.patch,
    rows,
    packIds: packs.filter((pack) => rowIds.has(request.patch.kind === "pack" ? pack.id : pack.workSlug))
      .map((pack) => pack.id),
    licenseVersions,
  };
  const result = await pool.query<{ id: string; expires_at: Date }>(`
    INSERT INTO growth.approvals (session_id, preview, expires_at)
    VALUES ($1, $2::jsonb, clock_timestamp() + interval '15 minutes')
    RETURNING id, expires_at
  `, [request.sessionId, JSON.stringify(plan)]);
  return {
    kind: "diff_preview",
    id: result.rows[0].id,
    sessionId: request.sessionId,
    patch: request.patch,
    rows,
    expiresAt: result.rows[0].expires_at.toISOString(),
  };
}

function stale(): OpsError {
  return new OpsError(409, "记录已变更，请重新预览");
}

async function applyLicensePlan(database: Database, plan: StoredPlan, patch: LicensePatch): Promise<void> {
  const ids = plan.rows.map((row) => row.id);
  const current = await database.query<{ work_slug: string; version: number }>(`
    SELECT work_slug, version FROM growth.work_licenses
    WHERE work_slug = ANY($1::text[]) ORDER BY work_slug FOR UPDATE
  `, [ids]);
  const versions = new Map(current.rows.map((row) => [row.work_slug, row.version]));
  if (plan.rows.some((row) => versions.get(row.id) !== row.version)) throw stale();

  await database.query(`
    UPDATE growth.work_licenses SET license_status = $1, licensor_name = COALESCE($2, licensor_name),
      legal_ticket_no = COALESCE($3, legal_ticket_no), authorized_edition = COALESCE($4, authorized_edition),
      valid_until = COALESCE($5::timestamptz, valid_until), updated_by = 'editor'
    WHERE work_slug = ANY($6::text[])
  `, [patch.licenseStatus, patch.licensorName, patch.legalTicketNo, patch.authorizedEdition, patch.validUntil, ids]);
}

async function applyPackPlan(database: Database, plan: StoredPlan, patch: PackPatch): Promise<void> {
  await database.query("SELECT id FROM growth.packs WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [plan.packIds]);
  const publishing = patch.status === "PUBLISHED";
  if (publishing) {
    await database.query(`
      SELECT work_slug FROM growth.work_licenses
      WHERE work_slug = ANY($1::text[]) ORDER BY work_slug FOR SHARE
    `, [Object.keys(plan.licenseVersions)]);
  }
  if (patch.status !== "ARCHIVED") {
    await database.query(`
      SELECT id FROM growth.assets WHERE pack_id = ANY($1::uuid[]) AND slot <> 'social_copy'
      ORDER BY id FOR UPDATE
    `, [plan.packIds]);
  }
  const packs = await listPacks({ packIds: plan.packIds }, database);
  const byId = new Map(packs.map((pack) => [pack.id, pack]));
  for (const row of plan.rows) {
    const pack = byId.get(row.id);
    if (!pack || pack.version !== row.version) throw stale();
    if (publishing && pack.license.version !== plan.licenseVersions[pack.workSlug]) throw stale();
    requireTransition(pack, patch.status);
    if (patch.status !== "ARCHIVED") requireFinalReceipts(pack, publishing);
  }
  await database.query(`
    UPDATE growth.packs SET status = $1,
      version = version + 1,
      updated_at = clock_timestamp(),
      published_at = CASE WHEN $1 = 'PUBLISHED' THEN clock_timestamp() ELSE published_at END
    WHERE id = ANY($2::uuid[])
  `, [patch.status, plan.packIds]);
  if (patch.externalPostUrl) {
    await database.query(`
      UPDATE growth.pack_links SET external_post_url = $1, updated_at = clock_timestamp()
      WHERE pack_id = ANY($2::uuid[])
    `, [patch.externalPostUrl, plan.packIds]);
  }
}

export async function confirm(request: ApprovalRequest): Promise<Pack[]> {
  const { previewId, sessionId } = parseOps(approvalRequest, request);
  return inTransaction(async (client) => {
    const result = await client.query<ApprovalRow>(`
      SELECT session_id, preview, confirmed_at, expires_at <= clock_timestamp() AS is_expired
      FROM growth.approvals WHERE id = $1 FOR UPDATE
    `, [previewId]);
    const approval = result.rows[0];
    if (!approval) throw new OpsError(404, "变更预览不存在");
    if (approval.session_id !== sessionId) throw new OpsError(403, "变更预览属于其他会话");
    if (approval.confirmed_at) throw new OpsError(409, "变更已确认");
    if (approval.is_expired) throw new OpsError(409, "变更预览已过期");

    const plan = approval.preview;
    if (plan.patch.kind === "license") await applyLicensePlan(client, plan, plan.patch);
    else await applyPackPlan(client, plan, plan.patch);
    const confirmed = await client.query(`
      UPDATE growth.approvals SET confirmed_at = clock_timestamp()
      WHERE id = $1 AND expires_at > clock_timestamp()
    `, [previewId]);
    if (confirmed.rowCount !== 1) throw new OpsError(409, "变更预览已过期");
    return listPacks({ packIds: plan.packIds }, client);
  });
}
