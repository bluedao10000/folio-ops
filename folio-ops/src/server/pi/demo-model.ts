import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createAssistantMessageEventStream, type AssistantMessage, type JsonObject, type TextContent, type ToolCall,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { Episode, ToolInputs, ToolName } from "../../contracts/ops-types";
import { demoLedger, externalPostUrl } from "./actions";
import type { CampaignTurn } from "./campaign";
import { demoEpisodes } from "./fixtures";

type Stream = ModelRuntime["streamSimple"];

function toolCall<K extends ToolName>(name: K, args: ToolInputs[K]): ToolCall {
  return { type: "toolCall", id: `folio_${randomUUID().replaceAll("-", "")}`, name, arguments: args as JsonObject };
}

export function demoEpisode(episode: Episode | undefined, instruction: string) {
  return demoEpisodes.find(item => episode
    ? item.workSlug === episode.workSlug && item.chapterSlug === episode.chapterSlug
    : instruction.includes(item.workSlug) || instruction.includes(item.characterName) || instruction.includes(item.workTitle))
    ?? (episode ? undefined : demoEpisodes[0]);
}

function reply(turn: CampaignTurn, step: number): string | ToolCall {
  const { action, instruction, request, source } = turn.options;
  const ledger = () => demoLedger(instruction, source);
  switch (action) {
    case "pack": {
      const episode = demoEpisode(request.episode, instruction);
      if (!episode) return "这是演示环境，可选剧集见清晨简报。";
      const { workSlug, chapterSlug, characterSlug, question } = episode;
      const cowboy = workSlug === "cowboy-bebop-tv";
      const title = cowboy ? "两个人进门，一双眼睛找退路" : "陆孙越是殷勤，猫猫越不敢动筷";
      const body = cowboy
        ? "卡特琳娜和阿西莫夫一起进了酒吧。他盯着买家，她先去找出口。等到散场，两个人还会一起走吗？到 Folio 时光，找卡特琳娜当面聊两轮。"
        : "猫猫被催着盛装赴西都夜宴，陆孙刚替她换过鱼脍，转眼又问起发簪。外使在这时提起北方的虫灾，席间谁先放下了筷子？到 Folio 时光，找散席后的猫猫当面聊两轮。";
      if (step === 0) return toolCall("folio_get_episode_hooks", { workSlug, chapterSlug });
      if (step === 1) return toolCall("generate_creative_meme", {
        aspectRatio: "3:4",
        prompt: cowboy
          ? '3:4 夜色西部酒馆，倾斜橙红窗框对照深紫窄门，卡特琳娜回头辨认出口，手写粗体大字“两个人进门，一双眼睛找退路”。'
          : '3:4 斜切漫画分镜，猫猫一脸嫌弃地扶住发簪，陆孙含笑端起鱼脍，漆器朱红与烛光冷暖对撞，手写粗体大字“这顿饭不对劲”。',
      });
      if (step === 2) return toolCall("render_slide2_chat", {
        workSlug, chapterSlug, characterSlug, hookPrompt: question, title, copyBody: body,
      });
      return "演示双图包已备好。右侧可查看封面、角色试聊和配文。";
    }
    case "edit": {
      const image = source?.assets.find(asset => asset.slot === "slide_1_meme");
      return step === 0 && image
        ? toolCall("edit_creative_meme", { assetId: image.id, editInstruction: instruction || "加强封面光影" })
        : "演示封面已修订，更新稿在右侧。";
    }
    case "polish": {
      const selected = request.selection ?? "";
      const copy = source?.assets.find(asset => asset.slot === "social_copy");
      const cowboy = source?.workSlug === "cowboy-bebop-tv";
      if (selected === copy?.copyTitle) {
        return cowboy ? "卡特琳娜一进酒吧，为什么先找出口？" : "陆孙刚开口，猫猫先看谁没动筷";
      }
      if (selected === copy?.copyBody) {
        return cowboy
          ? "阿西莫夫进门就去找买家，卡特琳娜先看了看出口。这笔生意结束后，他们还能一起走吗？上 Folio 时光，找她聊两句。"
          : "陆孙换过鱼脍，又问起猫猫头上的发簪。北方虫灾的话刚落，谁先放下了筷子？上 Folio 时光，找散席后的猫猫聊两句。";
      }
      const ending = selected.trim().match(/[。？！，；、.!?]$/u)?.[0] ?? "";
      return cowboy ? `他盯着买家，她已经在盘算怎么退出酒吧${ending}`
        : `陆孙话音刚落，猫猫先看了看满桌谁没动筷${ending}`;
    }
    case "publish": {
      const url = externalPostUrl(instruction);
      return step === 0 && source && url ? toolCall("manage_packs_and_licenses", {
        action: "preview", filters: { packIds: [source.id] },
        patch: { kind: "pack", status: "PUBLISHED", externalPostUrl: url },
      }) : "发布登记预览已生成，请核对变更。";
    }
    case "records": {
      const { filters, patch } = ledger();
      return step === 0 ? toolCall("manage_packs_and_licenses", {
        action: patch ? "preview" : "query", filters, ...(patch && { patch }),
      }) : patch ? "已生成变更预览，请核对后确认。" : "台账已显示当前筛选结果。";
    }
    case "insights":
      return step === 0 ? toolCall("manage_packs_and_licenses", { action: "insights", filters: ledger().filters })
        : "漏斗使用当前筛选的同步记录，可点开对应图文快照。";
    case "chat": {
      const episode = demoEpisode(request.episode, instruction);
      if (episode && step === 0 && (request.episode || /剧情|钩子|@/u.test(instruction))) {
        return toolCall("folio_get_episode_hooks", { workSlug: episode.workSlug, chapterSlug: episode.chapterSlug });
      }
      return "当前为演示。可以从清晨简报选一集制作双图，也可以查询资产台账或查看漏斗。";
    }
  }
}

export function fixtureStream(turn: CampaignTurn): Stream {
  let step = 0;
  return (model, context, options) => {
    const stream = createAssistantMessageEventStream();
    const message: AssistantMessage = {
      role: "assistant", provider: model.provider, model: model.id, api: model.api, content: [],
      stopReason: "pending", timestamp: Date.now(),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    const signal = options?.signal ?? turn.options.signal;
    async function produce() {
      signal.throwIfAborted();
      stream.push({ type: "start", partial: message });
      const last = context.messages.at(-1);
      const result = last?.role === "toolResult" && last.isError
        ? "这一步未完成，请查看工具结果。"
        : reply(turn, step++);
      if (typeof result === "string") {
        const text: TextContent = { type: "text", text: "" };
        message.content.push(text);
        stream.push({ type: "text_start", contentIndex: 0, partial: message });
        for (const delta of result.match(/.{1,13}/gu) ?? []) {
          await sleep(10, undefined, { signal });
          text.text += delta;
          stream.push({ type: "text_delta", contentIndex: 0, delta, partial: message });
        }
        stream.push({ type: "text_end", contentIndex: 0, content: result, partial: message });
        stream.push({ type: "done", reason: "stop", message: { ...message, stopReason: "stop" } });
      } else {
        message.content.push(result);
        stream.push({ type: "toolcall_start", contentIndex: 0, partial: message });
        stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: result, partial: message });
        stream.push({ type: "done", reason: "toolUse", message: { ...message, stopReason: "toolUse" } });
      }
    }
    void produce().catch(() => {
      const reason = signal.aborted ? "aborted" : "error";
      stream.push({ type: "error", reason, error: { ...message, stopReason: reason } });
    });
    return stream;
  };
}
