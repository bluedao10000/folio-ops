import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import type { DiffPreview, MetricsUpdate, Pack, Patch } from "../src/contracts/ops-types";
import { isolateDemo } from "../scripts/demo-env";
import { startPostgres } from "../scripts/postgres";

type DatabaseModule = typeof import("../src/server/db");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS2QAAAAASUVORK5CYII=", "base64");
const session = randomUUID();
let root: string;
let pg: Awaited<ReturnType<typeof startPostgres>>;
let db: DatabaseModule;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "folio-ops-store-"));
  pg = await startPostgres(join(root, "postgres"));
  isolateDemo(root, pg.url);
  db = await import("../src/server/db");
  await Promise.all([db.migrate(), db.migrate()]);
});

beforeEach(async () => {
  await db.pool.query("TRUNCATE growth.approvals, growth.work_licenses CASCADE");
});

after(async () => {
  try {
    await db?.pool.end();
  } finally {
    try {
      await pg?.stop();
    } finally {
      if (root) await rm(root, { recursive: true, force: true });
    }
  }
});

function request(path: string, body: object, token?: string) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function localServer(
  context: TestContext, handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
): Promise<string> {
  const server = createServer((request, response) => {
    void handle(request, response).catch(() => response.writeHead(500).end());
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

function setEnv(context: TestContext, key: string, value: string): void {
  const previous = process.env[key];
  process.env[key] = value;
  context.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
}

async function save(workSlug: string, title = "西都夜宴"): Promise<Pack> {
  const id = randomUUID();
  const channel = "xiaohongshu";
  const workTitle = "演示作品";
  const assets: Pack["assets"] = await Promise.all((["slide_1_meme", "slide_2_chat"] as const).map(async (slot) => {
    const assetId = randomUUID();
    return { id: assetId, packId: id, channel, slot, mediaUrl: await db.objects.put(assetId, png) };
  }));
  assets.push({ id: randomUUID(), packId: id, channel, slot: "social_copy", copyTitle: title, copyBody: "第一杯酒过后，谁先放下了筷子？" });
  return db.store.saveDraft({
    id, title, workSlug, workTitle, chapterSlug: "episode-11", episode: 11,
    characterSlug: "maomao", characterName: "猫猫", selectedProvider: "gemini", selectedModel: "demo",
    piSessionId: session, hookPrompt: "谁先放下了筷子？", status: "DRAFT", version: 1,
    createdAt: new Date(0).toISOString(), assets,
    link: {
      channel, utmCampaign: "night-banquet", utmContent: id, targetUrl: `https://example.test/work/${workSlug}?utm_content=${id}`,
      clicks: 0, guestTurn1Users: 0, guestTurn2Users: 0, registeredUsers: 0,
    },
    license: { workSlug, workTitle, licenseStatus: "UNCONTACTED", version: 1 },
  });
}

async function makePlan(packs: Pack[], patch: Patch) {
  return db.store.preview(session, { packIds: packs.map((pack) => pack.id) }, patch);
}

function confirm(plan: DiffPreview) {
  return db.store.confirm({ previewId: plan.id, sessionId: plan.sessionId });
}

function hasStatus(status: number) {
  return (error: unknown) => typeof error === "object" && error !== null && "status" in error && error.status === status;
}

test("replays the migration in real PG17 and only serves private UUID PNGs", async () => {
  const result = await db.pool.query<{ server_version_num: string }>("SHOW server_version_num");
  assert.equal(result.rows[0].server_version_num.slice(0, 2), "17");

  const pack = await save("png-work");
  const [first, , copy] = pack.assets;
  assert.equal(first.copyright?.status, "PENDING");
  assert.equal(copy.copyright, undefined);
  const assetId = first.id;
  assert.equal(await db.objects.put(assetId, png), first.mediaUrl);
  await assert.rejects(() => db.objects.put(assetId, Buffer.concat([png, Buffer.from([0])])), hasStatus(409));
  await assert.rejects(() => db.objects.put(randomUUID(), Buffer.from("arbitrary")), hasStatus(400));
  await assert.rejects(() => db.objects.get("../../etc/passwd"), hasStatus(400));

  const { GET } = await import("../app/api/media/[id]/route");
  const read = (id: string) => GET(new Request("http://localhost/api/media"), { params: Promise.resolve({ id }) });
  const response = await read(assetId);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal((await read(randomUUID())).status, 404);

  assert.deepEqual((await db.store.list({ workSlug: pack.workSlug, copyrightStatus: "PENDING", channel: "xiaohongshu", search: "西都" }))
    .map((result) => result.id), [pack.id]);
  assert.deepEqual(await db.store.list({ packIds: [] }), []);
  assert.deepEqual(await db.store.list({ packIds: [pack.id], minRate: 0 }), []);
  assert.deepEqual(await db.store.list({ packIds: [pack.id], search: "%' OR 1=1" }), []);
});

test("deduplicates works, increments authorization history, and rejects wrong-session, expired, stale and replayed plans", async () => {
  const first = await save("shared-work");
  const second = await save("shared-work", "第二套西都夜宴");
  const change = { kind: "license", licenseStatus: "LICENSED_ORGANIC", legalTicketNo: "example-ticket" } as const;
  const time = Date.now();
  const [plan, stale] = await Promise.all([makePlan([first, second], change), makePlan([first, second], change)]);
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0].id, "shared-work");
  assert.equal(plan.rows[0].version, 1);
  assert.equal(plan.rows[0].before.licenseStatus, "UNCONTACTED");
  assert.equal(plan.rows[0].after.legalTicketNo, "example-ticket");
  assert(Math.abs(new Date(plan.expiresAt).getTime() - time - 15 * 60_000) < 5_000);
  await assert.rejects(() => db.store.confirm({ previewId: plan.id, sessionId: randomUUID() }), hasStatus(403));

  const results = await Promise.allSettled([confirm(plan), confirm(plan)]);
  const applied = results.find((result) => result.status === "fulfilled");
  const replay = results.find((result) => result.status === "rejected");
  assert(applied && replay);
  assert(hasStatus(409)(replay.reason));
  assert.equal(applied.value.length, 2);
  assert(applied.value.every((pack) => pack.license.version === 2 && pack.license.licenseStatus === "LICENSED_ORGANIC"));
  await assert.rejects(() => confirm(stale), hasStatus(409));

  const third = await save("shared-work");
  assert.equal(third.license.version, 2);
  assert.equal(third.license.legalTicketNo, "example-ticket");
  const result = await db.pool.query<{ version: number }>(
    "SELECT version FROM growth.license_history WHERE work_slug = $1 ORDER BY version", [first.workSlug],
  );
  assert.deepEqual(result.rows.map((row) => row.version), [1, 2]);

  const expired = await makePlan([first], { kind: "license", licenseStatus: "LICENSED_COMMERCIAL" });
  await db.pool.query("UPDATE growth.approvals SET expires_at = now() - interval '1 second' WHERE id = $1", [expired.id]);
  await assert.rejects(() => confirm(expired), hasStatus(409));
  assert.equal((await db.store.get(first.id))?.license.licenseStatus, "LICENSED_ORGANIC");
});

test("lists and updates persisted authorizations for works without packs", async () => {
  await db.pool.query(`
    INSERT INTO growth.work_licenses (work_slug, work_title, license_status)
    VALUES ('standalone-work', 'Archive 夜航', 'NEGOTIATING')
  `);
  const filter = { search: "ARCHIVE 夜航", licenseStatus: "NEGOTIATING" } as const;
  const [original] = await db.store.listLicenses(filter);
  assert.equal(original.workSlug, "standalone-work");
  assert.equal(original.version, 1);
  assert.deepEqual(await db.store.listLicenses({ search: "STANDALONE-WORK" }), [original]);
  assert.deepEqual(await db.store.listLicenses({ ...filter, licenseStatus: "UNCONTACTED" }), []);
  assert.deepEqual(await db.store.listLicenses({ packIds: [] }), []);
  assert.deepEqual(await db.store.listLicenses({ ...filter, channel: "community" }), []);

  const plan = await db.store.preview(session, filter, { kind: "license", licenseStatus: "CONTRACTING" });
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0].id, original.workSlug);
  assert.equal(plan.rows[0].version, 1);
  assert.equal(plan.rows[0].before.licenseStatus, "NEGOTIATING");
  assert.deepEqual(await db.store.listLicenses(filter), [original]);
  assert.deepEqual(await confirm(plan), []);
  const [updated] = await db.store.listLicenses({ workSlug: original.workSlug });
  assert.equal(updated.version, 2);
  assert.equal(updated.licenseStatus, "CONTRACTING");
});

