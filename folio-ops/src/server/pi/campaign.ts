import { randomUUID } from "node:crypto";
import type {
  Artifact, Asset, Channel, ChatRequest, Emit, Episode, Hooks, Pack, PackLink, ToolInputs, ToolOutputs,
} from "../../contracts/ops-types";
import { objects, store } from "../db";
import { OpsError as DatabaseError } from "../db/validation";
import { externalPostUrl, selectedCopy, type Action } from "./actions";
import { configuredUrl, imageModel, OpsError, waitWithSignal } from "./config";
import { getHooks, roleplayReply } from "./knowledge";
import { creativePicture, renderChat } from "./media";
import { uuid } from "./validation";

interface TurnOptions {
  request: ChatRequest;
  action: Action;
  instruction: string;
  source?: Pack;
  availableEpisodes: Episode[];
  knownWorks: Pick<Episode, "workSlug" | "workTitle">[];
  sessionId: string;
  model: string;
  emit: Emit;
  signal: AbortSignal;
}

function makeLink(pack: Pick<Pack, "id" | "workSlug" | "chapterSlug" | "hookPrompt">, channel: Channel): PackLink {
  const destination = new URL(`/work/${pack.workSlug}`, configuredUrl(process.env.PLAYER_ORIGIN, "PLAYER_ORIGIN"));
  const utmCampaign = `${pack.workSlug}-${pack.chapterSlug}`;
  destination.search = new URLSearchParams({
    explore: "1", chapter: pack.chapterSlug, prompt: pack.hookPrompt,
    utm_source: channel, utm_campaign: utmCampaign, utm_content: pack.id,
  }).toString();
  return {
    channel, utmCampaign, utmContent: pack.id, targetUrl: destination.href,
    clicks: 0, guestTurn1Users: 0, guestTurn2Users: 0, registeredUsers: 0,
  };
}

function mediaObjectId(mediaUrl: string | undefined) {
  const id = mediaUrl?.match(/^\/api\/media\/([0-9a-f-]+)$/i)?.[1];
  if (!id || !uuid.safeParse(id).success) throw new OpsError("无法读取这张已归档图片");
  return id;
}

function recommendation(packs: Pack[]) {
  const reports = packs.filter(pack => pack.link.syncedAt && pack.link.clicks > 0);
  if (!reports.length) return "当前筛选中暂无已同步的漏斗样本。";
  const eligible = reports.filter(pack => pack.link.clicks >= 20);
  if (!eligible.length) return "当前漏斗样本较少，先累积点击，再比较开聊率。";
  const [best] = eligible.toSorted((a, b) =>
    (b.link.guestTurn1Users / b.link.clicks) - (a.link.guestTurn1Users / a.link.clicks));
  return `「${best.title}」目前有 ${best.link.clicks} 次点击、${best.link.guestTurn1Users} 人开聊。可沿用这个人物冲突，换一个开场问题再比较。`;
}

function usableError(error: unknown, fallback: string) {
  return error instanceof OpsError || (error instanceof DatabaseError && error.status < 500)
    ? error.message : fallback;
}

export class CampaignTurn {
  readonly packId = randomUUID();
  readonly channel: Channel;
  private hooks?: Hooks;
  private creative?: { asset: Asset; bytes: Uint8Array };
  private creativeAttempted = false;
  private mediaCalls = 0;
  private renderCalls = 0;
  private checks?: Promise<OpsError | undefined>;
  private ready?: Pack;
  private lastFailure?: string;
  private previews = 0;
  private recordsShown = false;
  private insightsShown = false;

  constructor(readonly options: TurnOptions) {
    const { action, request, source } = options;
    this.channel = source && (request.regenerate || ["edit", "polish"].includes(action))
      ? source.link.channel : request.channel ?? "xiaohongshu";
  }

  private artifact(artifact: Artifact) {
    if (!this.options.signal.aborted) this.options.emit({ type: "artifact", artifact });
  }

  failed(error: unknown): string {
    this.lastFailure = usableError(error, "运营工具暂不可用");
    return this.lastFailure;
  }

  private signal(toolSignal?: AbortSignal) {
    return toolSignal ? AbortSignal.any([this.options.signal, toolSignal]) : this.options.signal;
  }

