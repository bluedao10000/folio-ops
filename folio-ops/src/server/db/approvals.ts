import type { ApprovalRequest, DiffPreview, DiffRow, License, Pack, PackFilters, Patch } from "../../contracts/ops-types";
import { episodesForBrief } from "../catalog";
import { listLicenses, listLicenseTargets, listPacks } from "./packs";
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
    licenseStatus: license.version === 0 ? "" : license.licenseStatus,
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

function validatePackSelection(filters: PackFilters, packIds: string[]): void {
  const matchedIds = new Set(packIds);
  if (filters.packIds?.some((id) => !matchedIds.has(id))) {
    throw new OpsError(404, "指定图文包不存在或未匹配筛选条件");
  }
  if (packIds.length > 500) throw new OpsError(400, "请缩小筛选范围至 500 条以内");
}

async function preparePackPlan(filters: PackFilters, patch: PackPatch): Promise<Omit<StoredPlan, "patch">> {
  const packs = await listPacks(filters);
  validatePackSelection(filters, packs.map((pack) => pack.id));
  const rows: DiffRow[] = [];
  const licenseVersions: Record<string, number> = {};
  for (const pack of packs) {
    const row = packDiff(pack, patch);
    if (!row) continue;
    rows.push(row);
    if (patch.status === "PUBLISHED") licenseVersions[pack.workSlug] = pack.license.version;
  }
  return { rows, packIds: rows.map((row) => row.id), licenseVersions };
}

async function findNewLicense(filters: PackFilters): Promise<License | undefined> {
  const { workSlug, licenseStatus, search, ...packScoped } = filters;
  if (!workSlug || Object.values(packScoped).some((value) => value !== undefined)) return;
  if (licenseStatus && licenseStatus !== "UNCONTACTED") return;
  if ((licenseStatus || search) && (await listLicenses({ workSlug })).length) return;
  const catalog = await episodesForBrief();
  const work = catalog.works.find((candidate) => candidate.workSlug === workSlug);
  if (!work) throw new OpsError(404, "作品未收录于 Folio 周更目录");
  if (search && !`${workSlug} ${work.workTitle}`.toLowerCase().includes(search.toLowerCase())) return;
  return { ...work, licenseStatus: "UNCONTACTED", version: 0 };
}

async function prepareLicensePlan(filters: PackFilters, patch: LicensePatch): Promise<Omit<StoredPlan, "patch">> {
  const targets = await listLicenseTargets(filters);
  validatePackSelection(filters, targets.flatMap((target) => target.packIds));
  if (targets.length > 500) throw new OpsError(400, "请缩小筛选范围至 500 条以内");
  if (!targets.length) {
    const license = await findNewLicense(filters);
    if (license) targets.push({ license, packIds: [] });
  }
  const rows: DiffRow[] = [];
  const packIds: string[] = [];
  for (const target of targets) {
    const row = licenseDiff(target.license, patch);
    if (!row) continue;
    rows.push(row);
    packIds.push(...target.packIds);
  }
  return { rows, packIds, licenseVersions: {} };
}

export async function preview(sessionId: string, filters: PackFilters, patch: Patch): Promise<DiffPreview> {
  requireDatabase();
  const request = parseOps(previewRequest, { sessionId, filters, patch });
  const plan: StoredPlan = {
    patch: request.patch,
    ...(request.patch.kind === "license"
      ? await prepareLicensePlan(request.filters, request.patch)
      : await preparePackPlan(request.filters, request.patch)),
  };
  if (!plan.rows.length) throw new OpsError(409, "没有匹配的变更");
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
    rows: plan.rows,
    expiresAt: result.rows[0].expires_at.toISOString(),
  };
}

function stale(): OpsError {
  return new OpsError(409, "记录已变更，请重新预览");
}

async function applyLicensePlan(database: Database, plan: StoredPlan, patch: LicensePatch): Promise<void> {
  const current = await database.query<{ work_slug: string; version: number }>(`
    SELECT work_slug, version FROM growth.work_licenses
    WHERE work_slug = ANY($1::text[]) ORDER BY work_slug FOR UPDATE
  `, [plan.rows.map((row) => row.id)]);
  const versions = new Map(current.rows.map((row) => [row.work_slug, row.version]));
  if (plan.rows.some((row) => (versions.get(row.id) ?? 0) !== row.version)) throw stale();

  const details = [patch.licenseStatus, patch.licensorName, patch.legalTicketNo, patch.authorizedEdition, patch.validUntil];
  const newWork = plan.rows.find((row) => row.version === 0);
  if (newWork) {
    const inserted = await database.query(`
      INSERT INTO growth.work_licenses
        (license_status, licensor_name, legal_ticket_no, authorized_edition, valid_until, work_slug, work_title, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'editor')
      ON CONFLICT (work_slug) DO NOTHING
    `, [...details, newWork.id, newWork.label]);
    if (inserted.rowCount !== 1) throw stale();
    return;
  }
  await database.query(`
    UPDATE growth.work_licenses SET license_status = $1, licensor_name = COALESCE($2, licensor_name),
      legal_ticket_no = COALESCE($3, legal_ticket_no), authorized_edition = COALESCE($4, authorized_edition),
      valid_until = COALESCE($5::timestamptz, valid_until), updated_by = 'editor'
    WHERE work_slug = ANY($6::text[])
  `, [...details, plan.rows.map((row) => row.id)]);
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
