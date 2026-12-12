import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright-core";

let linuxBrowser: Promise<string> | undefined;

/** The renderer and the smoke test share a browser binary, never a browser profile. */
export async function launchBrowser(): Promise<Browser> {
  let executablePath = process.env.CHROMIUM_PATH;
  if (!executablePath && process.platform === "linux" && process.arch === "x64") {
    linuxBrowser ??= import("@sparticuz/chromium").then(({ default: headless }) => headless.executablePath());
    executablePath = await linuxBrowser;
  }
  executablePath ||= [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome", "/usr/bin/chromium", chromium.executablePath(),
  ].find(existsSync);
  if (!executablePath) throw Error("请通过 CHROMIUM_PATH 指定 Chrome 或 Chromium 路径");
  return chromium.launch({ executablePath, headless: true, args: ["--disable-dev-shm-usage"] });
}