test("preserves pack filtering and requires all explicit pack IDs when targeting licenses", async () => {
  const selected = await save("pack-work", "仅图文包标题");
  const other = await save("pack-work");
  await db.store.metrics([{
    utmContent: selected.id, syncedAt: "2026-01-01T00:00:00.000Z",
    clicks: 10, guestTurn1Users: 4, guestTurn2Users: 0, registeredUsers: 0,
  }]);
  await db.store.scan(other.assets[0].id);
  const filter = { status: "DRAFT", channel: "xiaohongshu", copyrightStatus: "PASS", minRate: 0.4 } as const;
  const change = { kind: "license", licenseStatus: "NEGOTIATING" } as const;
  assert.deepEqual(await db.store.listLicenses(filter), []);
  assert.deepEqual(await db.store.listLicenses({ search: selected.title }), [selected.license]);
  const byTitle = await db.store.preview(session, { search: selected.title }, change);
  assert.deepEqual(byTitle.rows.map(row => row.id), [selected.workSlug]);
  assert.deepEqual(await db.store.listLicenses({ search: selected.title, packIds: [other.id] }), []);
  await assert.rejects(() => db.store.preview(session, filter, change), hasStatus(409));

  await db.store.scan(selected.assets[0].id);
  assert.deepEqual(await db.store.listLicenses(filter), [selected.license]);
  assert.deepEqual(await db.store.listLicenses({ ...filter, status: "APPROVED" }), []);
  await assert.rejects(() => db.store.preview(session, { ...filter, packIds: [selected.id, other.id] }, change), hasStatus(404));
  await assert.rejects(() => db.store.preview(session, { ...filter, packIds: [randomUUID()] }, change), hasStatus(404));
  const plan = await db.store.preview(session, filter, change);
  assert.deepEqual((await confirm(plan)).map((pack) => pack.id), [selected.id]);
});

