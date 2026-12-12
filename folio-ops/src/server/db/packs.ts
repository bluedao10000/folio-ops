import { z } from "zod";
import { providers, type Asset, type CopyrightStatus, type License, type Pack, type PackFilters } from "../../contracts/ops-types";
import { mediaObjectId, objects } from "./objects";
import { inTransaction, pool, requireDatabase, type Database } from "./postgres";
import { channels, httpUrl, OpsError, packFilters, parseOps, slug, text, uuid } from "./validation";

type AssetRow = {
  id: string;
  pack_id: string;
  slot: Asset["slot"];
  channel: Asset["channel"];
  media_url: string | null;
  copy_title: string | null;
  copy_body: string | null;
  prompt_used: string | null;
  copyright_status: CopyrightStatus;
  copyright_score: number | null;
  copyright_report: Record<string, unknown> | null;
  copyright_mock: boolean;
};

type LicenseRow = {
  work_slug: string;
  work_title: string;
  license_status: License["licenseStatus"];
  license_version: number;
  licensor_name: string | null;
  legal_ticket_no: string | null;
  authorized_edition: string | null;
  valid_until: Date | null;
};

type PackRow = LicenseRow & {
  id: string;
  title: string;
  chapter_slug: string;
  episode: number;
  character_slug: string;
  character_name: string;
  selected_provider: Pack["selectedProvider"];
  selected_model: string;
  pi_session_id: string;
  hook_prompt: string;
  status: Pack["status"];
  version: number;
  created_at: Date;
  published_at: Date | null;
  assets: AssetRow[];
  channel: Pack["link"]["channel"];
  utm_campaign: string;
  utm_content: string;
  target_url: string;
  external_post_url: string | null;
  clicks: number;
  guest_turn1_users: number;
  guest_turn2_users: number;
  registered_users: number;
  synced_at: Date | null;
};

function assetFromRow(row: AssetRow): Asset {
  return {
    id: row.id,
    packId: row.pack_id,
    slot: row.slot,
    channel: row.channel,
    mediaUrl: row.media_url ?? undefined,
    copyTitle: row.copy_title ?? undefined,
    copyBody: row.copy_body ?? undefined,
    promptUsed: row.prompt_used ?? undefined,
    copyright: row.slot === "social_copy" ? undefined : {
      assetId: row.id,
      status: row.copyright_status,
      score: row.copyright_score ?? undefined,
      report: row.copyright_report ?? undefined,
      mock: row.copyright_mock,
    },
  };
}

function licenseFromRow(row: LicenseRow): License {
  return {
    workSlug: row.work_slug,
    workTitle: row.work_title,
    licenseStatus: row.license_status,
    version: row.license_version,
    licensorName: row.licensor_name ?? undefined,
    legalTicketNo: row.legal_ticket_no ?? undefined,
    authorizedEdition: row.authorized_edition ?? undefined,
    validUntil: row.valid_until?.toISOString(),
  };
}

function packFromRow(row: PackRow): Pack {
  return {
    id: row.id,
    title: row.title,
    workSlug: row.work_slug,
    workTitle: row.work_title,
    chapterSlug: row.chapter_slug,
    episode: row.episode,
    characterSlug: row.character_slug,
    characterName: row.character_name,
    selectedProvider: row.selected_provider,
    selectedModel: row.selected_model,
    piSessionId: row.pi_session_id,
    hookPrompt: row.hook_prompt,
    status: row.status,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    publishedAt: row.published_at?.toISOString(),
    assets: row.assets.map(assetFromRow),
    link: {
      channel: row.channel,
      utmCampaign: row.utm_campaign,
      utmContent: row.utm_content,
      targetUrl: row.target_url,
      externalPostUrl: row.external_post_url ?? undefined,
      clicks: row.clicks,
      guestTurn1Users: row.guest_turn1_users,
      guestTurn2Users: row.guest_turn2_users,
      registeredUsers: row.registered_users,
      syncedAt: row.synced_at?.toISOString(),
    },
    license: licenseFromRow(row),
  };
}

