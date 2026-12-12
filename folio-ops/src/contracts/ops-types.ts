/** Folio Ops v1. JSON over HTTP, ISO 8601 instants, UUIDs as strings. */
export const providers = ["gemini", "openai"] as const;
export type Provider = typeof providers[number];
export const licenseStatuses = ["UNCONTACTED", "NEGOTIATING", "CONTRACTING", "LICENSED_ORGANIC", "LICENSED_COMMERCIAL"] as const;
export type LicenseStatus = typeof licenseStatuses[number];
export const copyrightStatuses = ["PENDING", "PASS", "REVIEW", "BLOCK"] as const;
export type CopyrightStatus = typeof copyrightStatuses[number];
export type PackStatus = "DRAFT" | "APPROVED" | "PUBLISHED" | "ARCHIVED";
export type Channel = "xiaohongshu" | "bilibili" | "community" | "tieba";
export type Mode = "morning" | "studio" | "assets" | "insights";
export interface EpisodeRef { workSlug: string; chapterSlug: string }
export interface Episode extends EpisodeRef {
  workTitle: string; episode: number; characterSlug: string; characterName: string;
  sceneId: string; hook: string; question: string; airedAt?: string;
}
export interface Hooks extends Episode { highlights: string[]; conflicts: string[]; questions: string[] }
export interface License {
  workSlug: string; workTitle: string; licenseStatus: LicenseStatus; version: number;
  licensorName?: string; legalTicketNo?: string; authorizedEdition?: string; validUntil?: string;
}
export interface CopyrightReceipt {
  assetId: string; status: CopyrightStatus; score?: number;
  report?: Record<string, unknown>; mock: boolean;
}
export interface Asset {
  id: string; packId: string; slot: "slide_1_meme" | "slide_2_chat" | "social_copy";
  channel: Channel; mediaUrl?: string; copyTitle?: string; copyBody?: string;
  promptUsed?: string; copyright?: CopyrightReceipt;
}
export interface Funnel {
  clicks: number; guestTurn1Users: number; guestTurn2Users: number; registeredUsers: number;
}
export interface PackLink extends Funnel {
  channel: Channel; utmCampaign: string; utmContent: string; targetUrl: string;
  externalPostUrl?: string; syncedAt?: string;
}
export interface Pack extends EpisodeRef {
  id: string; title: string; workTitle: string; episode: number; characterSlug: string; characterName: string;
  selectedProvider: Provider; selectedModel: string; piSessionId: string; hookPrompt: string;
  status: PackStatus; version: number; createdAt: string; publishedAt?: string;
  assets: Asset[]; link: PackLink; license: License;
}
export interface Brief {
  episodes: Episode[]; packs: Pack[]; demo: boolean; warning?: string; newReleases?: EpisodeRef[];
  models: Record<Provider, string>; imageModels: Record<Provider, string>;
  licenses: License[];
}
export interface PackFilters {
  packIds?: string[]; workSlug?: string; status?: PackStatus; licenseStatus?: LicenseStatus;
  copyrightStatus?: CopyrightStatus; channel?: Channel; minRate?: number; search?: string;
}
export type Patch = { kind: "license"; licenseStatus: LicenseStatus; legalTicketNo?: string;
    authorizedEdition?: string; licensorName?: string; validUntil?: string }
  | { kind: "pack"; status: Exclude<PackStatus,"DRAFT">; externalPostUrl?: string };
export interface DiffRow {
  id: string; label: string; version: number;
  before: Record<string,string>; after: Record<string,string>;
}
export interface DiffPreview {
  kind: "diff_preview"; id: string; sessionId: string; patch: Patch; rows: DiffRow[]; expiresAt: string;
}
export type Artifact = {kind:"pack"; pack: Pack} | DiffPreview
  | {kind:"records"; packs: Pack[]; licenses?: License[]} | {kind:"hooks"; hooks: Hooks}
  | {kind:"insights"; packs: Pack[]; recommendation: string};
export interface ChatRequest {
  sessionId?: string; provider: Provider; message: string; mode: Mode;
  episode?: Episode; packId?: string; channel?: Channel; selection?: string;
  /** Explicit /pack on an existing source with the same episode, character, hook and channel. */
  regenerate?: boolean;
}
export interface ChatMessage {role: "user"|"assistant"; text: string; artifacts?: Artifact[]}
export type OpsEvent =
  | {type:"session"; sessionId:string; provider:Provider; model:string; demo:boolean}
  | {type:"text_delta"; delta:string}
  | {type:"tool"; tool:ToolName; phase:"start"|"end"|"error"; label:string}
  | {type:"artifact"; artifact:Artifact}
  | {type:"error"; message:string}
  | {type:"done"};
export type Emit = (event: OpsEvent) => void;
export interface ToolInputs {
  folio_get_episode_hooks: EpisodeRef;
  generate_creative_meme: {prompt:string; aspectRatio:"3:4"; referenceImages?:string[]};
  edit_creative_meme: {assetId:string; editInstruction:string};
  render_slide2_chat: EpisodeRef & {characterSlug:string; hookPrompt:string; title:string; copyBody:string};
  run_copyright_engine: {assetId:string};
  manage_packs_and_licenses: {action:"query"|"preview"|"insights"; filters:PackFilters; patch?:Patch; recommendation?:string};
}
export interface ToolOutputs {
  folio_get_episode_hooks: Hooks;
  generate_creative_meme: Asset;
  edit_creative_meme: Asset;
  render_slide2_chat: Pack;
  run_copyright_engine: CopyrightReceipt;
  manage_packs_and_licenses: Artifact;
}
export type ToolName = keyof ToolInputs;
export interface ApprovalRequest {previewId:string; sessionId:string}
export interface MetricsUpdate extends Funnel {utmContent:string; syncedAt:string}
/** Server-only adapters. No DB client or Node-only imports in this file. */
export interface ObjectStore {
  put(id:string, png:Uint8Array):Promise<string>;
  get(id:string):Promise<Uint8Array>;
}
export interface OpsStore {
  list(filters?:PackFilters):Promise<Pack[]>;
  listLicenses(filters?:PackFilters):Promise<License[]>;
  get(id:string):Promise<Pack | null>;
  saveDraft(pack:Pack):Promise<Pack>;
  preview(sessionId:string, filters:PackFilters, patch:Patch):Promise<DiffPreview>;
  confirm(request:ApprovalRequest):Promise<Pack[]>;
  scan(assetId:string):Promise<CopyrightReceipt>;
  metrics(rows:MetricsUpdate[]):Promise<void>;
}