  async getHooks(input: ToolInputs["folio_get_episode_hooks"], toolSignal?: AbortSignal) {
    const { request, source } = this.options;
    const requested = request.regenerate ? source : request.episode;
    if (this.creative && this.hooks) {
      if (this.hooks.workSlug !== input.workSlug || this.hooks.chapterSlug !== input.chapterSlug) {
        throw new OpsError("封面已生成，请在下一轮切换剧集");
      }
      return this.hooks;
    }
    if (requested && (requested.workSlug !== input.workSlug || requested.chapterSlug !== input.chapterSlug)) {
      throw new OpsError("当前制作选定了另一集，请先切换剧集");
    }
    this.hooks = await getHooks({
      workSlug: input.workSlug, chapterSlug: input.chapterSlug,
      characterSlug: requested?.characterSlug, sceneId: request.episode?.sceneId,
    }, this.signal(toolSignal));
    this.artifact({ kind: "hooks", hooks: this.hooks });
    return this.hooks;
  }

  async generate(input: ToolInputs["generate_creative_meme"], toolSignal?: AbortSignal): Promise<Asset> {
    this.creativeAttempted = true;
    if (!this.hooks) throw new OpsError("制作双图包前请先读取选定剧集");
    if (this.options.request.regenerate && input.referenceImages?.length) throw new OpsError("重新生成需要重新创作封面，请移除参考图");
    if (this.ready || this.creative || ++this.mediaCalls > 2) throw new OpsError("这一轮已经生成封面");
    const signal = this.signal(toolSignal);
    const allowed = this.options.source?.assets.filter(asset => asset.slot === "slide_1_meme") ?? [];
    const images = await Promise.all((input.referenceImages ?? []).map(id => {
      const match = allowed.find(asset => asset.id === id);
      if (!match) throw new OpsError("参考图必须来自当前载入图文包的封面");
      return objects.get(mediaObjectId(match.mediaUrl));
    }));
    const bytes = await creativePicture({
      ...input, provider: this.options.request.provider, images, workSlug: this.hooks.workSlug, signal,
    });
    const asset: Asset = {
      id: randomUUID(), packId: this.packId, slot: "slide_1_meme", channel: this.channel, promptUsed: input.prompt,
    };
    this.creative = { bytes, asset };
    return asset;
  }

  private draft(episode: Pick<Pack, "workSlug" | "chapterSlug" | "workTitle" | "episode" | "characterSlug" | "characterName">,
    title: string, hookPrompt: string, hasNewImage: boolean, assets: Asset[], channel = this.channel): Pack {
    const { request, sessionId, model } = this.options;
    const newPack = { id: this.packId, ...episode, hookPrompt };
    return {
      ...newPack, title, assets, status: "DRAFT", version: 1, createdAt: new Date().toISOString(),
      selectedProvider: request.provider,
      selectedModel: hasNewImage ? `${model} + ${imageModel(request.provider)}` : model,
      piSessionId: sessionId, link: makeLink(newPack, channel),
      license: { workSlug: episode.workSlug, workTitle: episode.workTitle, licenseStatus: "UNCONTACTED", version: 1 },
    };
  }

  private async save(draft: Pack, signal: AbortSignal) {
    signal.throwIfAborted();
    const saved = await store.saveDraft(draft);
    this.ready = saved;
    this.checks = this.checkPack(saved);
    this.artifact({ kind: "pack", pack: saved });
    return saved;
  }

  private async checkPack(pack: Pack) {
    const label = "扫描双图";
    if (!this.options.signal.aborted) this.options.emit({ type: "tool", tool: "run_copyright_engine", phase: "start", label });
    const outcomes = await Promise.allSettled(pack.assets.filter(asset => asset.slot !== "social_copy")
      .map(asset => store.scan(asset.id)));
    if (this.options.signal.aborted) return;
    const failed = outcomes.some(outcome => outcome.status === "rejected");
    this.options.emit({ type: "tool", tool: "run_copyright_engine", phase: failed ? "error" : "end",
      label: failed ? "图片检测请求未全部受理" : label });
    try {
      const refreshed = await store.get(pack.id);
      if (!refreshed) throw new OpsError("暂时无法读取图文包的检测结果");
      this.artifact({ kind: "pack", pack: refreshed });
      const preview = await store.preview(this.options.sessionId, { packIds: [pack.id] }, { kind: "pack", status: "APPROVED" });
      this.artifact(preview);
    } catch (error) {
      if (!this.options.signal.aborted) {
        return new OpsError(usableError(error, "图文包已保存，暂时无法预览定稿"));
      }
    }
  }