test("confirms a new catalog authorization once and retains it when a draft is created later", async () => {
  const workSlug = "kusuriya-s3-2026";
  const workTitle = "药屋少女的呢喃 第三季";
  const filters = { workSlug, search: "药屋少女", licenseStatus: "UNCONTACTED" } as const;
  const change = { kind: "license", licenseStatus: "LICENSED_ORGANIC", legalTicketNo: "example-ticket" } as const;
  const { POST: preview } = await import("../app/api/preview/route");
  const path = "/api/preview";
  const input = { sessionId: session, filters, patch: change };
  assert.equal((await preview(request(path, { ...input, filters: { workSlug: "unknown-work" } }))).status, 404);
  assert.equal((await preview(request(path, { ...input, patch: { ...change, workTitle: "伪造标题" } }))).status, 400);
  assert.equal((await preview(request(path, { ...input, filters: { workSlug, channel: "community" } }))).status, 409);
  assert.equal((await preview(request(path, { ...input, filters: { workSlug, packIds: [] } }))).status, 409);

  const response = await preview(request(path, input));
  assert.equal(response.status, 200);
  const first = await response.json() as DiffPreview;
  const racing = await db.store.preview(session, filters, { kind: "license", licenseStatus: "CONTRACTING" });
  assert.deepEqual(first.rows.map(({ id, label, version, before }) => ({ id, label, version, status: before.licenseStatus })), [
    { id: workSlug, label: workTitle, version: 0, status: "" },
  ]);
  assert.equal(racing.rows[0].version, 0);
  assert.deepEqual(await db.store.listLicenses(), []);
  const pendingHistory = await db.pool.query("SELECT version FROM growth.license_history WHERE work_slug = $1", [workSlug]);
  assert.equal(pendingHistory.rowCount, 0);

  const competitors = [first, racing];
  const results = await Promise.allSettled(competitors.map(confirm));
  const winningIndex = results.findIndex((result) => result.status === "fulfilled");
  const failure = results.find((result) => result.status === "rejected");
  assert(winningIndex >= 0 && failure && hasStatus(409)(failure.reason));
  assert.deepEqual(results[winningIndex], { status: "fulfilled", value: [] });
  const winningPatch = competitors[winningIndex].patch;
  assert(winningPatch.kind === "license");
  const [license] = await db.store.listLicenses();
  assert.equal(license.workTitle, workTitle);
  assert.equal(license.version, 1);
  assert.equal(license.licenseStatus, winningPatch.licenseStatus);
  assert.equal(license.legalTicketNo, winningPatch.legalTicketNo);
  const draft = await save(workSlug);
  assert.deepEqual(draft.license, license);
  const history = await db.pool.query<{ version: number; status: string }>(`
    SELECT version, snapshot->>'license_status' AS status
    FROM growth.license_history WHERE work_slug = $1
  `, [workSlug]);
  assert.deepEqual(history.rows, [{ version: 1, status: license.licenseStatus }]);
  await assert.rejects(() => confirm(competitors[winningIndex]), hasStatus(409));
});

