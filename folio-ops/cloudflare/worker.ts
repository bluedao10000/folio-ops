import { Container } from "@cloudflare/containers";
import { handleDatabase } from "../src/server/db/binding";
import { databaseHost, handleEdge, runMetricsCron, type EdgeEnvironment } from "./edge";

export { ContainerProxy } from "@cloudflare/containers";

const containerBindings = [
  "CF_ACCESS_TEAM_DOMAIN", "CF_ACCESS_AUD", "OPS_ACCESS_TOKEN", "OPS_ORIGIN",
  "OPENAI_API_KEY", "OPS_OPENAI_MODEL", "OPS_OPENAI_IMAGE_MODEL",
  "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPS_GEMINI_MODEL", "OPS_GEMINI_IMAGE_MODEL",
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME",
  "PLAYER_ORIGIN", "PLAYER_METRICS_URL", "PLAYER_METRICS_TOKEN", "METRICS_TOKEN", "CRON_SECRET",
  "CONTENT_API_URL", "CONTENT_ROLEPLAY_TOKEN", "CONTENT_RELEASE_DATABASE_URL",
  "FOLIO_PREVIEW_URL", "FOLIO_PREVIEW_TOKEN",
] as const;

type Env = EdgeEnvironment & Partial<Record<(typeof containerBindings)[number], string>> & {
  OPS_CONTAINER: DurableObjectNamespace<FolioOpsContainer>;
  HYPERDRIVE: Hyperdrive;
};

export class FolioOpsContainer extends Container<Env> {
  defaultPort = 3000;
  sleepAfter = "10m";

  static {
    // Register through the base class setter so ContainerProxy can resolve this handler.
    this.outboundByHost = {
      [databaseHost]: (request: Request, env: Env) => handleDatabase(request, env.HYPERDRIVE.connectionString),
    };
  }

  envVars = Object.fromEntries([
    ["OPS_DB_BRIDGE", "1"],
    ...containerBindings.flatMap((name) => {
      const value = this.env[name];
      return typeof value === "string" && value.length > 0 ? [[name, value]] : [];
    }),
  ]);
}

function forward(env: Env, request: Request, slot: number): Promise<Response> {
  return env.OPS_CONTAINER.getByName("folio-ops-" + slot).fetch(request);
}

export default {
  fetch(request, env) {
    return handleEdge(request, env, (proxied, slot) => forward(env, proxied, slot));
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runMetricsCron(env, (request, slot) => forward(env, request, slot)));
  },
} satisfies ExportedHandler<Env>;