  async render(input: ToolInputs["render_slide2_chat"], toolSignal?: AbortSignal): Promise<Pack> {
    this.creativeAttempted = true;
    if (this.ready || !this.creative || !this.hooks) {
      throw new OpsError("请在当前轮先读取剧情并生成封面");
    }
    const hooks = this.hooks;
    if (input.workSlug !== hooks.workSlug || input.chapterSlug !== hooks.chapterSlug || input.characterSlug !== hooks.characterSlug) {
      throw new OpsError("角色试聊需要使用已读取的剧集场景");
    }
    if (++this.renderCalls > 2) throw new OpsError("角色试演已达本轮尝试次数");
    const signal = this.signal(toolSignal);
    const { asset, bytes } = this.creative;
    const original = this.options.request.regenerate ? this.options.source : undefined;
    const hookPrompt = original?.hookPrompt ?? input.hookPrompt;
    const chatAssetId = randomUUID();
    const copy: Asset = {
      id: randomUUID(), packId: this.packId, slot: "social_copy", channel: this.channel,
      copyTitle: input.title, copyBody: input.copyBody,
    };
    const chat: Asset = {
      id: chatAssetId, packId: this.packId, slot: "slide_2_chat", channel: this.channel, promptUsed: hookPrompt,
    };
    const { workSlug, chapterSlug, workTitle, episode, characterSlug, characterName } = original ?? hooks;
    const draft = this.draft({ workSlug, chapterSlug, workTitle, episode, characterSlug, characterName },
      input.title, hookPrompt, true, [asset, chat, copy]);
    const answer = await roleplayReply(hooks, hookPrompt, signal);
    const screenshot = await renderChat(hooks, hookPrompt, answer, signal);
    signal.throwIfAborted();
    [asset.mediaUrl, chat.mediaUrl] = await Promise.all([objects.put(asset.id, bytes), objects.put(chatAssetId, screenshot)]);
    return this.save(draft, signal);
  }

  private deriveAssets(source: Pack) {
    return source.assets.map(asset => ({
      ...asset, id: randomUUID(), packId: this.packId, copyright: undefined,
    }));
  }

  private derivePack(source: Pack, title: string, hasNewImage: boolean, assets: Asset[]) {
    const { workSlug, chapterSlug, workTitle, episode, characterSlug, characterName } = source;
    return this.draft({ workSlug, chapterSlug, workTitle, episode, characterSlug, characterName }, title,
      source.hookPrompt, hasNewImage, assets, source.link.channel);
  }

  async edit(input: ToolInputs["edit_creative_meme"], toolSignal?: AbortSignal): Promise<Asset> {
    this.creativeAttempted = true;
    const source = this.options.source;
    const original = source?.assets.find(asset => asset.slot === "slide_1_meme" && asset.id === input.assetId);
    if (!source || !original) {
      throw new OpsError("只能编辑当前选定图文包的封面");
    }
    if (this.ready || this.creative || ++this.mediaCalls > 2) throw new OpsError("这一轮已经生成或修订封面");
    const signal = this.signal(toolSignal);
    const images = [await objects.get(mediaObjectId(original.mediaUrl))];
    const bytes = await creativePicture({
      provider: this.options.request.provider, prompt: input.editInstruction, images, workSlug: source.workSlug, signal,
    });
    const assets = this.deriveAssets(source);
    const revised = assets.find(asset => asset.slot === "slide_1_meme")!;
    const draft = this.derivePack(source, source.title, true, assets);
    signal.throwIfAborted();
    revised.mediaUrl = await objects.put(revised.id, bytes);
    revised.promptUsed = input.editInstruction;
    await this.save(draft, signal);
    return revised;
  }

