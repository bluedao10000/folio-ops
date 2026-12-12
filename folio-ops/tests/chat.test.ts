import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Artifact, ChatRequest, OpsEvent, Pack } from "../src/contracts/ops-types";
import { isolateDemo } from "../scripts/demo-env";
import { startPostgres } from "../scripts/postgres";

test("the Pi SDK stages, revises, approves and measures a two-image pack in demo mode", { timeout: 90_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "folio-ops-chat-"));
  let pg: Awaited<ReturnType<typeof startPostgres>> | undefined;
  let db: typeof import("../src/server/db") | undefined;
  try {
    pg = await startPostgres(join(root, "postgres"));
    isolateDemo(root, pg.url);
    db = await import("../src/server/db");
    await db.migrate();
    const { store, objects } = db;
    const { runChat, getBrief } = await import("../src/server/pi");
    const { POST: approve } = await import("../app/api/approve/route");

    async function chat(input: ChatRequest) {
      const events: OpsEvent[] = [];
      await runChat(input, (event) => events.push(event), AbortSignal.timeout(22_000));
      const [session] = events;
      assert(session?.type === "session");
      assert.equal(session.provider, input.provider);
      assert.equal(session.demo, true);
      if (input.sessionId) assert.equal(session.sessionId, input.sessionId);
      assert.equal(events.at(-1)?.type, "done");
      assert.equal(events.filter((event) => event.type === "done").length, 1);
      assert.deepEqual(events.filter((event) => event.type === "error"), []);
      assert(events.some((event) => event.type === "text_delta" && event.delta.length > 0));
      const artifacts = events.flatMap((event) => event.type === "artifact" ? [event.artifact] : []);
      return { sessionId: session.sessionId, events, artifacts };
    }

    function artifact<K extends Artifact["kind"]>(artifacts: Artifact[], kind: K): Extract<Artifact, { kind: K }> {
      const match = artifacts.findLast((item): item is Extract<Artifact, { kind: K }> => item.kind === kind);
      assert(match, `expected ${kind} artifact`);
      return match;
    }

    function image(pack: Pack, slot: "slide_1_meme" | "slide_2_chat") {
      const asset = pack.assets.find((asset) => asset.slot === slot);
      assert(asset?.mediaUrl);
      return asset;
    }

    async function confirm(artifacts: Artifact[]) {
      const { id: previewId, sessionId } = artifact(artifacts, "diff_preview");
      const response = await approve(new Request("http://localhost/api/approve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ previewId, sessionId }),
      }));
      assert.equal(response.status, 200);
      const { packs } = await response.json() as { packs: Pack[] };
      return packs;
    }

    const initial = await getBrief();
    assert.equal(initial.demo, true);
    assert(initial.episodes.length >= 1);
    assert.equal(initial.packs.length, 0);

    const turn = await chat({ provider: "gemini", mode: "studio", message: "/pack 做一套西都夜宴的小红书双图包" });
    const { sessionId } = turn;
    const finished = turn.events.flatMap((event) => event.type === "tool" && event.phase === "end" ? [event.tool] : []);
    for (const tool of ["folio_get_episode_hooks", "generate_creative_meme", "render_slide2_chat", "run_copyright_engine"] as const) {
      assert(finished.includes(tool), `expected completion of ${tool}`);
    }

    const { pack } = artifact(turn.artifacts, "pack");
    assert.equal(pack.status, "DRAFT");
    assert.equal(pack.piSessionId, sessionId);
    assert.equal(pack.selectedProvider, "gemini");
    assert.equal(pack.assets.length, 3);
    assert.deepEqual(artifact(turn.artifacts, "diff_preview").patch, { kind: "pack", status: "APPROVED" });
    const copy = pack.assets.find((asset) => asset.slot === "social_copy");
    assert(copy?.copyBody && copy.copyTitle);
    assert.equal(copy.copyright, undefined);

    for (const slot of ["slide_1_meme", "slide_2_chat"] as const) {
      const asset = image(pack, slot);
      assert.equal(asset.copyright?.mock, true);
      assert.equal(asset.copyright?.status, "PASS");
      const png = Buffer.from(await objects.get(asset.mediaUrl!.split("/").at(-1)!));
      assert.equal(png.toString("ascii", 12, 16), "IHDR");
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1080, 1440]);
    }

    const link = new URL(pack.link.targetUrl);
    assert.equal(link.pathname, `/work/${pack.workSlug}`);
    assert.equal(link.searchParams.get("prompt"), pack.hookPrompt);
    assert.equal(link.searchParams.get("chapter"), pack.chapterSlug);
    assert.equal(link.searchParams.get("utm_source"), pack.link.channel);
    assert.equal(link.searchParams.get("utm_content"), pack.id);
    assert.equal(link.searchParams.get("explore"), "1");

    assert.equal((await store.get(pack.id))?.status, "DRAFT");
    assert.equal((await confirm(turn.artifacts))[0].status, "APPROVED");

    const revised = await chat({
      sessionId, provider: "openai", mode: "studio", packId: pack.id, message: "/edit 把画面调成冷蓝色",
    });
    const edit = artifact(revised.artifacts, "pack").pack;
    assert.equal(edit.status, "DRAFT");
    assert.equal(edit.selectedProvider, "openai");
    assert.notEqual(edit.id, pack.id);
    assert.equal(edit.link.utmContent, edit.id);
    assert.notEqual(image(edit, "slide_1_meme").mediaUrl, image(pack, "slide_1_meme").mediaUrl);
    assert.equal(image(edit, "slide_2_chat").mediaUrl, image(pack, "slide_2_chat").mediaUrl);
    assert.equal(edit.assets.find((asset) => asset.slot === "social_copy")?.copyBody, copy.copyBody);
    assert.equal((await store.get(pack.id))?.status, "APPROVED");

    const polished = await chat({
      sessionId, provider: "openai", mode: "studio", packId: edit.id, selection: copy.copyBody,
      message: "/edit 让这句更有悬念",
    });
    const polish = artifact(polished.artifacts, "pack").pack;
    assert.notEqual(polish.id, edit.id);
    assert.equal(polish.link.utmContent, polish.id);
    assert.notEqual(polish.assets.find((asset) => asset.slot === "social_copy")?.copyBody, copy.copyBody);
    assert.equal((await store.get(edit.id))?.assets.find((asset) => asset.slot === "social_copy")?.copyBody, copy.copyBody);
    assert.equal(image(polish, "slide_1_meme").mediaUrl, image(edit, "slide_1_meme").mediaUrl);
    assert.equal(image(polish, "slide_2_chat").mediaUrl, image(edit, "slide_2_chat").mediaUrl);

    const license = await chat({ sessionId, provider: "openai", mode: "assets", message: "/assets 将药屋少女的呢喃的授权改为社媒授权" });
    assert.equal(artifact(license.artifacts, "diff_preview").rows.length, 1);
    assert.equal((await store.get(pack.id))?.license.licenseStatus, "UNCONTACTED");
    assert((await confirm(license.artifacts)).every((result) => result.license.licenseStatus === "LICENSED_ORGANIC"));

    const published = await chat({
      sessionId, provider: "openai", mode: "assets", packId: pack.id, message: "/publish https://example.test/post/night-banquet",
    });
    assert.equal((await store.get(pack.id))?.status, "APPROVED");
    assert.equal((await confirm(published.artifacts))[0].status, "PUBLISHED");

    await store.metrics([{
      utmContent: pack.id, syncedAt: new Date().toISOString(),
      clicks: 80, guestTurn1Users: 36, guestTurn2Users: 20, registeredUsers: 5,
    }]);
    const funnel = await chat({ sessionId, provider: "openai", mode: "insights", message: "/funnel", packId: pack.id });
    const insights = artifact(funnel.artifacts, "insights");
    assert.equal(insights.packs.find((result) => result.id === pack.id)?.link.guestTurn1Users, 36);
    assert(insights.recommendation.length > 0);
    assert((await getBrief()).packs.some((result) => result.id === pack.id && result.status === "PUBLISHED"));
    const sessions = await readdir(join(root, "pi-demo"), { recursive: true });
    assert(sessions.some((file) => file.endsWith(".jsonl")));
  } finally {
    try {
      await db?.pool.end();
    } finally {
      try {
        await pg?.stop();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  }
});
