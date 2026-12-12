import type { OpsStore } from "../../contracts/ops-types";
import { remoteStore } from "./bridge";
import { readJson } from "./http";
import { localStore } from "./local-store";
import { checkStoredImage, mediaObjectId, objects } from "./objects";
import { parseDraft } from "./packs";
import { httpUrl, metricsRequest, OpsError, parseOps } from "./validation";

export { todayReleases } from "./releases";
export { objects };
export { migrate, pool } from "./postgres";

const persistence = process.env.OPS_DB_BRIDGE === "1" ? remoteStore : localStore;
export const store: OpsStore = {
  ...persistence,
  async saveDraft(pack) {
    const { assets } = parseDraft(pack);
    await Promise.all(assets.filter(({ mediaUrl }) => mediaUrl)
      .map(({ mediaUrl }) => checkStoredImage(mediaObjectId(mediaUrl))));
    return persistence.saveDraft(pack);
  },
};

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
    const { rows } = parseOps(metricsRequest, await readJson(response, 256 * 1024));
    await store.metrics(rows, true);
  } catch {
    throw new OpsError(503, "指标同步暂不可用");
  }
}