test("rolls back a new authorization and its history if recording confirmation fails", async () => {
  const workSlug = "cowboy-bebop-tv";
  const plan = await db.store.preview(session, { workSlug }, { kind: "license", licenseStatus: "UNCONTACTED" });
  assert.equal(plan.rows[0].version, 0);
  await db.pool.query("ALTER TABLE growth.approvals ADD CONSTRAINT test_confirmation CHECK (confirmed_at IS NULL)");
  try {
    await assert.rejects(() => confirm(plan), { code: "23514" });
    assert.deepEqual(await db.store.listLicenses({ workSlug }), []);
    const history = await db.pool.query("SELECT version FROM growth.license_history WHERE work_slug = $1", [workSlug]);
    assert.equal(history.rowCount, 0);
  } finally {
    await db.pool.query("ALTER TABLE growth.approvals DROP CONSTRAINT test_confirmation");
  }
  assert.deepEqual(await confirm(plan), []);
  assert.equal((await db.store.listLicenses({ workSlug }))[0]?.version, 1);
});

test("uses the trusted weekly title for scheduled works without playable episodes", async (context) => {
  const paths: string[] = [];
  const endpoint = await localServer(context, async (request, response) => {
    paths.push(request.url ?? "");
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      items: [{
        work: "night-train", workName: "夜班车", chapter: "episode-1", episode: 1,
        href: "/", airedAt: "2099-12-14T02:00:00Z", status: "scheduled",
      }],
    }));
  });
  setEnv(context, "OPS_DEMO", "0");
  setEnv(context, "CONTENT_API_URL", endpoint);
  const plan = await db.store.preview(session, { workSlug: "night-train" }, {
    kind: "license", licenseStatus: "NEGOTIATING",
  });
  assert.equal(plan.rows[0].label, "夜班车");
  assert.equal(plan.rows[0].version, 0);
  assert.deepEqual(paths, ["/api/v1/knowledge/weekly-updates?region=cn"]);
  assert.deepEqual(await confirm(plan), []);
  assert.equal((await db.store.listLicenses({ workSlug: "night-train" }))[0]?.workTitle, "夜班车");
});

test("gates confirmation on two image receipts and separately enforces publication and archival", async (context) => {
  const draft = await save("status-work");
  const secondDraft = await save("status-work");
  const { POST: preview } = await import("../app/api/preview/route");
  const { POST: approve } = await import("../app/api/approve/route");
  const path = "/api/preview";
  const planInput = { sessionId: session, filters: { packIds: [draft.id] }, patch: { kind: "pack", status: "APPROVED" } };
  const previewResponse = await preview(request(path, planInput));
  assert.equal(previewResponse.status, 200);
  const plan = await previewResponse.json() as DiffPreview;
  assert.equal(plan.rows[0].after.status, "APPROVED");
  assert.equal((await preview(request(path, { ...planInput, extra: true }))).status, 400);
  assert.equal((await approve(request("/api/approve", { sessionId: session, previewId: plan.id }))).status, 409);
  await assert.rejects(() => makePlan([draft], { kind: "pack", status: "PUBLISHED" }), hasStatus(409));

  const images = draft.assets.filter((asset) => asset.slot !== "social_copy");
  const receipts = await Promise.all(images.map((asset) => db.store.scan(asset.id)));
  assert(receipts.every((receipt) => receipt.mock && receipt.status === "PASS" && receipt.report?.source === "mock"));

  const batch = await makePlan([draft, secondDraft], { kind: "pack", status: "APPROVED" });
  await assert.rejects(() => confirm(batch), hasStatus(409));
  assert.equal((await db.store.get(draft.id))?.status, "DRAFT");

  const approvedResponse = await approve(request("/api/approve", { sessionId: session, previewId: plan.id }));
  assert.equal(approvedResponse.status, 200);
  const { packs: [approved] } = await approvedResponse.json() as { packs: Pack[] };
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.version, 2);

  const publish = { kind: "pack", status: "PUBLISHED", externalPostUrl: "https://example.test/posts/one" } as const;
  const unauthorized = await makePlan([approved], publish);
  await assert.rejects(() => confirm(unauthorized), hasStatus(409));
  await confirm(await makePlan([approved], { kind: "license", licenseStatus: "LICENSED_COMMERCIAL" }));
  await assert.rejects(() => confirm(unauthorized), hasStatus(409));

  const publication = await makePlan([approved], publish);
  setEnv(context, "OPS_DEMO", "0");
  await assert.rejects(() => confirm(publication), hasStatus(409));
  process.env.OPS_DEMO = "1";
  const [published] = await confirm(publication);
  assert.equal(published.status, "PUBLISHED");
  assert.equal(published.link.externalPostUrl, publish.externalPostUrl);
  assert(published.publishedAt);
  const [archived] = await confirm(await makePlan([published], { kind: "pack", status: "ARCHIVED" }));
  assert.equal(archived.status, "ARCHIVED");
  assert.equal(archived.publishedAt, published.publishedAt);
  assert.equal((await confirm(await makePlan([secondDraft], { kind: "pack", status: "ARCHIVED" })))[0].status, "ARCHIVED");
});

