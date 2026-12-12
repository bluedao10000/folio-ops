import { z } from "zod";
import {
  copyrightStatuses, licenseStatuses, providers,
  type Artifact, type Brief, type Channel, type DiffPreview, type Funnel,
  type License, type LicenseStatus, type Mode, type OpsEvent, type Pack, type PackStatus, type Provider,
} from "@/src/contracts/ops-types";

const packStatuses = ["DRAFT", "APPROVED", "PUBLISHED", "ARCHIVED"] as const;
const channelIds = ["xiaohongshu", "bilibili", "community", "tieba"] as const;
const toolNames = [
  "folio_get_episode_hooks", "generate_creative_meme", "edit_creative_meme",
  "render_slide2_chat", "run_copyright_engine", "manage_packs_and_licenses",
] as const;
const string = z.string();
const optionalString = string.optional();
const count = z.number().int().nonnegative();
const episodeRef = z.object({ workSlug: string, chapterSlug: string });
const episode = episodeRef.extend({
  workTitle: string, episode: count, characterSlug: string, characterName: string,
  sceneId: string, hook: string, question: string, airedAt: optionalString,
});
const asset = z.object({
  id: string, packId: string, slot: z.enum(["slide_1_meme", "slide_2_chat", "social_copy"]),
  channel: z.enum(channelIds), mediaUrl: optionalString, copyTitle: optionalString,
  copyBody: optionalString, promptUsed: optionalString,
  copyright: z.object({
    assetId: string, status: z.enum(copyrightStatuses), score: z.number().optional(),
    report: z.record(string, z.unknown()).optional(), mock: z.boolean(),
  }).optional(),
});
const license = z.object({
  workSlug: string, workTitle: string, licenseStatus: z.enum(licenseStatuses), version: count,
  licensorName: optionalString, legalTicketNo: optionalString, authorizedEdition: optionalString,
  validUntil: optionalString,
}) satisfies z.ZodType<License>;
const pack = episodeRef.extend({
  id: string, title: string, workTitle: string, episode: count, characterSlug: string, characterName: string,
  selectedProvider: z.enum(providers), selectedModel: string, piSessionId: string, hookPrompt: string,
  status: z.enum(packStatuses), version: count, createdAt: string, publishedAt: optionalString,
  assets: z.array(asset),
  link: z.object({
    clicks: count, guestTurn1Users: count, guestTurn2Users: count, registeredUsers: count,
    channel: z.enum(channelIds), utmCampaign: string, utmContent: string, targetUrl: string,
    externalPostUrl: optionalString, syncedAt: optionalString,
  }),
  license,
}) satisfies z.ZodType<Pack>;
const patch = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("license"), licenseStatus: z.enum(licenseStatuses), legalTicketNo: optionalString,
    authorizedEdition: optionalString, licensorName: optionalString, validUntil: optionalString }),
  z.object({ kind: z.literal("pack"), status: z.enum(["APPROVED", "PUBLISHED", "ARCHIVED"]), externalPostUrl: optionalString }),
]);
export const diffSchema = z.object({
  kind: z.literal("diff_preview"), id: string, sessionId: string, patch, expiresAt: string,
  rows: z.array(z.object({ id: string, label: string, version: count, before: z.record(string, string), after: z.record(string, string) })),
}) satisfies z.ZodType<DiffPreview>;
const artifact = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pack"), pack }), diffSchema,
  z.object({ kind: z.literal("records"), packs: z.array(pack), licenses: z.array(license).optional() }),
  z.object({ kind: z.literal("hooks"), hooks: episode.extend({ highlights: z.array(string), conflicts: z.array(string), questions: z.array(string) }) }),
  z.object({ kind: z.literal("insights"), packs: z.array(pack), recommendation: string }),
]) satisfies z.ZodType<Artifact>;
export const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("session"), sessionId: string, provider: z.enum(providers), model: string, demo: z.boolean() }),
  z.object({ type: z.literal("text_delta"), delta: string }),
  z.object({ type: z.literal("tool"), tool: z.enum(toolNames), phase: z.enum(["start", "end", "error"]), label: string }),
  z.object({ type: z.literal("artifact"), artifact }),
  z.object({ type: z.literal("error"), message: string }),
  z.object({ type: z.literal("done") }),
]) satisfies z.ZodType<OpsEvent>;
export const briefSchema = z.object({
  episodes: z.array(episode), newReleases: z.array(episodeRef).optional(), packs: z.array(pack), demo: z.boolean(), warning: optionalString,
  models: z.record(z.enum(providers), string), imageModels: z.record(z.enum(providers), string), licenses: z.array(license),
}) satisfies z.ZodType<Brief>;
export const approvedSchema = z.object({ packs: z.array(pack) });

