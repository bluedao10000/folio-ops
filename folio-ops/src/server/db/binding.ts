import { z } from "zod";
import type { OpsStore } from "../../contracts/ops-types";
import { databaseBridgeBodyLimit, databaseBridgeUrl } from "./bridge";
import { errorResponse, readJson } from "./http";
import { localStore } from "./local-store";
import { withDatabase } from "./postgres";
import { parseOps } from "./validation";

const record = z.record(z.string(), z.unknown());
const argsByMethod = {
  list: z.union([z.tuple([]), z.tuple([record])]),
  get: z.tuple([z.string()]),
  saveDraft: z.tuple([record]),
  update: z.tuple([z.array(record)]),
  metrics: z.union([z.tuple([z.array(record)]), z.tuple([z.array(record), z.boolean()])]),
  acquireSession: z.tuple([z.string(), z.boolean()]),
  finishSession: z.union([
    z.tuple([z.string(), z.string()]),
    z.tuple([z.string(), z.string(), z.string()]),
  ]),
} satisfies Record<keyof OpsStore, z.ZodType>;

const rpcRequest = z.strictObject({ method: z.enum(Object.keys(argsByMethod) as (keyof OpsStore)[]), args: z.array(z.unknown()) });

export async function handleDatabase(request: Request, connectionString: string): Promise<Response> {
  if (request.url !== databaseBridgeUrl || request.method !== "POST") {
    return new Response(null, { status: 404 });
  }
  try {
    const { method, args } = parseOps(rpcRequest, await readJson(request, databaseBridgeBodyLimit));
    // The tuple schemas check the wire shape. Each store operation validates its own domain values.
    const operation = localStore[method] as (...params: unknown[]) => Promise<unknown>;
    const validated = parseOps(argsByMethod[method] as z.ZodType<unknown[]>, args);
    const result = await withDatabase(connectionString, () => operation(...validated));
    return Response.json({ result: result ?? null }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const response = errorResponse(error);
    response.headers.set("cache-control", "no-store");
    return response;
  }
}