test("shares a durable scan ID across retries and accepts each authenticated terminal callback once", async (context) => {
  const calls: { authorization?: string; body: Record<string, unknown> }[] = [];
  let status = 202;
  const endpoint = await localServer(context, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    calls.push({ authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    response.writeHead(status, { "content-type": "application/json" })
      .end(status === 200 ? JSON.stringify({ status: "PASS", score: 6.28 }) : undefined);
  });
  const token = randomUUID();
  setEnv(context, "COPYRIGHT_ENGINE_URL", `${endpoint}/scan`);
  setEnv(context, "COPYRIGHT_ENGINE_TOKEN", token);
  setEnv(context, "COPYRIGHT_CALLBACK_URL", "https://ops.example.test/api/copyright/callback");

  const pack = await save("async-work");
  const [one, two] = pack.assets;
  const results = await Promise.all([db.store.scan(one.id), db.store.scan(one.id)]);
  assert(results.every((receipt) => !receipt.mock && receipt.status === "PENDING"));
  assert.equal(calls.length, 1);
  const [{ body: started, authorization }] = calls;
  assert.equal(started.assetId, one.id);
  assert.equal(started.mimeType, "image/png");
  assert.equal(started.imageBase64, png.toString("base64"));
  assert.equal(started.callbackUrl, "https://ops.example.test/api/copyright/callback");
  assert.equal(authorization, `Bearer ${token}`);

  const { POST: callback } = await import("../app/api/copyright/callback/route");
  const path = "/api/copyright/callback";
  const payload = { scanId: started.scanId, assetId: one.id, status: "PASS", score: 2.75, report: { matches: [] } };
  assert.equal((await callback(request(path, payload, "wrong"))).status, 401);
  assert.equal((await callback(request(path, { ...payload, assetId: two.id }, token))).status, 409);
  assert.equal((await callback(request(path, { ...payload, unexpected: 1 }, token))).status, 400);
  const success = await callback(request(path, payload, token));
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { assetId: one.id, status: "PASS", mock: false, score: 2.75, report: { matches: [] } });
  assert.equal((await callback(request(path, { ...payload, status: "BLOCK" }, token))).status, 409);

  status = 502;
  const unavailable = await db.store.scan(two.id);
  assert.equal(unavailable.status, "PENDING");
  assert.deepEqual(unavailable.report, { reason: "ENGINE_UNAVAILABLE" });
  assert.equal(unavailable.mock, false);
  const previous = calls.find((call) => call.body.assetId === two.id)?.body.scanId;
  assert.equal(typeof previous, "string");

  await db.pool.query("UPDATE growth.assets SET scan_started_at = now() - interval '3 minutes' WHERE id = $1", [two.id]);
  const undispatched = await save("undispatched-work");
  status = 200;
  await db.resumeCopyrightScans();
  const retried = calls.filter((call) => call.body.assetId === two.id);
  assert.equal(retried.length, 2);
  assert.equal(retried[1].body.scanId, previous);
  assert.equal((await db.store.get(pack.id))?.assets[1].copyright?.score, 6.28);
  const restarted = await db.store.get(undispatched.id);
  assert(restarted?.assets.slice(0, 2).every((asset) => asset.copyright?.status === "PASS"));
  const [approved] = await confirm(await makePlan([pack], { kind: "pack", status: "APPROVED" }));
  await confirm(await makePlan([approved], { kind: "license", licenseStatus: "LICENSED_ORGANIC" }));
  setEnv(context, "OPS_DEMO", "0");
  assert.equal((await confirm(await makePlan([approved], { kind: "pack", status: "PUBLISHED" })))[0].status, "PUBLISHED");
});

