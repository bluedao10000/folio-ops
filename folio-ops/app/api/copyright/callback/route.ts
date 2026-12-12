import { acceptCopyrightCallback } from "@/src/server/db";
import { errorResponse, readJson, requireBearer } from "@/src/server/db/http";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    requireBearer(request, process.env.COPYRIGHT_ENGINE_TOKEN);
    return Response.json(await acceptCopyrightCallback(await readJson(request)));
  } catch (error) {
    return errorResponse(error);
  }
}
