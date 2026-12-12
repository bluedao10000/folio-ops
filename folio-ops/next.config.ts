import type { NextConfig } from "next";
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["@earendil-works/pi-coding-agent", "@earendil-works/pi-ai", "playwright-core", "@sparticuz/chromium", "sharp", "pg", "typebox"],
  experimental: { cpus: 2 },
};
export default config;
