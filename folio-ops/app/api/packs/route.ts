import { store } from "@/src/server/db";
import { errorResponse, readJson } from "@/src/server/db/http";
import { packChangesRequest, parseOps } from "@/src/server/db/validation";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const { changes } = parseOps(packChangesRequest, await readJson(request, 16 * 1024 * 1024));
    return Response.json({ packs: await store.update(changes) });
  } catch (error) {
    return errorResponse(error);
  }
}
