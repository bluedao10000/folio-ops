import { demoPoster, demoPosterCss } from "./demo-poster";
import sharp from "sharp";
import { launchBrowser } from "../browser";
import type { Hooks, Provider } from "../../contracts/ops-types";
import { apiKey, boundedJson, imageModel, isDemo, OpsError, upstreamSignal } from "./config";
import { record, records, shortText } from "./validation";

const pngLimit = 16 * 1024 * 1024;
const size = { width: 1080, height: 1440 };

type PictureOptions = {
  provider: Provider;
  prompt: string;
  images: Uint8Array[];
  workSlug?: string;
  signal: AbortSignal;
};

const providerCodes = {
  gemini: new Set(["INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "RESOURCE_EXHAUSTED",
    "FAILED_PRECONDITION", "DEADLINE_EXCEEDED", "INTERNAL", "UNAVAILABLE"]),
  openai: new Set(["rate_limit_exceeded", "insufficient_quota", "invalid_api_key", "model_not_found",
    "invalid_image", "invalid_image_format", "content_policy_violation", "server_error"]),
};

class ImageProviderFailure extends Error {
  constructor(readonly status: number | null, readonly code: string) {
    super(code);
  }
}

async function fetchPicture(provider: Provider, url: string, options: RequestInit, signal: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...options, method: "POST", cache: "no-store", redirect: "error", signal: upstreamSignal(signal, 180000),
    });
  } catch {
    throw new ImageProviderFailure(null, "transport_error");
  }
  if (!response.ok) {
    const failure = record(record(await boundedJson(response, 16_384).catch(() => undefined)).error);
    const code = provider === "gemini" ? failure.status : failure.code;
    throw new ImageProviderFailure(response.status,
      typeof code === "string" && providerCodes[provider].has(code) ? code : "http_error");
  }
  try {
    const body = record(await boundedJson(response, Math.ceil(pngLimit * 4 / 3) + 8192));
    return { status: response.status, body };
  } catch {
    throw new ImageProviderFailure(response.status, "malformed_response");
  }
}

function decodedImage(data: unknown, status: number) {
  if (typeof data !== "string") throw new ImageProviderFailure(status, "malformed_response");
  if (data.length > Math.ceil(pngLimit / 3) * 4 || data.length % 4 === 1
    || (data.endsWith("=") && data.length % 4 !== 0) || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data)) {
    throw new ImageProviderFailure(status, "invalid_image");
  }
  return Buffer.from(data, "base64");
}

function isImageMime(value: unknown): boolean {
  return typeof value === "string" && /^image\/[^\s/]+$/i.test(value);
}

async function geminiPicture({ prompt, images, signal }: PictureOptions, key: string) {
  const payload = {
    model: imageModel("gemini"),
    input: [
      ...images.map(bytes => ({ type: "image", mime_type: "image/png", data: Buffer.from(bytes).toString("base64") })),
      { type: "text", text: prompt },
    ],
    response_format: { type: "image", mime_type: "image/png", aspect_ratio: "3:4", image_size: "2K" },
    store: false,
  };
  const { body, status } = await fetchPicture("gemini", "https://generativelanguage.googleapis.com/v1beta/interactions", {
    headers: { "x-goog-api-key": key, "Content-Type": "application/json", "Api-Revision": "2026-05-20" },
    body: JSON.stringify(payload),
  }, signal);
  if (body.status !== "completed") throw new ImageProviderFailure(status, "malformed_response");
  const image = records(body.steps)
    .filter(step => step.type === "model_output")
    .flatMap(step => records(step.content))
    .find(item => item.type === "image" && isImageMime(item.mime_type) && typeof item.data === "string");
  const fallback = record(body.output_image);
  const data = image?.data ?? ((fallback.mime_type === undefined || isImageMime(fallback.mime_type)) ? fallback.data : undefined);
  return { status, bytes: decodedImage(data, status) };
}

async function openAiPicture({ prompt, images, signal }: PictureOptions, key: string) {
  const model = imageModel("openai");
  const fields = { model, prompt, size: "1536x2048", output_format: "png", quality: "high" };
  const form = new FormData();
  for (const [field, value] of Object.entries(fields)) form.set(field, value);
  for (const image of images) {
    form.append("image[]", new Blob([Uint8Array.from(image)], { type: "image/png" }), "reference.png");
  }
  const editing = images.length > 0;
  const { body, status } = await fetchPicture("openai", `https://api.openai.com/v1/images/${editing ? "edits" : "generations"}`, {
    headers: { Authorization: `Bearer ${key}`, ...(!editing && { "Content-Type": "application/json" }) },
    body: editing ? form : JSON.stringify(fields),
  }, signal);
  return { status, bytes: decodedImage(records(body.data)[0]?.b64_json, status) };
}

