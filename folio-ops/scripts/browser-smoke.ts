/** Exercise a production Next build with a real Postgres cluster and no external credentials. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Page } from "playwright-core";
import type { Brief, OpsEvent } from "../src/contracts/ops-types";
import { launchBrowser } from "../src/server/browser";
import { freePort, startPostgres } from "./postgres";
import { isolateDemo } from "./demo-env";

const root = await mkdtemp(join(tmpdir(), "folio-browser-"));
const db = await startPostgres(root);
isolateDemo(root, db.url);
const port = await freePort();
const origin = "http://127.0.0.1:" + port;
const password = randomBytes(24).toString("hex");
process.env.OPS_ACCESS_TOKEN = password;
process.env.METRICS_TOKEN = randomBytes(24).toString("hex");
const { migrate, pool } = await import("../src/server/db/postgres");
const artifacts = ".local/browser";
await mkdir(artifacts, { recursive: true });

declare global { interface Window { chatBodies: Promise<string>[] } }

async function exercise(page: Page) {
  // Chromium omits SSE bodies from its network inspector. Read a clone of the real stream in the page.
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const bodies: Promise<string>[] = window.chatBodies = [];
    window.fetch = async (...args) => {
      const response = await nativeFetch(...args);
      if (response.url === location.origin + "/api/chat") bodies.push(response.clone().text());
      return response;
    };
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(20_000);
  const get = (id: string) => page.locator('[data-testid="' + id + '"]:visible').first();
  async function capture(name: string) {
    await page.waitForTimeout(name === "insights" ? 900 : 300);
    console.info("Verified view", name);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " overflows");
    await page.screenshot({ path: join(artifacts, name + ".png") });
  }
  async function readBrief(): Promise<Brief> {
    const response = await page.request.get(origin + "/api/brief");
    assert.equal(response.status(), 200);
    return response.json();
  }
  async function send(text: string) {
    await get("prompt-input").fill(text);
    return chatAction(() => get("prompt-send").click());
  }
  async function chatAction(trigger: () => Promise<void>) {
    const response = page.waitForResponse(r => r.url() === origin + "/api/chat");
    await trigger();
    const output = await response;
    assert.equal(output.status(), 200);
    assert.match(output.headers()["content-type"], /^text\/event-stream/);
    await page.waitForFunction(() => window.chatBodies.length > 0);
    const raw = await page.evaluate(() => window.chatBodies.shift()!);
    const events = raw.split(/\r?\n/).filter(line => line.startsWith("data:"))
      .map(line => JSON.parse(line.slice(5)) as OpsEvent);
    assert.deepEqual(events.filter(e => e.type === "error"), []);
    assert.equal(events[0]?.type, "session");
    assert.equal(events.at(-1)?.type, "done");
    assert.equal(events.filter(e => e.type === "done").length, 1);
    assert(events.some(e => e.type === "text_delta"));
    await get("prompt-send").waitFor();
    return events;
  }
  async function confirm() {
    const response = page.waitForResponse(r => r.url() === origin + "/api/approve");
    await get("confirm-preview").click();
    assert.equal((await response).status(), 200);
  }
  await page.goto(origin);
  const crossSite = await page.request.post(origin + "/api/approve", { data: {}, headers: { Origin: "https://example.org" } });
  assert.equal(crossSite.status(), 403);
  await get("brief-episode").waitFor();
  const before = await readBrief();
  assert(before.demo && before.episodes.length > 0);
  assert.match(await page.locator(".ops-brief-funnel").innerText(), /118/);
  assert.match(await get("provider-openai").innerText(), /OpenAI · GPT-Image 2/);
  assert.match(await get("provider-gemini").innerText(), /Gemini · Nano Banana 3/);
  await capture("morning");
  await get("theme-toggle").click();
  assert(await page.locator("html.dark").count());
  await capture("morning-dark");
  await get("theme-toggle").click();
  // A work on the weekly schedule can be licensed before the first creative exists.
  const work = "kusuriya-s3-2026";
  assert(!before.packs.some(p => p.workSlug === work));
  await get("mode-assets").click();
  const preflight = await send("/assets 将药屋少女的呢喃的授权更新为洽谈中，工单号 LG-2026-018");
  assert(preflight.some(e => e.type === "artifact" && e.artifact.kind === "diff_preview"
    && e.artifact.rows.some(row => row.id === work && row.version === 0)));
  assert(!(await readBrief()).licenses.some(l => l.workSlug === work));
  await capture("license-preview");
  await confirm();
  const licenseOnly = get("license-row-" + work);
  await licenseOnly.waitFor();
  assert.match(await licenseOnly.innerText(), /LG-2026-018/);
  const approved = await readBrief();
  assert(!approved.packs.some(p => p.workSlug === work));
  assert.equal(approved.licenses.find(l => l.workSlug === work)?.version, 1);
  await capture("license-only");
  await get("mode-morning").click();
  await get("prompt-input").fill("@");
  await page.getByRole("option", { name: /猫猫/ }).first().click();
  await get("provider-openai").click();
  const created = await send("画一张夜宴海报，提升开聊转化率");
  assert(created.some(e => e.type === "tool" && e.tool === "generate_creative_meme" && e.phase === "end"));
  const session = created.find(e => e.type === "session");
  assert.equal(session?.provider, "openai");
  await get("pack-canvas").waitFor();
  const [pack] = (await readBrief()).packs;
  assert.equal(pack.status, "DRAFT");
  assert.equal(pack.selectedProvider, "openai");
  assert.equal(pack.license.legalTicketNo, "LG-2026-018");
  assert.equal(pack.license.licenseStatus, "NEGOTIATING");
  assert.equal(pack.piSessionId, session?.sessionId);
  const link = new URL(pack.link.targetUrl);
  assert.equal(link.pathname, "/work/" + pack.workSlug);
  assert.equal(link.searchParams.get("explore"), "1");
  assert.equal(link.searchParams.get("chapter"), pack.chapterSlug);
  assert.equal(link.searchParams.get("prompt"), pack.hookPrompt);
  assert.equal(link.searchParams.get("utm_content"), pack.id);
  assert.equal(link.searchParams.get("utm_source"), pack.link.channel);
  assert.equal(link.searchParams.get("utm_campaign"), pack.link.utmCampaign);
  for (const image of pack.assets.filter(a => a.mediaUrl)) {
    assert.equal(image.copyright?.status, "PASS");
    const bytes = await (await page.request.get(origin + image.mediaUrl)).body();
    const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
    assert.equal(w * 4, h * 3);
    if (image.slot === "slide_2_chat") assert.deepEqual([w, h], [1080, 1440]);
  }
  await capture("studio");
  await confirm();
  assert.equal((await readBrief()).packs[0].status, "APPROVED");
  const downloaded = page.waitForEvent("download");
  await get("export-pack").click();
  const file = await downloaded;
  assert.match(file.suggestedFilename(), /\.zip$/);
  const zip = await readFile(await file.path());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 4);
  for (const name of ["01-引流梗图.png", "02-站内试聊.png", "发布文案.txt", "试聊链接.txt", pack.link.targetUrl]) {
    assert(zip.includes(Buffer.from(name)));
  }
  await get("mode-assets").click();
  await get("records-table").waitFor();
  await get("provider-gemini").click();
  const proposed = await send("/assets 将药屋少女的呢喃的发行方授权更新为合同签署中，工单号 LG-2026-019");
  const second = proposed.find(e => e.type === "session");
  assert.equal(second?.provider, "gemini");
  assert.equal(second?.sessionId, session?.sessionId);
  assert(proposed.some(e => e.type === "artifact" && e.artifact.kind === "diff_preview"));
  assert.equal((await readBrief()).packs[0].license.version, 1);
  await capture("assets");
  await confirm();
  const updated = (await readBrief()).packs[0];
  assert.equal(updated.license.version, 2);
  assert.equal(updated.license.licenseStatus, "CONTRACTING");
  const row = { utmContent: pack.id, syncedAt: new Date().toISOString(), clicks: 120, guestTurn1Users: 72, guestTurn2Users: 48, registeredUsers: 12 };
  const metrics = await fetch(origin + "/api/metrics", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.METRICS_TOKEN },
    body: JSON.stringify({ rows: [row] }),
  });
  assert(metrics.ok);
  assert.equal((await readBrief()).packs[0].link.guestTurn2Users, 48);
  await get("mode-insights").click();
  await send("/funnel");
  await get("insights").waitFor();
  await capture("insights");
  await get("mode-studio").click();
  const body = page.locator(".ops-copy-text").first();
  await body.evaluate(node => {
    const range = new Range();
    range.selectNodeContents(node);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await chatAction(() => page.getByRole("button", { name: "润色所选文案" }).click());
  await get("confirm-preview").waitFor();
  await get("prompt-send").waitFor();
  const latest = (await readBrief()).packs;
  assert.equal(latest[0].selectedProvider, "gemini");
  assert.notEqual(latest[0].id, pack.id);
  assert.notEqual(latest[0].assets.find(a => a.slot === "social_copy")?.copyBody,
    pack.assets.find(a => a.slot === "social_copy")?.copyBody);
  assert.equal(latest.find(p => p.id === pack.id)?.status, "APPROVED");
  async function cover(pack: Brief["packs"][number]) {
    const path = pack.assets.find(asset => asset.slot === "slide_1_meme")?.mediaUrl;
    assert(path);
    const response = await page.request.get(origin + path);
    assert.equal(response.status(), 200);
    return response.body();
  }
  const edited = await send("把标题字改大一点");
  assert(edited.some(e => e.type === "tool" && e.tool === "edit_creative_meme" && e.phase === "end"));
  let source = (await readBrief()).packs[0];
  assert.notEqual(source.id, latest[0].id);
  assert(!(await cover(source)).equals(await cover(latest[0])));
  for (const provider of ["openai", "gemini"] as const) {
    const rerun = await chatAction(() => get("regenerate-" + provider).click());
    assert(rerun.some(e => e.type === "session" && e.provider === provider && e.sessionId === pack.piSessionId));
    assert(rerun.some(e => e.type === "tool" && e.tool === "generate_creative_meme" && e.phase === "end"));
    const { packs } = await readBrief();
    const next = packs[0];
    assert.equal(next.selectedProvider, provider);
    assert.equal(next.status, "DRAFT");
    assert.equal(next.link.utmContent, next.id);
    assert.notEqual(next.id, source.id);
    assert(!(await cover(next)).equals(await cover(source)), "a regenerated cover should be a new visual variant");
    assert.equal(next.link.channel, source.link.channel);
    assert.equal(next.workSlug, source.workSlug);
    assert.equal(next.chapterSlug, source.chapterSlug);
    assert.equal(next.characterSlug, source.characterSlug);
    assert.equal(next.hookPrompt, source.hookPrompt);
    assert.deepEqual(packs.find(p => p.id === source.id), source);
    assert.equal(await get("provider-" + provider).getAttribute("aria-pressed"), "true");
    source = next;
  }
  await page.setViewportSize({ width: 390, height: 844 });
  async function checkModelLabels() {
    const labels = page.locator(".ops-model-label:visible");
    assert.equal(await labels.count(), 2);
    assert(await labels.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)));
  }
  await checkModelLabels();
  await capture("mobile-studio");
  await page.getByRole("button", { name: "画布", exact: true }).click();
  await get("slide-2").waitFor();
  await checkModelLabels();
  await capture("mobile-canvas");
  await get("mode-insights").click();
  await capture("mobile-insights");
  await get("mode-assets").click();
  await capture("mobile-assets");
  const matrix = page.locator(".ops-records-scroll");
  assert(await matrix.evaluate(el => el.scrollWidth > el.clientWidth));
  await matrix.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  assert(await matrix.evaluate(el => el.scrollLeft > 0));
  await page.getByRole("button", { name: "Pi 对话", exact: true }).click();
  await get("prompt-input").waitFor();
  await page.getByRole("button", { name: "返回矩阵", exact: true }).click();
  await get("mode-morning").click();
  await capture("mobile");
  await page.setViewportSize({ width: 1440, height: 950 });
  await get("mode-studio").click();
  await send("查星际牛仔的授权");
  await get("records-table").waitFor();
  assert.match(await get("records-table").innerText(), /星际牛仔/);
  assert.doesNotMatch(await get("records-table").innerText(), /药屋/);
  assert.deepEqual(errors, []);
}

try {
  await migrate();
  const { installDemoSnapshot } = await import("./demo-snapshot");
  await installDemoSnapshot(db.url);
  const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { stdio: "inherit" });
  const exited = once(next, "exit");
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (next.exitCode !== null) throw Error("Next start failed");
      const res = await fetch(origin + "/api/brief").catch(() => undefined);
      if (res) { assert.equal(res.status, 401); break; }
      await delay(150);
    }
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, httpCredentials: { username: "ops", password, origin } });
      try { await exercise(page); }
      catch (error) {
        await page.screenshot({ path: join(artifacts, "failure.png") });
        throw error;
      }
      console.info("PASS · Next browser / Pi SSE / preview / license diff / metrics");
    } finally { await browser.close(); }
  } finally {
    next.kill("SIGTERM");
    await exited;
  }
} finally {
  await pool.end();
  await db.stop();
  await rm(root, { recursive: true, force: true });
}
