import { defineTool, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { z } from "zod";
import type { ToolInputs, ToolName, ToolOutputs } from "../../contracts/ops-types";
import type { CampaignTurn } from "./campaign";
import { OpsError } from "./config";
import { toolInputs } from "./validation";

export const toolLabels: Record<ToolName, string> = {
  folio_get_episode_hooks: "读取当集剧情",
  generate_creative_meme: "生成图 1",
  edit_creative_meme: "修订图 1",
  render_slide2_chat: "试演并渲染图 2",
  run_copyright_engine: "获取图片检测回执",
  manage_packs_and_licenses: "查询台账或预览变更",
};

export const toolNames = Object.keys(toolLabels) as ToolName[];

export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(toolLabels, name);
}

function modelResult(output: ToolOutputs[ToolName]) {
  if ("kind" in output && (output.kind === "records" || output.kind === "insights")) {
    const { packs } = output;
    const licenses = output.kind === "records" ? output.licenses ?? [] : undefined;
    return {
      kind: output.kind, count: packs.length,
      ...(output.kind === "insights" && { recommendation: output.recommendation }),
      ...(licenses && {
        licenseCount: licenses.length,
        licenses: licenses.slice(0, 20).map(({ workSlug, workTitle, licenseStatus, version, validUntil, authorizedEdition }) =>
          ({ workSlug, workTitle, licenseStatus, version, validUntil, authorizedEdition })),
      }),
      packs: packs.slice(0, 20).map(({ id, title, workSlug, status, license, link }) => ({
        id, title, workSlug, status, licenseStatus: license.licenseStatus, channel: link.channel,
        clicks: link.clicks, guestTurn1Users: link.guestTurn1Users, guestTurn2Users: link.guestTurn2Users,
        registeredUsers: link.registeredUsers, syncedAt: link.syncedAt,
      })),
    };
  }
  if ("kind" in output && output.kind === "diff_preview") {
    return { kind: output.kind, count: output.rows.length, expiresAt: output.expiresAt };
  }
  if ("assets" in output) {
    return { id: output.id, title: output.title, status: output.status, link: output.link.targetUrl };
  }
  if ("mock" in output) {
    return { assetId: output.assetId, status: output.status, score: output.score, mock: output.mock };
  }
  return output;
}

function businessTool<K extends ToolName>(
  turn: CampaignTurn,
  name: K,
  description: string,
  execute: (input: ToolInputs[K], signal?: AbortSignal) => Promise<ToolOutputs[K]>,
) {
  const { $schema: _schema, ...jsonSchema } = z.toJSONSchema(toolInputs[name], { target: "draft-07", io: "input" });
  return defineTool({
    name, label: toolLabels[name], description,
    parameters: Type.Unsafe<ToolInputs[K]>(jsonSchema),
    async execute(_id, rawInput, signal) {
      try {
        turn.options.signal.throwIfAborted();
        const parsed = toolInputs[name].safeParse(rawInput);
        if (!parsed.success) throw new OpsError("工具参数无效，请检查范围和必填字段");
        const result = await execute(parsed.data as ToolInputs[K], signal);
        const details = modelResult(result);
        return { details, content: [{ type: "text", text: JSON.stringify(details) }] };
      } catch (error) {
        throw new Error(turn.failed(error));
      }
    },
  });
}

export const folioOpsExtension = (turn: CampaignTurn): ExtensionFactory => pi => {
  pi.registerTool(businessTool(turn, "folio_get_episode_hooks",
    "从 Folio 当集公开投影读取人物、剧情钩子、冲突、开场问题。用真实的作品和章节标识。",
    (input, signal) => turn.getHooks(input, signal)));
  pi.registerTool(businessTool(turn, "generate_creative_meme",
    "按编辑本轮已选生态生成 3:4 海报。先读取剧情，提供完整画面提示词，再调用 render_slide2_chat 保存可查看草稿。referenceImages 只能填写当前载入图文包的封面资产 UUID。",
    (input, signal) => turn.generate(input, signal)));
  pi.registerTool(businessTool(turn, "edit_creative_meme",
    "使用编辑本轮已选生态编辑当前图文包的封面图片，并保存为派生草稿。assetId 必须是当前包图 1 的 UUID。",
    (input, signal) => turn.edit(input, signal)));
  pi.registerTool(businessTool(turn, "render_slide2_chat",
    "把新生成的海报、真实角色试聊截图、配文标题和正文、追踪深链保存为一份草稿。使用已读取的角色。",
    (input, signal) => turn.render(input, signal)));
  pi.registerTool(businessTool(turn, "run_copyright_engine",
    "请求本轮生产或已选图文包的独立图片检测，返回当前回执。新草稿会自动提交检测。",
    (input, signal) => turn.scan(input, signal)));
  pi.registerTool(businessTool(turn, "manage_packs_and_licenses",
    "query 按条件查询资产与授权；insights 以已同步数据查询漏斗；preview 为编辑提出的变更生成待确认预览。筛选条件用结构化字段，全部记录用 {}。",
    (input, signal) => turn.manage(input, signal)));
};