export async function creativePicture(options: PictureOptions) {
  const { provider, signal } = options;
  signal.throwIfAborted();
  if (isDemo()) return demoPicture(options);

  const key = apiKey(provider);
  const label = provider === "gemini" ? "Gemini" : "OpenAI";
  if (!key) throw new OpsError(`请配置 ${label} 服务密钥`);
  let responseStatus: number | null = null;
  try {
    const { status, bytes } = await (provider === "gemini" ? geminiPicture(options, key) : openAiPicture(options, key));
    responseStatus = status;
    signal.throwIfAborted();
    const image = sharp(bytes, { limitInputPixels: 24_000_000 });
    const meta = await image.metadata();
    if (!meta.width || !meta.height || Math.abs(meta.width / meta.height - 0.75) > 0.04) {
      throw new Error("Unexpected image aspect ratio");
    }
    const png = await image.png().toBuffer();
    signal.throwIfAborted();
    if (png.byteLength > pngLimit) throw new Error("Image exceeded size limit");
    return png;
  } catch (error) {
    signal.throwIfAborted();
    const { status, code } = error instanceof ImageProviderFailure
      ? error : { status: responseStatus, code: "invalid_image" };
    console.error("[folio-ops] Image provider request failed", { provider, status, code });
    throw new OpsError(`${label} 图片服务未返回可用的竖版图片`);
  }
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]!);

async function screenshot(markup: string, css: string, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  const browser = await launchBrowser().catch(() => {
    throw new OpsError("请检查 Chromium 路径和系统依赖");
  });
  const close = () => { void browser.close().catch(() => {}); };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1, javaScriptEnabled: false });
    await page.route("**/*", route => route.abort());
    await page.setContent(`<!doctype html>
      <html lang="zh-CN"><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <style>
        *{box-sizing:border-box} html,body{width:1080px;height:1440px;margin:0;overflow:hidden}
        body{font-family:"Noto Sans CJK SC","PingFang SC","Microsoft YaHei",sans-serif}
        ${css}
      </style></head><body>${markup}</body></html>`, { timeout: 12000 });
    const output = await page.screenshot({ type: "png", timeout: 12000 });
    signal.throwIfAborted();
    return output;
  } catch {
    signal.throwIfAborted();
    throw new OpsError("页面渲染未完成，请检查 Chromium 与中文字体");
  } finally {
    signal.removeEventListener("abort", close);
    await browser.close().catch(() => {});
  }
}

function displayText(text: string, limit: number) {
  const excerpt = shortText(text, limit);
  return escapeHtml(excerpt + (excerpt.length < text.trim().length ? "…" : ""));
}

export function renderChat(hooks: Hooks, question: string, answer: string, signal: AbortSignal) {
  const bodyFont = Array.from(question).length <= 55 && Array.from(answer).length <= 105 ? 39 : 31;
  const demo = isDemo() ? '<span class="demo">演示试聊</span>' : '<span class="demo">角色试聊</span>';
  return screenshot(`
    <main><header><div class="brand"><i></i> FOLIO 时光</div>${demo}</header>
    <section class="title"><div class="eyebrow">${displayText(hooks.workTitle, 52)} · 第 ${hooks.episode} 集</div>
    <h1>${displayText(hooks.characterName, 16)}</h1></section>
    <section class="chat"><div class="question"><p>${displayText(question, 95)}</p><b>你</b></div>
    <div class="reply"><b>${escapeHtml(Array.from(hooks.characterName)[0] ?? "·")}</b><p>${displayText(answer, 210)}</p></div></section>
    <footer><span><i></i> Folio 时光 · 进站和角色聊两轮</span><span>02 / 02</span></footer></main>`, `
      body{background:#0b0e1a;color:#f7ecda}
      main{height:100%;padding:78px 86px 68px;position:relative;background:radial-gradient(ellipse at top right,#292343 0,transparent 57%),repeating-linear-gradient(135deg,transparent 0,transparent 8px,#fff1 9px,transparent 10px)}
      header,footer{display:flex;justify-content:space-between;align-items:center}
      .brand{font-size:33px;font-weight:800;letter-spacing:2px}.brand i,footer i{display:inline-block;width:14px;height:14px;border-radius:50%;background:#ef8062}
      .demo{border:1px solid #a67d65;border-radius:40px;padding:13px 24px;color:#f1bd9e;font-size:23px;letter-spacing:3px}
      .title{padding:74px 0 37px;border-bottom:1px solid #3c3e60}
      .eyebrow{color:#e7a58d;font-size:27px;letter-spacing:1px}
      h1{font:800 105px "Noto Serif CJK SC","Songti SC",serif;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:9px 0 0;letter-spacing:6px}
      .chat{display:grid;gap:28px;margin-top:44px}
      .question,.reply{display:flex;align-items:flex-start;gap:18px}
      .question{justify-content:flex-end}
      p{white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;margin:0;border-radius:20px;max-width:790px;padding:23px 29px;font-size:${bodyFont}px;line-height:1.55}
      .question p{-webkit-line-clamp:5;background:#733e33;color:#fff6ed;border-top-right-radius:4px}
      .reply p{-webkit-line-clamp:9;background:#14182d;border:1px solid #4c4c70;border-top-left-radius:4px}
      b{display:grid;place-items:center;flex:none;width:52px;height:52px;border-radius:50%;background:#bf6b51;font-size:24px;color:#1c1512}
      .reply b{background:#e7a880}
      footer{position:absolute;left:86px;right:86px;bottom:62px;padding-top:28px;border-top:1px solid #3c3e60;font-size:24px;color:#d4b3a0}
      footer i{width:9px;height:9px;margin-right:7px}
  `, signal);
}

