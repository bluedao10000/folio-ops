// Run from a fresh clone with Node 24 and npm 11. No global project tools needed.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("./folio-ops/", import.meta.url)));
function npm(...args) {
  const run = spawnSync("npm", args, { stdio: "inherit", shell: process.platform === "win32" });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status ?? 1);
}
if (!existsSync("node_modules/.bin/tsx")) npm("ci", "--no-fund", "--no-audit");
npm("run", "demo");