function packPredicates(filter: PackFilters, bind: (value: unknown) => string): string[] {
  const where: string[] = [];
  if (filter.packIds) where.push(`p.id = ANY(${bind(filter.packIds)}::uuid[])`);
  if (filter.status) where.push(`p.status = ${bind(filter.status)}`);
  if (filter.channel) where.push(`l.channel = ${bind(filter.channel)}`);
  if (filter.copyrightStatus) {
    where.push(`EXISTS (SELECT 1 FROM growth.assets AS a
      WHERE a.pack_id = p.id AND a.slot <> 'social_copy' AND a.copyright_status = ${bind(filter.copyrightStatus)})`);
  }
  if (filter.minRate !== undefined) {
    where.push(`l.guest_turn1_users::numeric / NULLIF(l.clicks, 0) >= ${bind(filter.minRate)}`);
  }
  if (filter.search) {
    where.push(`strpos(lower(concat_ws(' ', p.title, p.work_slug, w.work_title,
      p.chapter_slug, p.character_name, p.hook_prompt)), lower(${bind(filter.search)})) > 0`);
  }
  return where;
}

export async function listPacks(filters: PackFilters = {}, database: Database = pool): Promise<Pack[]> {
  requireDatabase();
  const filter = parseOps(packFilters, filters);
  const values: unknown[] = [];
  const bind = (value: unknown) => `$${values.push(value)}`;
  const where = packPredicates(filter, bind);
  if (filter.workSlug) where.push(`p.work_slug = ${bind(filter.workSlug)}`);
  if (filter.licenseStatus) where.push(`w.license_status = ${bind(filter.licenseStatus)}`);
  const result = await database.query<PackRow>(`
    SELECT p.*, w.work_title, w.license_status, w.version AS license_version,
      w.licensor_name, w.legal_ticket_no, w.authorized_edition, w.valid_until,
      l.channel, l.utm_campaign, l.utm_content, l.target_url, l.external_post_url,
      l.clicks, l.guest_turn1_users, l.guest_turn2_users, l.registered_users, l.synced_at,
      COALESCE((
        SELECT jsonb_agg(to_jsonb(a) ORDER BY a.slot)
        FROM growth.assets AS a WHERE a.pack_id = p.id
      ), '[]'::jsonb) AS assets
    FROM growth.packs AS p
    JOIN growth.work_licenses AS w USING (work_slug)
    JOIN growth.pack_links AS l ON l.pack_id = p.id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY p.created_at DESC, p.id
  `, values);
  return result.rows.map(packFromRow);
}

async function queryLicenses(filters: PackFilters, includePackIds: boolean) {
  requireDatabase();
  const filter = parseOps(packFilters, filters);
  const values: unknown[] = [];
  const bind = (value: unknown) => `$${values.push(value)}`;
  const where: string[] = [];
  if (filter.workSlug) where.push(`w.work_slug = ${bind(filter.workSlug)}`);
  if (filter.licenseStatus) where.push(`w.license_status = ${bind(filter.licenseStatus)}`);
  const packWhere = packPredicates(filter, bind);
  const matchingPacks = `
    SELECT p.id FROM growth.packs AS p
    JOIN growth.pack_links AS l ON l.pack_id = p.id
    WHERE ${["p.work_slug = w.work_slug", ...packWhere].join(" AND ")}
  `;
  if (packWhere.length) {
    const matchesPack = includePackIds ? "cardinality(m.pack_ids) > 0" : `EXISTS (${matchingPacks})`;
    // A search on its own also matches works that have no packs. Other pack filters must match the same pack.
    if (filter.search && packWhere.length === 1) {
      where.push(`(strpos(lower(concat_ws(' ', w.work_slug, w.work_title)), lower(${bind(filter.search)})) > 0
        OR ${matchesPack})`);
    } else {
      where.push(matchesPack);
    }
  }

  return pool.query<LicenseRow & { pack_ids?: string[] }>(`
    SELECT w.work_slug, w.work_title, w.license_status, w.version AS license_version,
      w.licensor_name, w.legal_ticket_no, w.authorized_edition, w.valid_until
      ${includePackIds ? ", m.pack_ids" : ""}
    FROM growth.work_licenses AS w
    ${includePackIds ? `CROSS JOIN LATERAL (SELECT ARRAY(${matchingPacks}) AS pack_ids) AS m` : ""}
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY w.work_slug
  `, values);
}

