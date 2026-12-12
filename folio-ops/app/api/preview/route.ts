import { store } from "@/src/server/db";
import { errorResponse, readJson } from "@/src/server/db/http";
import { parseOps, previewRequest } from "@/src/server/db/validation";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const { sessionId, filters, patch } = parseOps(previewRequest, await readJson(request));
    return Response.json(await store.preview(sessionId, filters, patch));
  } catch (error) {
    return errorResponse(error);
  }
}
