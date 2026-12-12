import type { ChatRequest, Pack, PackFilters, Patch } from "../../contracts/ops-types";
import { httpUrl, OpsError } from "./config";
import { uuid } from "./validation";

export type Action = "pack" | "edit" | "polish" | "records" | "insights" | "publish" | "chat";

export function operation(request: ChatRequest): { action: Action; instruction: string } {
  const { message, selection, packId, mode } = request;
  const match = /^\/(pack|edit|assets|funnel|publish)(?:\s+|$)/u.exec(message);
  const instruction = match ? message.slice(match[0].length).trim() : message;
  switch (match?.[1]) {
    case "pack": return { action: "pack", instruction };
    case "edit": return { action: selection ? "polish" : "edit", instruction };
    case "assets": return { action: "records", instruction };
    case "funnel": return { action: "insights", instruction };
    case "publish": return { action: "publish", instruction };
  }
  if (selection) return { action: "polish", instruction };
  if (/标记.{0,10}已发布|登记.{0,10}已发布/u.test(message)) return { action: "publish", instruction };
  if (packId && /改图|修图|调色|改.{0,8}(封面|海报|图\s*[一1])|图\s*[一1].{0,10}(改|换|调|加|删)|(?:把|将).{0,12}(画面|海报|封面).{0,10}(调|改)/u.test(message)) {
    return { action: "edit", instruction };
  }
  if (/(?:做|生成|制作|出).{0,28}(?:双图|投递包|宣传包|图文包)/u.test(message)) return { action: "pack", instruction };
  if (mode === "assets" || /台账|查.{0,8}授权|资产列表|批量|授权.{0,8}(改|设|更新)|将.{0,24}(授权|法务).{0,8}(改|设|更新)/u.test(message)) {
    return { action: "records", instruction };
  }
  if (mode === "insights" || /复盘|漏斗|转化率/u.test(message)) return { action: "insights", instruction };
  return { action: "chat", instruction };
}

export function externalPostUrl(instruction: string) {
  const candidate = instruction.match(/https?:\/\/[^\s<>"“”）。，、]+/u)?.[0];
  if (!candidate) return;
  const url = httpUrl(candidate);
  if (url && url.href.length <= 2000) return url.href;
}

export function selectedCopy(source: Pack | undefined, selection: string | undefined) {
  const copy = source?.assets.find(asset => asset.slot === "social_copy");
  if (!copy || !selection) throw new OpsError("请先选中要润色的文案");
  const matches = (["copyBody", "copyTitle"] as const).flatMap(field => {
    const text = copy[field] ?? "";
    const start = text.indexOf(selection);
    if (start === -1) return [];
    const repeated = text.indexOf(selection, start + 1) !== -1;
    return [{ field, text, start, repeated }];
  });
  if (matches.length !== 1 || matches[0].repeated) {
    throw new OpsError("选中文案已变化或有多处相同内容，请重新划选");
  }
  return matches[0];
}

const statusRules = [
  ["LICENSED_COMMERCIAL", /商业.{0,4}(授权|许可)|投流授权|LICENSED_COMMERCIAL/i],
  ["LICENSED_ORGANIC", /社媒.{0,4}(授权|许可)|自然.{0,4}(授权|许可)|LICENSED_ORGANIC/i],
  ["CONTRACTING", /合同签署中|签约中|合同中|CONTRACTING/i],
  ["NEGOTIATING", /洽谈中|接洽中|接洽|NEGOTIATING/i],
  ["UNCONTACTED", /未联系|未接洽|UNCONTACTED/i],
] as const;

function licenseStatus(text: string) {
  if (/未接洽|未联系|UNCONTACTED/i.test(text)) return "UNCONTACTED" as const;
  return statusRules.find(([, pattern]) => pattern.test(text))?.[0];
}

export function demoLedger(instruction: string, source?: Pack) {
  const filters: PackFilters = {};
  const text = instruction.trim();
  const explicitId = text.split(/[\s,，]+/).find(part => uuid.safeParse(part).success);
  if (source || explicitId) filters.packIds = [source?.id ?? explicitId!];
  const target = text.match(/(?:改为|设为|标为|更新为|推进到|调整为|切换为|改成|设成)\s*(.+)/u);
  const scope = target ? text.slice(0, target.index) : text;
  const status = licenseStatus(scope);
  if (status) filters.licenseStatus = status;
  const work = /星际牛仔|cowboy-bebop-tv/i.test(scope) ? "cowboy-bebop-tv"
    : /药屋|西都夜宴|kusuriya-s3-2026/i.test(scope) ? "kusuriya-s3-2026" : undefined;
  if (work) filters.workSlug = work;

  if (/小红书|xiaohongshu/i.test(scope)) filters.channel = "xiaohongshu";
  if (/哔哩哔哩|B站|bilibili/i.test(scope)) filters.channel = "bilibili";
  if (/社群|community/i.test(scope)) filters.channel = "community";
  if (/贴吧|tieba/i.test(scope)) filters.channel = "tieba";

  if (/已定稿|APPROVED/i.test(scope)) filters.status = "APPROVED";
  if (/已发布|PUBLISHED/i.test(scope)) filters.status = "PUBLISHED";
  if (/已归档|ARCHIVED/i.test(scope)) filters.status = "ARCHIVED";
  if (/草稿|DRAFT/i.test(scope)) filters.status = "DRAFT";

  if (/检测.{0,4}通过|\bPASS\b/i.test(scope)) filters.copyrightStatus = "PASS";
  if (/待复核|\bREVIEW\b/i.test(scope)) filters.copyrightStatus = "REVIEW";
  if (/待检测|\bPENDING\b/i.test(scope)) filters.copyrightStatus = "PENDING";
  if (/拦截|\bBLOCK\b/i.test(scope)) filters.copyrightStatus = "BLOCK";

  const rate = scope.match(/(?:开聊率|转化率)\s*(?:大于|至少|超过|不低于|>=|>)\s*(\d+(?:\.\d+)?)\s*%/u);
  if (rate) filters.minRate = Math.min(Number(rate[1]) / 100, 1);

  let patch: Patch | undefined;
  const desiredStatus = target && licenseStatus(target[1]);
  if (desiredStatus) {
    const legalTicketNo = target[1].match(/(?:工单|法务单)(?:号)?[：:\s]+([A-Za-z0-9_-]+)/u)?.[1];
    const authorizedEdition = target[1].match(/授权版本[：:\s]+([^，。；]+)/u)?.[1];
    patch = { kind: "license", licenseStatus: desiredStatus, legalTicketNo, authorizedEdition };
  } else if (/归档/u.test(text) && /(?:改为|设为|批量归档|归档这些|归档此包)/u.test(text)) {
    patch = { kind: "pack", status: "ARCHIVED" };
  }
  if (!patch && !Object.keys(filters).length && scope && !/^(?:全部|所有)?\s*(?:\/?资产|查看|\/?漏斗|复盘|全部|所有)?$/u.test(scope)) {
    filters.search = scope.slice(0, 200);
  }
  return { filters, patch };
}
