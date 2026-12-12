import { z } from "zod";
import { copyrightStatuses, licenseStatuses } from "../../contracts/ops-types";

export class OpsError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "OpsError";
  }
}

export const uuid = z.uuid().transform((value) => value.toLowerCase());
export const slug = z.string().max(160).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const text = (max: number) => z.string().trim().min(1).max(max).refine((value) => !value.includes("\0"));
export const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());
export const httpUrl = text(8192).refine((value) => {
  if (!/^https?:\/\//i.test(value) || /[\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
});

export const channels = z.enum(["xiaohongshu", "bilibili", "community", "tieba"]);
export const licenseStatus = z.enum(licenseStatuses);
export const copyrightStatus = z.enum(copyrightStatuses);
const packStatus = z.enum(["DRAFT", "APPROVED", "PUBLISHED", "ARCHIVED"]);

export const packFilters = z.strictObject({
  packIds: z.array(uuid).max(500).optional(),
  workSlug: slug.optional(),
  status: packStatus.optional(),
  licenseStatus: licenseStatus.optional(),
  copyrightStatus: copyrightStatus.optional(),
  channel: channels.optional(),
  minRate: z.number().min(0).max(1).optional(),
  search: text(300).optional(),
});

export const patch = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("license"),
    licenseStatus,
    legalTicketNo: text(160).optional(),
    authorizedEdition: text(600).optional(),
    licensorName: text(240).optional(),
    validUntil: instant.optional(),
  }),
  z.strictObject({
    kind: z.literal("pack"),
    status: packStatus.exclude(["DRAFT"]),
    externalPostUrl: httpUrl.optional(),
  }),
]).refine((value) => value.kind !== "pack" || !value.externalPostUrl || value.status === "PUBLISHED");

export const approvalRequest = z.strictObject({ previewId: uuid, sessionId: uuid });
export const previewRequest = z.strictObject({ sessionId: uuid, filters: packFilters, patch });

const counter = z.number().int().min(0).max(2_147_483_647);
export const metricsUpdate = z.strictObject({
  utmContent: uuid,
  syncedAt: instant,
  clicks: counter,
  guestTurn1Users: counter,
  guestTurn2Users: counter,
  registeredUsers: counter,
}).refine((row) => row.clicks >= row.guestTurn1Users
  && row.guestTurn1Users >= row.guestTurn2Users
  && row.guestTurn2Users >= row.registeredUsers);

export const metricsRequest = z.strictObject({ rows: z.array(metricsUpdate).max(500) })
  .refine(({ rows }) => new Set(rows.map((row) => row.utmContent)).size === rows.length);

const terminalReceipt = {
  status: copyrightStatus.exclude(["PENDING"]),
  score: z.number().min(0).max(100).optional(),
  report: z.record(z.string(), z.unknown())
    .refine((report) => {
      try {
        return Buffer.byteLength(JSON.stringify(report)) <= 16_384;
      } catch {
        return false;
      }
    }).optional(),
};
export const engineReceipt = z.strictObject(terminalReceipt);
export const callbackReceipt = z.strictObject({ scanId: uuid, assetId: uuid.optional(), ...terminalReceipt });

export function parseOps<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OpsError(400, "请求参数无效");
  return parsed.data;
}