test("authenticates cumulative metrics, rejects stale/invalid batches, and polls a configured snapshot feed", async (context) => {
  const pack = await save("metrics-work");
  const other = await save("metrics-other-work");
  const token = randomUUID();
  setEnv(context, "METRICS_TOKEN", token);
  const { POST } = await import("../app/api/metrics/route");
  const post = (rows: object[], bearer: string = token) => POST(request("/api/metrics", { rows }, bearer));
  const current: MetricsUpdate = {
    utmContent: pack.id, syncedAt: "2026-01-01T00:01:00.000Z",
    clicks: 10, guestTurn1Users: 5, guestTurn2Users: 3, registeredUsers: 1,
  };
  const upcoming = { ...current, syncedAt: "2026-01-01T00:02:00.000Z", clicks: 20 };
  const otherUpdate = { ...current, utmContent: other.id };

  assert.equal((await post([current], "wrong")).status, 401);
  assert.equal((await post([{ ...current, personalId: "invalid" }])).status, 400);
  assert.equal((await post([{ ...current, guestTurn2Users: 15 }])).status, 400);
  assert.equal((await post([current, current])).status, 400);
  assert.equal((await post([current])).status, 200);
  assert.equal((await post([current])).status, 200);
  assert.equal((await post([upcoming, { ...current, utmContent: randomUUID() }])).status, 404);
  assert.equal((await db.store.get(pack.id))?.link.clicks, 10);
  assert.equal((await post([otherUpdate, { ...current, clicks: 12 }])).status, 409);
  assert.equal((await db.store.get(other.id))?.link.clicks, 0);
  assert.equal((await post([upcoming])).status, 200);
  assert.equal((await post([current])).status, 409);
  assert.equal((await post([{ ...upcoming, clicks: 18, syncedAt: "2026-01-01T00:03:00.000Z" }])).status, 409);
  assert.equal((await db.store.list({ packIds: [pack.id], minRate: 0.25 })).length, 1);
  assert.equal((await db.store.list({ packIds: [pack.id], minRate: 0.26 })).length, 0);

  let polledToken: string | undefined;
  const endpoint = await localServer(context, async (request, response) => {
    polledToken = request.headers.authorization;
    response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ rows: [current, otherUpdate] }));
  });
  const feedToken = randomUUID();
  setEnv(context, "PLAYER_METRICS_URL", endpoint);
  setEnv(context, "PLAYER_METRICS_TOKEN", feedToken);
  await db.syncPlayerMetrics();
  assert.equal(polledToken, `Bearer ${feedToken}`);
  assert.equal((await db.store.get(other.id))?.link.clicks, 10);
  assert.equal((await db.store.get(pack.id))?.link.clicks, 20);
});

test("queries first live releases within the current Shanghai calendar day", async (context) => {
  assert.deepEqual(await db.todayReleases(), [{ workSlug: "kusuriya-s3-2026", chapterSlug: "episode-11" }]);
  setEnv(context, "OPS_DEMO", "0");
  setEnv(context, "CONTENT_RELEASE_DATABASE_URL", "");
  assert.equal(await db.todayReleases(), undefined);

  await db.pool.query(`
    CREATE TABLE public.knowledge_episode_revisions (
      work text NOT NULL, chapter text NOT NULL, revision integer NOT NULL,
      released_at timestamptz NOT NULL, publication jsonb,
      PRIMARY KEY(work, chapter, revision)
    );
    WITH day AS (
      SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS start
    )
    INSERT INTO public.knowledge_episode_revisions
    SELECT work, chapter, revision, day.start + time_offset, CASE WHEN live THEN '{}'::jsonb END
    FROM day CROSS JOIN (VALUES
      ('new-work', 'episode-1', 1, interval '0 seconds', true),
      ('new-work', 'episode-1', 2, interval '0 seconds', true),
      ('new-work', 'episode-2', 1, interval '-1 second', true),
      ('new-work', 'episode-2', 2, interval '0 seconds', true),
      ('new-work', 'episode-3', 1, interval '0 seconds', true),
      ('new-work', 'episode-3', 2, interval '0 seconds', false),
      ('new-work', 'episode-4', 1, interval '1 day', true)
    ) AS sample(work, chapter, revision, time_offset, live);
  `);
  process.env.CONTENT_RELEASE_DATABASE_URL = pg.url;
  assert.deepEqual(await db.todayReleases(), [{ workSlug: "new-work", chapterSlug: "episode-1" }]);
  await db.pool.query(`
    INSERT INTO public.knowledge_episode_revisions (work, chapter, revision, released_at, publication)
    VALUES ('../bad', 'episode-1', 1, now(), '{}'::jsonb)
  `);
  await assert.rejects(() => db.todayReleases(), hasStatus(503));
});

