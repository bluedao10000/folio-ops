import { z } from "zod";
import { copyrightStatuses, licenseStatuses, providers } from "../../contracts/ops-types";

export const uuid = z.uuid();
export const slug = z.string().max(160).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const sceneSlug = z.string().max(160).regex(/^[a-z0-9][a-z0-9_-]*$/);
export const channel = z.enum(["xiaohongshu", "bilibili", "community", "tieba"]);

const episodeRef = z.strictObject({ workSlug: slug, chapterSlug: slug });
const episode = episodeRef.extend({
  workTitle: z.string().trim().min(1).max(200),
  episode: z.number().int().min(1),
  characterSlug: sceneSlug,
  characterName: z.string().trim().min(1).max(120),
  sceneId: sceneSlug,
  hook: z.string().trim().min(1).max(1200),
  question: z.string().trim().min(1).max(600),
  airedAt: z.iso.datetime({ offset: true }).optional(),
});

const text = (max: number) => z.string().trim().min(1).max(max).refine(value => !value.includes("\0"));
const packStatus = z.enum(["DRAFT", "APPROVED", "PUBLISHED", "ARCHIVED"]);
const packFilters = z.strictObject({
  packIds: z.array(uuid).min(1).max(100).optional(),
  workSlug: slug.optional(),
  status: packStatus.optional(),
  licenseStatus: z.enum(licenseStatuses).optional(),
  copyrightStatus: z.enum(copyrightStatuses).optional(),
  channel: channel.optional(),
  minRate: z.number().min(0).max(1).optional(),
  search: text(200).optional(),
});
const patch = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("license"),
    licenseStatus: z.enum(licenseStatuses),
    legalTicketNo: text(120).optional(),
    authorizedEdition: text(600).optional(),
    licensorName: text(200).optional(),
    validUntil: z.iso.datetime({ offset: true }).optional(),
  }),
  z.strictObject({
    kind: z.literal("pack"),
    status: z.enum(["APPROVED", "PUBLISHED", "ARCHIVED"]),
    externalPostUrl: z.url({ protocol: /^https?$/ }).max(2000).optional(),
  }),
]);

export const chatRequest = z.strictObject({
  sessionId: uuid.optional(),
  provider: z.enum(providers),
  message: text(12000),
  mode: z.enum(["morning", "studio", "assets", "insights"]),
  episode: episode.optional(),
  packId: uuid.optional(),
  channel: channel.optional(),
  selection: z.string().min(1).max(6000).refine(value => value.trim().length > 0).optional(),
  regenerate: z.boolean().optional(),
});

export const toolInputs = {
  folio_get_episode_hooks: episodeRef,
  generate_creative_meme: z.strictObject({
    prompt: text(10000), aspectRatio: z.literal("3:4"), referenceImages: z.array(uuid).max(4).optional(),
  }),
  edit_creative_meme: z.strictObject({ assetId: uuid, editInstruction: text(4000) }),
  render_slide2_chat: episodeRef.extend({
    characterSlug: sceneSlug, hookPrompt: text(600), title: text(150), copyBody: text(6000),
  }),
  run_copyright_engine: z.strictObject({ assetId: uuid }),
  manage_packs_and_licenses: z.strictObject({
    action: z.enum(["query", "preview", "insights"]),
    filters: packFilters, patch: patch.optional(), recommendation: text(1200).optional(),
  }),
};

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

export function shortText(value: unknown, limit: number) {
  return typeof value === "string" ? Array.from(value.trim()).slice(0, limit).join("") : "";
}
