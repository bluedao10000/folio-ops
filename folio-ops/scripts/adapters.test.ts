import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { getHooks, roleplayReply, weeklyEpisodes } from "../src/server/pi/knowledge";
import { creativePicture } from "../src/server/pi/media";

const signal = new AbortController().signal;
const prompt = "两人隔桌对望，前景是发簪。";
const sentinel = randomUUID();

test("image generation and editing stay on the selected provider, including after a failure", async (t) => {
  Object.assign(process.env, {
    OPS_DEMO: "0", GEMINI_API_KEY: randomUUID(), OPENAI_API_KEY: randomUUID(),
    OPS_OPENAI_IMAGE_MODEL: "gpt-image-2", OPS_GEMINI_IMAGE_MODEL: "gemini-nano-banana-3",
  });
  const png = await sharp({ create: {width: 192, height: 256, channels: 3, background: "#234"} }).png().toBuffer();
  const data = png.toString("base64");
  const requests: Request[] = [];
  let shouldFail = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(request);
    if (shouldFail) return new Response(sentinel, { status: 503 });
    return Response.json(request.url.includes("googleapis.com") ? {
      status: "completed", steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data }] }],
    } : { data: [{ b64_json: data }] });
  });
  for (const provider of ["gemini", "openai"] as const) {
    for (const images of [[], [png]]) {
      const result = await creativePicture({ provider, prompt, images, signal });
      assert.equal((await sharp(result).metadata()).width, 192);
      assert.equal(requests.length, 1);
      const req = requests.pop()!;
      assert.equal(req.method, "POST");
      if (provider === "gemini") {
        assert.equal(req.url, "https://generativelanguage.googleapis.com/v1beta/interactions");
        assert.equal(req.headers.get("x-goog-api-key"), process.env.GEMINI_API_KEY);
        assert(!req.headers.has("authorization"));
        const body = await req.json();
        assert.equal(body.model, "gemini-nano-banana-3");
        assert.equal(body.response_format.aspect_ratio, "3:4");
        assert.equal(body.response_format.image_size, "2K");
        assert.equal(body.input.at(-1).text, prompt);
        assert.equal(body.input.filter((item: {type:string}) => item.type === "image").length, images.length);
      } else {
        assert.equal(req.headers.get("authorization"), "Bearer " + process.env.OPENAI_API_KEY);
        assert(!req.headers.has("x-goog-api-key"));
        if (images.length) {
          assert.equal(req.url, "https://api.openai.com/v1/images/edits");
          const form = await req.formData();
          assert.equal(form.get("model"), "gpt-image-2");
          assert.equal(form.get("prompt"), prompt);
          assert.equal(form.getAll("image[]").length, 1);
        } else {
          assert.equal(req.url, "https://api.openai.com/v1/images/generations");
          const body = await req.json();
          assert.equal(body.prompt, prompt);
          assert.equal(body.model, "gpt-image-2");
        }
      }
    }
    shouldFail = true;
    await assert.rejects(creativePicture({ provider, prompt, images: [], signal }),
      (error: Error) => !error.message.includes(sentinel));
    assert.equal(requests.length, 1, "no retry through a different provider");
    requests.length = 0;
    shouldFail = false;
  }
});

test("published knowledge and the rehearsal bridge use distinct credentials and omit private scene notes", async (t) => {
  Object.assign(process.env, {
    OPS_DEMO: "0", CONTENT_API_URL: "https://content.example", CONTENT_ROLEPLAY_TOKEN: randomUUID(),
    FOLIO_PREVIEW_URL: "https://rehearsal.example/turn", FOLIO_PREVIEW_TOKEN: randomUUID(),
  });
  const work = "tidepost", chapter = "episode-1", question = "你为什么把信交给我？";
  const airedAt = "2026-01-01T00:00:00Z";
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(request);
    const path = new URL(request.url).pathname;
    if (path.endsWith("/weekly-updates")) return Response.json({ items: [
      {work, chapter, workName: "潮汐邮局", episode: 1, airedAt, status: "aired"},
      {work, chapter: "later", workName: "潮汐邮局", episode: 2, airedAt, status: "scheduled"},
    ] });
    if (path.endsWith("/chapters/" + chapter)) return Response.json({ work: { title: "潮汐邮局" }, chapter: {slug:chapter, title: "来信", episode:1}, blocks: [{text:"邮差退回了一封信。"}] });
    if (path.endsWith("/episodes/" + chapter + "/roleplay")) return Response.json({
      work, chapter, episode: 1, regions: {cn: airedAt},
      scenes: [{id:"letter", character:"postman", characterName:"邮差", prompt:question, knowledge:[{text:sentinel}]}],
      editorial:{commentary:[{sceneId:"letter", hook:"信封的字迹", question, setup:"明明投递了两次。"}]},
    });
    if (path === "/turn") return Response.json({session:{state:{turns:[{answer:"你看看落款。"}]}}});
    return new Response(null, {status:404});
  });
  const brief = await weeklyEpisodes(signal);
  assert.equal(brief.episodes.length, 1);
  const hooks = await getHooks(brief.episodes[0], signal);
  assert.equal(hooks.question, question);
  assert(!JSON.stringify([brief, hooks]).includes(sentinel));
  assert.equal(await roleplayReply(hooks, question, signal), "你看看落款。");
  for (const req of requests) {
    if (req.url.includes("/roleplay")) {
      assert.equal(req.headers.get("authorization"), "Bearer " + process.env.CONTENT_ROLEPLAY_TOKEN);
    } else if (req.url.startsWith("https://rehearsal.example")) {
      assert.equal(req.headers.get("authorization"), "Bearer " + process.env.FOLIO_PREVIEW_TOKEN);
      const body = await req.json();
      assert.equal(body.turns[0].text, question);
      assert.equal(body.turns[0].action, "speak");
      assert.equal(body.sceneId, "letter");
    } else assert(!req.headers.has("authorization"));
  }
});