export async function listLicenses(filters: PackFilters = {}): Promise<License[]> {
  const result = await queryLicenses(filters, false);
  return result.rows.map(licenseFromRow);
}

export async function listLicenseTargets(filters: PackFilters) {
  const result = await queryLicenses(filters, true);
  return result.rows.map((row) => ({ license: licenseFromRow(row), packIds: row.pack_ids ?? [] }));
}

export async function getPack(id: string): Promise<Pack | null> {
  const [pack] = await listPacks({ packIds: [id] });
  return pack ?? null;
}

const draftSchema = z.object({
  id: uuid,
  title: text(300),
  workSlug: slug,
  workTitle: text(300),
  chapterSlug: slug,
  episode: z.number().int().min(1).max(2_147_483_647),
  characterSlug: text(160),
  characterName: text(160),
  selectedProvider: z.enum(providers),
  selectedModel: text(240),
  piSessionId: uuid,
  hookPrompt: text(600),
  status: z.literal("DRAFT"),
  assets: z.array(z.object({
    id: uuid,
    packId: uuid,
    slot: z.enum(["slide_1_meme", "slide_2_chat", "social_copy"]),
    channel: channels,
    mediaUrl: text(200).optional(),
    copyTitle: text(300).optional(),
    copyBody: text(12_000).optional(),
    promptUsed: text(20_000).optional(),
  })).length(3),
  link: z.object({
    channel: channels,
    utmCampaign: text(300),
    utmContent: uuid,
    targetUrl: httpUrl,
  }),
});

export async function saveDraft(pack: Pack): Promise<Pack> {
  const draft = parseOps(draftSchema, pack);
  const { assets, link } = draft;
  if (link.utmContent !== draft.id || new Set(assets.map((asset) => asset.slot)).size !== assets.length
    || new Set(assets.map((asset) => asset.id)).size !== assets.length
    || assets.some((asset) => asset.packId !== draft.id || asset.channel !== link.channel)) {
    throw new OpsError(400, "图文包关联信息无效");
  }
  await Promise.all(assets.map(async (asset) => {
    if (asset.slot === "social_copy") {
      if (!asset.copyTitle || !asset.copyBody || asset.mediaUrl) throw new OpsError(400, "配文内容无效");
      return;
    }
    await objects.get(mediaObjectId(asset.mediaUrl));
  }));
  return inTransaction(async (client) => {
    await client.query(`
      INSERT INTO growth.work_licenses (work_slug, work_title) VALUES ($1, $2)
      ON CONFLICT (work_slug) DO NOTHING
    `, [draft.workSlug, draft.workTitle]);
    const inserted = await client.query(`
      INSERT INTO growth.packs (id, title, work_slug, chapter_slug, episode, character_slug, character_name,
        selected_provider, selected_model, pi_session_id, hook_prompt)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (id) DO NOTHING
    `, [draft.id, draft.title, draft.workSlug, draft.chapterSlug, draft.episode, draft.characterSlug,
      draft.characterName, draft.selectedProvider, draft.selectedModel, draft.piSessionId, draft.hookPrompt]);
    if (inserted.rowCount !== 1) throw new OpsError(409, "图文包标识已使用");
    for (const asset of assets) {
      const isImage = asset.slot !== "social_copy";
      const mediaUrl = isImage ? `/api/media/${mediaObjectId(asset.mediaUrl)}` : null;
      await client.query(`
        INSERT INTO growth.assets (id, pack_id, slot, channel, media_url, copy_title, copy_body, prompt_used, scan_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9 THEN gen_random_uuid() END)
      `, [asset.id, draft.id, asset.slot, asset.channel, mediaUrl, asset.copyTitle, asset.copyBody, asset.promptUsed, isImage]);
    }
    await client.query(`
      INSERT INTO growth.pack_links (pack_id, channel, utm_campaign, utm_content, target_url)
      VALUES ($1, $2, $3, $4, $5)
    `, [draft.id, link.channel, link.utmCampaign, link.utmContent, link.targetUrl]);
    const [saved] = await listPacks({ packIds: [draft.id] }, client);
    if (!saved) throw new OpsError(500, "图文包保存失败");
    return saved;
  });
}
