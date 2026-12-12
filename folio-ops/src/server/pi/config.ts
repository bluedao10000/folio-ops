import { resolve } from "node:path";
import type { Provider } from "../../contracts/ops-types";

export class OpsError extends Error {}

export const isDemo = () => process.env.OPS_DEMO === "1";

export const appRoot = () => process.cwd();

export function sessionRoot() {
  return resolve(process.env.OPS_DATA_DIR ?? ".ops-data", isDemo() ? "pi-demo" : "pi");
}

export const piProviders = { gemini: "google", openai: "openai" } as const;

export function modelNames(): Record<Provider, string> {
  return {
    gemini: process.env.OPS_GEMINI_MODEL?.trim() || "gemini-3.1-pro-preview",
    openai: process.env.OPS_OPENAI_MODEL?.trim() || "gpt-5",
  };
}

export function imageModel(provider: Provider) {
  return provider === "gemini"
    ? process.env.OPS_GEMINI_IMAGE_MODEL?.trim() || "gemini-nano-banana-3"
    : process.env.OPS_OPENAI_IMAGE_MODEL?.trim() || "gpt-image-2";
}

export function apiKey(provider: Provider) {
  return provider === "gemini"
    ? process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
    : process.env.OPENAI_API_KEY?.trim();
}

export function httpUrl(value: string) {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {
    // The caller reports a source-specific error.
  }
  return undefined;
}

export function configuredUrl(value: string | undefined, label: string) {
  const url = value && httpUrl(value);
  if (!url) throw new OpsError(`请配置有效的 ${label} 地址`);
  return url;
}

export function publicError(error: unknown, fallback: string) {
  return error instanceof OpsError ? error.message : fallback;
}

export function upstreamSignal(signal: AbortSignal, timeout: number) {
  return AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
}

/** Allow a disconnected listener to leave shared work without canceling other consumers. */
export async function waitWithSignal<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort: (() => void) | undefined;
  const canceled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([task, canceled]);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}

export async function boundedJson(response: Response, limit: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing response body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Response limit exceeded");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
