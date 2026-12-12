/** One long-running Next.js process. No scheduled work during builds or in the Edge runtime. */
import { resumeCopyrightScans, syncPlayerMetrics } from "./db";

export function registerNode() {
  if (!process.env.DATABASE_URL ||
      process.env.NEXT_PHASE === "phase-production-build") return;
  const state = globalThis as typeof globalThis & { folioWorkers?: boolean };
  if (state.folioWorkers) return;
  state.folioWorkers = true;
  function schedule(name: string, periodMs: number, run: () => Promise<unknown>) {
    async function tick() {
      try { await run(); }
      catch { console.warn("Folio Ops · " + name + " 暂不可用，下一周期重试"); }
      finally { setTimeout(tick, periodMs).unref(); }
    }
    void tick();
  }
  schedule("待检图片恢复", 60_000, resumeCopyrightScans);
  if (process.env.PLAYER_METRICS_URL && process.env.OPS_DEMO !== "1") {
    schedule("试聊汇总同步", 300_000, syncPlayerMetrics);
  }
}