async function demoPicture({ prompt, images, workSlug, signal }: PictureOptions) {
  const source = images[0];
  // Only the offline fixtures use these locally typeset headlines and alternate palettes.
  const enlarge = source && /标题.{0,8}(?:大|放大)/u.test(prompt);
  const palette = prompt.startsWith("青蓝逆光") ? "main{filter:hue-rotate(175deg)}" :
    prompt.startsWith("金紫撞色") ? "main{filter:hue-rotate(-60deg) saturate(1.2)}" : "";
  if ((!source || enlarge) && workSlug === "cowboy-bebop-tv") {
    return screenshot(`
      <main><header>FOLIO 时光 <span>演示样张</span></header><article><p>星际牛仔 · 第 1 集</p>
      <h1>两个人进门<br>一双眼睛找退路</h1><small>她在看出口，他在看买家。</small></article></main>`, `
        body{background:#211521;color:#fce7c2}main{height:100%;position:relative;isolation:isolate;padding:74px 71px;background:
        repeating-linear-gradient(142deg,transparent 0,transparent 62px,#ffa5450d 64px,#ffa5450d 65px),
        radial-gradient(ellipse at 73% 42%,#f3a15c 0 15%,#a63f38 25%,#522b42 46%,#211521 69%)}
        main::before{content:"";position:absolute;inset:15% -32% 18% 30%;transform:rotate(-21deg);border:23px solid #241522;
        background:repeating-linear-gradient(90deg,#251624 0 56px,transparent 57px 178px),linear-gradient(0deg,#281823,#692a2f 31%,transparent 74%);box-shadow:0 0 0 12px #f6a35355;z-index:-1}
        main::after{content:"";position:absolute;inset:0;background:linear-gradient(0deg,#211521 4%,transparent 62%);z-index:-1}
        header{display:flex;justify-content:space-between;font-size:31px;letter-spacing:3px;font-weight:800}
        span{font-size:22px;color:#ffd5b8}article{position:absolute;bottom:111px}
        p{font-size:32px;letter-spacing:4px;color:#ffa776;margin:0 0 14px}
        h1{font:800 103px/1.12 "Noto Serif CJK SC","Songti SC",serif;margin:0 0 36px;letter-spacing:0}
        small{display:inline-block;border-top:8px solid #e5484d;padding-top:22px;font-size:35px}
        ${palette}${enlarge ? "h1{font-size:125px}" : ""}
    `, signal);
  }
  if (!source || (enlarge && workSlug === "kusuriya-s3-2026")) {
    const headline = enlarge ? "h1{font-size:166px;left:33px;letter-spacing:0}" : "";
    return screenshot(demoPoster, demoPosterCss + palette + headline, signal);
  }
  const cool = /冷|蓝|夜色/u.test(prompt);
  const warm = /暖|金|夕照/u.test(prompt);
  const picture = sharp(source, { limitInputPixels: 24_000_000 }).resize(size.width, size.height)
    .modulate({ hue: cool ? 344 : warm ? 19 : 8, saturation: cool ? 0.68 : 1.16, brightness: 0.94 });
  const output = await picture.png().toBuffer();
  signal.throwIfAborted();
  return output;
}
