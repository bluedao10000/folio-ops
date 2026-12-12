import type { MetricsUpdate } from "../../contracts/ops-types";
import { readJson } from "./http";
import { inTransaction } from "./postgres";
import { httpUrl, metricsRequest, OpsError, parseOps } from "./validation";

type Snapshot = {
  clicks: number;
  guest_turn1_users: number;
  guest_turn2_users: number;
  registered_users: number;
  synced_at: Date | null;
};

async function applySnapshots(rows: MetricsUpdate[], ignoreStale: boolean): Promise<void> {
  await inTransaction(async (client) => {
    const sorted = [...rows].sort((first, second) => first.utmContent.localeCompare(second.utmContent));
    for (const row of sorted) {
      const { utmContent, syncedAt, clicks, guestTurn1Users, guestTurn2Users, registeredUsers } = row;
      const result = await client.query<Snapshot>(`
        SELECT clicks, guest_turn1_users, guest_turn2_users, registered_users, synced_at
        FROM growth.pack_links WHERE utm_content = $1 FOR UPDATE
      `, [utmContent]);
      const current = result.rows[0];
      if (!current) {
        if (ignoreStale) continue;
        throw new OpsError(404, "追踪链接不存在");
      }
      const incomingTime = new Date(syncedAt).getTime();
      const currentTime = current.synced_at?.getTime() ?? -Infinity;
      const previous = [current.clicks, current.guest_turn1_users, current.guest_turn2_users, current.registered_users];
      const incoming = [clicks, guestTurn1Users, guestTurn2Users, registeredUsers];
      if (incomingTime === currentTime && incoming.every((count, index) => count === previous[index])) continue;
      if (incomingTime <= currentTime || incoming.some((count, index) => count < previous[index])) {
        if (ignoreStale) continue;
        throw new OpsError(409, "指标快照已过期或与当前记录冲突");
      }

      await client.query(`
        UPDATE growth.pack_links SET clicks = $2, guest_turn1_users = $3, guest_turn2_users = $4,
          registered_users = $5, synced_at = $6, updated_at = clock_timestamp()
        WHERE utm_content = $1
      `, [utmContent, clicks, guestTurn1Users, guestTurn2Users, registeredUsers, syncedAt]);
    }
  });
}

export async function metrics(rows: MetricsUpdate[]): Promise<void> {
  await applySnapshots(parseOps(metricsRequest, { rows }).rows, false);
}

export async function syncPlayerMetrics(): Promise<void> {
  const address = process.env.PLAYER_METRICS_URL;
  if (!address) return;
  const token = process.env.PLAYER_METRICS_TOKEN;
  if (!token) throw new OpsError(503, "指标同步服务未配置");
  try {
    const response = await fetch(parseOps(httpUrl, address), {
      headers: { accept: "application/json", authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error();
    }
    const output = await readJson(response, 256 * 1024);
    const parsed = parseOps(metricsRequest, output);
    await applySnapshots(parsed.rows, true);
  } catch {
    throw new OpsError(503, "指标同步暂不可用");
  }
}