test("rechecks a simulated receipt once with a real adapter and never converts an outstanding scan to mock PASS", async (context) => {
  const draft = await save("adapter-work");
  const [one, two] = draft.assets.filter((asset) => asset.slot !== "social_copy");
  setEnv(context, "COPYRIGHT_MOCK_STATUS", "REVIEW");
  const pendingReview = await db.store.scan(one.id);
  assert.equal(pendingReview.status, "REVIEW");
  assert(pendingReview.mock);
  process.env.COPYRIGHT_MOCK_STATUS = "BLOCK";
  const rejected = await db.store.scan(two.id);
  assert.equal(rejected.status, "BLOCK");
  const preview = await makePlan([draft], { kind: "pack", status: "APPROVED" });
  await assert.rejects(() => confirm(preview), hasStatus(409));

  const endpoint = await localServer(context, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const { assetId } = JSON.parse(Buffer.concat(chunks).toString());
    if (assetId === two.id) response.writeHead(202).end();
    else response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ status: "PASS", score: 0.5 }));
  });
  setEnv(context, "COPYRIGHT_ENGINE_URL", endpoint);
  setEnv(context, "COPYRIGHT_ENGINE_TOKEN", randomUUID());
  const actual = await db.store.scan(one.id);
  assert.equal(actual.status, "PASS");
  assert.equal(actual.mock, false);
  assert.equal((await db.store.scan(two.id)).status, "PENDING");
  await db.pool.query("UPDATE growth.assets SET scan_started_at = now() - interval '5 minutes' WHERE id = $1", [two.id]);
  process.env.COPYRIGHT_ENGINE_URL = "";
  process.env.COPYRIGHT_MOCK_STATUS = "PASS";
  await db.resumeCopyrightScans();
  assert.equal((await db.store.scan(two.id)).status, "PENDING");
  await assert.rejects(() => confirm(preview), hasStatus(409));
});

test("cancels a Pi turn, refuses concurrent reuse and unlocks the same session for the next turn", { timeout: 30_000 }, async () => {
  const { runChat } = await import("../src/server/pi");
  const signal = new AbortController();
  const events: import("../src/contracts/ops-types").OpsEvent[] = [];
  const turn = runChat({ message: "/pack 制作双图", provider: "gemini", mode: "studio" }, (event) => {
    events.push(event);
    if (event.type === "tool" && event.phase === "start") signal.abort();
  }, signal.signal);
  const first = events[0];
  assert(first?.type === "session");
  const next = { message: "/assets", sessionId: first.sessionId, provider: "openai", mode: "assets" } as const;
  const duplicate: typeof events = [];
  await runChat(next, event => duplicate.push(event), AbortSignal.timeout(10_000));
  assert.deepEqual(duplicate.map(event => event.type), ["session", "error", "done"]);
  await turn;
  assert(signal.signal.aborted);
  assert.equal(events.at(-1)?.type, "done");
  assert.equal(events.filter(event => event.type === "done").length, 1);
  const resumed: typeof events = [];
  await runChat(next, event => resumed.push(event), AbortSignal.timeout(10_000));
  assert(!resumed.some(event => event.type === "error"));
  assert(resumed.some(event => event.type === "artifact" && event.artifact.kind === "records"));
  assert.equal(resumed.at(-1)?.type, "done");
  assert.equal((await db.store.list()).length, 0);
});
