import { discoveryCronEnabled } from "@/src/server/access";
import { errorResponse, requireBearer } from "@/src/server/db/http";
import { runDiscovery } from "@/src/server/discovery";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    requireBearer(request, process.env.CRON_SECRET);
  } catch (error) {
    return errorResponse(error);
  }

  if (!discoveryCronEnabled(process.env.OPS_DISCOVERY_MODE)) {
    return Response.json({ error: "新番发现未启用" }, { status: 503 });
  }

  try {
    await runDiscovery();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "新番发现暂时无法运行" }, { status: 503 });
  }
}
