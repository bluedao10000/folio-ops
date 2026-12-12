import { store } from "@/src/server/db";
import { errorResponse, readJson } from "@/src/server/db/http";
import { approvalRequest, parseOps } from "@/src/server/db/validation";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const input = parseOps(approvalRequest, await readJson(request));
    return Response.json({ packs: await store.confirm(input) });
  } catch (error) {
    return errorResponse(error);
  }
}