export const modeLabels: Record<Mode, string> = {
  morning: "清晨简报", studio: "对话创作室", assets: "资产与授权", insights: "试聊复盘",
};
export const providerLabels: Record<Provider, string> = { gemini: "Gemini", openai: "OpenAI" };
const defaultImageModels = {
  gemini: { id: "gemini-nano-banana-3", name: "Nano Banana 3" },
  openai: { id: "gpt-image-2", name: "GPT-Image 2" },
};

export function imageModelLabel(provider: Provider, imageModels?: Brief["imageModels"]) {
  const fallback = defaultImageModels[provider];
  const model = imageModels?.[provider] ?? fallback.id;
  return `${providerLabels[provider]} · ${model === fallback.id ? fallback.name : model}`;
}

export const channelLabels: Record<Channel, string> = {
  xiaohongshu: "小红书", bilibili: "B站", community: "社群", tieba: "贴吧",
};
export const packLabels: Record<PackStatus, string> = {
  DRAFT: "草稿", APPROVED: "已定稿", PUBLISHED: "已发布", ARCHIVED: "已归档",
};
export const licenseLabels: Record<LicenseStatus, string> = {
  UNCONTACTED: "尚未联系", NEGOTIATING: "洽谈中", CONTRACTING: "合同签署中",
  LICENSED_ORGANIC: "自然流量授权", LICENSED_COMMERCIAL: "商业投流授权",
};
export const commands = [
  { token: "/pack", mode: "studio", label: "制作图文包" },
  { token: "/assets", mode: "assets", label: "查询资产与授权" },
  { token: "/funnel", mode: "insights", label: "复盘试聊漏斗" },
  { token: "/edit", mode: "studio", label: "改图或润色" },
] as const;

export function promptMode(message: string, mode: Mode): Mode {
  const token = message.trim().split(/\s+/, 1)[0];
  const command = commands.find((item) => item.token === token);
  if (command) return command.mode;
  if (token === "/publish") return "studio";
  // Only explicit shortcuts select a different tool set. Pi decides the intent of free text.
  return mode === "morning" ? "studio" : mode;
}

const numberFormat = new Intl.NumberFormat("zh-CN");
const rateFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const shanghaiDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" });
const displayDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});

export const formatNumber = (value: number) => numberFormat.format(value);
export const formatRate = (value: number, base: number) => base ? rateFormat.format(value / base) : "—";
export const formatDate = (value: string) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? displayDate.format(time) : "—";
};

export function sameDayInShanghai(value: string, day: Date) {
  const time = Date.parse(value);
  return Number.isFinite(time) && shanghaiDate.format(time) === shanghaiDate.format(day);
}

export function summarize(packs: Pack[]) {
  const reported = packs.filter(({ link }) => link.syncedAt);
  const totals = reported.reduce<Funnel>((acc, { link }) => ({
    clicks: acc.clicks + link.clicks, guestTurn1Users: acc.guestTurn1Users + link.guestTurn1Users,
    guestTurn2Users: acc.guestTurn2Users + link.guestTurn2Users, registeredUsers: acc.registeredUsers + link.registeredUsers,
  }), { clicks: 0, guestTurn1Users: 0, guestTurn2Users: 0, registeredUsers: 0 });
  return { totals, reported: reported.length };
}

export function imageAssets(pack: Pack) {
  return [pack.assets.find(({ slot }) => slot === "slide_1_meme"), pack.assets.find(({ slot }) => slot === "slide_2_chat")] as const;
}

export function mediaPath(url?: string) {
  return url && /^\/api\/media\/[\da-f-]{36}$/i.test(url) ? url : undefined;
}

export function safeLink(value?: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!url.username && !url.password && (url.protocol === "https:" || (local && url.protocol === "http:"))) return url.href;
  } catch {
    return null;
  }
  return null;
}

export function packName(pack: Pack) {
  return `${pack.workTitle} · 第 ${pack.episode} 集`;
}