  async polish(replacement: string) {
    const { source, request, signal } = this.options;
    if (!source || !request.selection) throw new OpsError("请先选中要润色的文案");
    const { field, text, start } = selectedCopy(source, request.selection);
    const clean = replacement.trim();
    if (!clean || clean.startsWith("```") || clean === request.selection.trim() || clean.length > 6000) {
      throw new OpsError("润色结果没有生成可用的替换文字");
    }
    const assets = this.deriveAssets(source);
    const copy = assets.find(asset => asset.slot === "social_copy")!;
    copy[field] = text.slice(0, start) + clean + text.slice(start + request.selection.length);
    if (copy[field].length > (field === "copyTitle" ? 150 : 6000)) throw new OpsError("润色后的文案超出长度限制");
    await this.save(this.derivePack(source, field === "copyTitle" ? copy.copyTitle! : source.title, false, assets), signal);
  }

  async scan(input: ToolInputs["run_copyright_engine"], toolSignal?: AbortSignal): Promise<ToolOutputs["run_copyright_engine"]> {
    const signal = this.signal(toolSignal);
    signal.throwIfAborted();
    const allowed = [this.ready, this.options.source].some(pack =>
      pack?.assets.some(asset => asset.id === input.assetId && asset.slot !== "social_copy"));
    if (!allowed) throw new OpsError("只能检测本轮图文包内的图片");
    return store.scan(input.assetId);
  }

  async manage(input: ToolInputs["manage_packs_and_licenses"], toolSignal?: AbortSignal): Promise<Artifact> {
    const { action, sessionId, source, instruction } = this.options;
    this.signal(toolSignal).throwIfAborted();
    if (input.action === "preview") {
      if (!input.patch || !["records", "publish", "chat"].includes(action) || this.previews >= 2) {
        throw new OpsError("请在台账中明确本次变更的范围和目标");
      }
      if (input.patch.kind === "pack" && input.patch.status === "PUBLISHED") {
        const url = externalPostUrl(instruction);
        if (!["publish", "chat"].includes(action) || !source || !url) throw new OpsError("请选定图文包，输入已发布帖子的链接");
        input = { action: "preview", filters: { packIds: [source.id] },
          patch: { kind: "pack", status: "PUBLISHED", externalPostUrl: url } };
      } else if (action === "publish") {
        throw new OpsError("当前操作需要生成标记已发布的预览");
      } else if (!Object.keys(input.filters).length && !/所有|全部|\ball\b/i.test(instruction)) {
        throw new OpsError("请说明要变更的作品、图文包或当前状态");
      }
      const patch = input.patch;
      if (!patch) throw new OpsError("无法生成变更预览");
      const preview = await store.preview(sessionId, input.filters, patch);
      ++this.previews;
      this.artifact(preview);
      return preview;
    }
    let result: Artifact;
    if (input.action === "insights") {
      const packs = await store.list(input.filters);
      result = { kind: "insights", packs, recommendation: recommendation(packs) };
    } else {
      const [packs, licenses] = await Promise.all([store.list(input.filters), store.listLicenses(input.filters)]);
      result = { kind: "records", packs, licenses };
    }
    this.recordsShown ||= result.kind === "records";
    this.insightsShown ||= result.kind === "insights";
    this.artifact(result);
    return result;
  }

  async settle() {
    return this.checks && waitWithSignal(this.checks, this.options.signal);
  }

  async finish() {
    const problem = await this.settle();
    if (problem) throw problem;
    const { action } = this.options;
    if ((this.creativeAttempted || ["pack", "edit", "polish"].includes(action)) && !this.ready) {
      throw new OpsError(this.lastFailure ?? "当前对话尚未生成图文草稿");
    }
    if (action === "publish" && !this.previews) {
      throw new OpsError(this.lastFailure ?? "未生成发布登记预览");
    }
    if (action === "insights" && !this.insightsShown) {
      throw new OpsError(this.lastFailure ?? "未找到可用于复盘的记录");
    }
    if (action === "records" && !this.recordsShown && !this.previews) {
      throw new OpsError(this.lastFailure ?? "未生成台账或变更预览");
    }
  }
}
