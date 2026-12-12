import type { OpsStore } from "../../contracts/ops-types";
import { readJson } from "./http";
import { OpsError } from "./validation";

export const databaseBridgeUrl = "http://folio-db.internal/";
export const databaseBridgeBodyLimit = 32 * 1024 * 1024;

function unavailable(): OpsError {
  return new OpsError(503, "数据库暂不可用");
}

async function call<Method extends keyof OpsStore>(
  method: Method,
  ...args: Parameters<OpsStore[Method]>
): Promise<Awaited<ReturnType<OpsStore[Method]>>> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(databaseBridgeUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, args }),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    body = await readJson(response, databaseBridgeBodyLimit);
  } catch {
    throw unavailable();
  }
  if (response.ok && body && typeof body === "object" && "result" in body) {
    return body.result as Awaited<ReturnType<OpsStore[Method]>>;
  }
  if (response.status >= 400 && response.status < 600 && body && typeof body === "object"
    && "error" in body && typeof body.error === "string") {
    throw new OpsError(response.status, body.error);
  }
  throw unavailable();
}

export const remoteStore: OpsStore = {
  list: (filters) => filters === undefined ? call("list") : call("list", filters),
  get: (id) => call("get", id),
  saveDraft: (pack) => call("saveDraft", pack),
  update: (changes) => call("update", changes),
  async metrics(rows, ignoreStale) {
    await (ignoreStale === undefined ? call("metrics", rows) : call("metrics", rows, ignoreStale));
  },
  acquireSession: (sessionId, resume) => call("acquireSession", sessionId, resume),
  async finishSession(sessionId, lease, entries) {
    await (entries === undefined ? call("finishSession", sessionId, lease) : call("finishSession", sessionId, lease, entries));
  },
};
