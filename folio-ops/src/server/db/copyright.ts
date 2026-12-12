import type { CopyrightReceipt } from "../../contracts/ops-types";
import { readJson } from "./http";
import { mediaObjectId, objects } from "./objects";
import { pool, requireDatabase } from "./postgres";
import { callbackReceipt, engineReceipt, httpUrl, OpsError, parseOps, uuid } from "./validation";

type ScanRow = {
  id: string;
  media_url: string;
  scan_id: string;
  copyright_status: CopyrightReceipt["status"];
  copyright_score: string | null;
  copyright_report: Record<string, unknown> | null;
  copyright_mock: boolean;
};

type TerminalResult = {
  status: Exclude<CopyrightReceipt["status"], "PENDING">;
  score?: number;
  report?: Record<string, unknown>;
};

const columns = "id, media_url, scan_id, copyright_status, copyright_score, copyright_report, copyright_mock";
const due = "(scan_started_at IS NULL OR scan_started_at < clock_timestamp() - interval '2 minutes')";

function toReceipt(row: ScanRow): CopyrightReceipt {
  return {
    assetId: row.id,
    status: row.copyright_status,
    score: row.copyright_score === null ? undefined : Number(row.copyright_score),
    report: row.copyright_report ?? undefined,
    mock: row.copyright_mock,
  };
}

async function readReceipt(assetId: string): Promise<CopyrightReceipt> {
  const result = await pool.query<ScanRow>(`
    SELECT ${columns} FROM growth.assets WHERE id = $1 AND slot <> 'social_copy'
  `, [assetId]);
  if (!result.rows[0]) throw new OpsError(404, "图片资产不存在");
  return toReceipt(result.rows[0]);
}

async function finishScan(scanId: string, assetId: string | undefined, result: TerminalResult, mock: boolean) {
  const updated = await pool.query<ScanRow>(`
    UPDATE growth.assets SET
      copyright_status = $3, copyright_score = $4, copyright_report = $5::jsonb,
      copyright_mock = $6, checked_at = clock_timestamp()
    WHERE scan_id = $1 AND ($2::uuid IS NULL OR id = $2)
      AND copyright_status = 'PENDING' AND scan_started_at IS NOT NULL AND slot <> 'social_copy'
    RETURNING ${columns}
  `, [scanId, assetId, result.status, result.score, result.report ? JSON.stringify(result.report) : null, mock]);
  return updated.rows[0] ? toReceipt(updated.rows[0]) : null;
}

export async function acceptCopyrightCallback(input: unknown): Promise<CopyrightReceipt> {
  requireDatabase();
  const result = parseOps(callbackReceipt, input);
  const receipt = await finishScan(result.scanId, result.assetId, result, false);
  if (!receipt) throw new OpsError(409, "检测任务不存在或已结束");
  return receipt;
}

async function sendToEngine(row: ScanRow, address: string): Promise<TerminalResult | null> {
  const url = parseOps(httpUrl, address);
  const token = process.env.COPYRIGHT_ENGINE_TOKEN;
  if (!token) throw new OpsError(503, "版权检测服务未配置");
  const callbackUrl = process.env.COPYRIGHT_CALLBACK_URL
    ? parseOps(httpUrl, process.env.COPYRIGHT_CALLBACK_URL)
    : undefined;
  const png = await objects.get(mediaObjectId(row.media_url));
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      assetId: row.id,
      scanId: row.scan_id,
      imageBase64: Buffer.from(png).toString("base64"),
      mimeType: "image/png",
      callbackUrl,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 202) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new OpsError(503, "版权检测服务暂不可用");
  }
  return parseOps(engineReceipt, await readJson(response));
}

export async function scan(assetId: string): Promise<CopyrightReceipt> {
  requireDatabase();
  const id = parseOps(uuid, assetId);
  const address = process.env.COPYRIGHT_ENGINE_URL;
  const mockStatus = process.env.COPYRIGHT_MOCK_STATUS || "PASS";
  if (!address && !["PASS", "REVIEW", "BLOCK"].includes(mockStatus)) {
    throw new OpsError(503, "模拟检测状态配置无效");
  }
  const claimed = await pool.query<ScanRow>(`
    UPDATE growth.assets SET
      scan_id = CASE WHEN copyright_mock THEN gen_random_uuid() ELSE COALESCE(scan_id, gen_random_uuid()) END,
      scan_started_at = clock_timestamp(), copyright_status = 'PENDING',
      checked_at = NULL, copyright_mock = false, copyright_score = NULL, copyright_report = NULL
    WHERE id = $1 AND slot <> 'social_copy'
      AND ((copyright_status = 'PENDING' AND ${due} AND ($2 OR scan_started_at IS NULL))
        OR ($2 AND copyright_mock))
    RETURNING ${columns}
  `, [id, Boolean(address)]);
  const row = claimed.rows[0];
  if (!row) return readReceipt(id);

  if (!address) {
    const result = parseOps(engineReceipt, { status: mockStatus, report: { source: "mock" } });
    return await finishScan(row.scan_id, id, result, true) ?? readReceipt(id);
  }

  let result: TerminalResult | null;
  try {
    result = await sendToEngine(row, address);
  } catch {
    await pool.query(`
      UPDATE growth.assets SET copyright_report = '{"reason":"ENGINE_UNAVAILABLE"}'::jsonb
      WHERE id = $1 AND scan_id = $2 AND copyright_status = 'PENDING'
    `, [id, row.scan_id]);
    return readReceipt(id);
  }
  if (!result) {
    await pool.query(`
      UPDATE growth.assets SET copyright_report = NULL
      WHERE id = $1 AND scan_id = $2 AND copyright_status = 'PENDING'
    `, [id, row.scan_id]);
    return readReceipt(id);
  }
  return await finishScan(row.scan_id, id, result, false) ?? readReceipt(id);
}

export async function resumeCopyrightScans(): Promise<void> {
  requireDatabase();
  const result = await pool.query<{ id: string }>(`
    SELECT id FROM growth.assets
    WHERE slot <> 'social_copy' AND copyright_status = 'PENDING' AND ${due}
      AND ($1 OR scan_started_at IS NULL)
    ORDER BY COALESCE(scan_started_at, created_at), created_at, id
    LIMIT 8
  `, [Boolean(process.env.COPYRIGHT_ENGINE_URL)]);
  await Promise.all(result.rows.map((row) => scan(row.id)));
}
