export function isolateDemo(root: string, databaseUrl: string) {
  // Never pass live integrations into a demo, even when Next loads .env.local.
  for (const key of [
    "CONTENT_RELEASE_DATABASE_URL", "CONTENT_API_URL", "CONTENT_ROLEPLAY_TOKEN", "CONTENT_PUBLISH_DATABASE_URL",
    "KNOWLEDGE_CONTENT_BIN", "FOLIO_PREVIEW_URL", "FOLIO_PREVIEW_TOKEN",
    "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME",
    "CF_ACCESS_TEAM_DOMAIN", "CF_ACCESS_AUD", "CRON_SECRET", "OPS_DB_BRIDGE", "OPS_APP_ROOT",
    "METRICS_TOKEN", "PLAYER_METRICS_URL", "PLAYER_METRICS_TOKEN",
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY", "OPS_ACCESS_TOKEN", "OPS_ORIGIN",
    "OPS_GEMINI_MODEL", "OPS_OPENAI_MODEL", "OPS_GEMINI_IMAGE_MODEL", "OPS_OPENAI_IMAGE_MODEL",
  ]) process.env[key] = "";
  Object.assign(process.env, {
    OPS_DEMO: "1", OPS_DATA_DIR: root, DATABASE_URL: databaseUrl,
    PLAYER_ORIGIN: "https://www.codeiy.com", NEXT_TELEMETRY_DISABLED: "1",
  });
}
