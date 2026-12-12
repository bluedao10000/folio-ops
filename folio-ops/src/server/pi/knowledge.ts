import { spawn } from "node:child_process";
import type { Episode, EpisodeRef, Hooks } from "../../contracts/ops-types";
import { boundedJson, configuredUrl, isDemo, OpsError, upstreamSignal } from "./config";
import { demoEpisodes, demoReplies } from "./fixtures";
import { record, records, sceneSlug, shortText, slug } from "./validation";

const prefix = "/api/v1/knowledge/";
const jsonLimit = 2 * 1024 * 1024;

async function knowledge(path: string, signal: AbortSignal, token?: string) {
  const url = new URL(prefix + path, configuredUrl(process.env.CONTENT_API_URL, "CONTENT_API_URL"));
  try {
    const response = await fetch(url, {
      cache: "no-store", redirect: "error", signal: upstreamSignal(signal, 12000),
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Knowledge response error");
    }
    return record(await boundedJson(response, jsonLimit));
  } catch {
    signal.throwIfAborted();
    throw new OpsError("Folio 内容服务暂不可用");
  }
}

function asDate(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : undefined;
}

function strings(values: unknown[], max: number, length: number) {
  return [...new Set(values.map(value => shortText(value, length)).filter(Boolean))].slice(0, max);
}

interface EpisodeChoice extends EpisodeRef {
  characterSlug?: string;
  sceneId?: string;
}

function sameEpisode(a: EpisodeRef, b: EpisodeRef) {
  return a.workSlug === b.workSlug && a.chapterSlug === b.chapterSlug;
}

export async function getHooks(ref: EpisodeChoice, signal: AbortSignal): Promise<Hooks> {
  signal.throwIfAborted();
  if (!slug.safeParse(ref.workSlug).success || !slug.safeParse(ref.chapterSlug).success) {
    throw new OpsError("剧集标识无效");
  }
  if (isDemo()) {
    const fixture = demoEpisodes.find(episode => sameEpisode(episode, ref)
      && (!ref.characterSlug || ref.characterSlug === episode.characterSlug)
      && (!ref.sceneId || ref.sceneId === episode.sceneId));
    if (!fixture) throw new OpsError("演示资料中没有找到此剧集或角色");
    return fixture;
  }

  const base = `worlds/${ref.workSlug}`;
  const token = process.env.CONTENT_ROLEPLAY_TOKEN?.trim();
  const [chapterPage, publication] = await Promise.all([
    knowledge(`${base}/chapters/${ref.chapterSlug}`, signal),
    token ? knowledge(`${base}/episodes/${ref.chapterSlug}/roleplay?region=cn`, signal, token) : null,
  ]);
  const chapter = record(chapterPage?.chapter);
  const title = shortText(record(chapterPage?.work).title, 200);
  if (!chapterPage || chapter.slug !== ref.chapterSlug || !title) {
    throw new OpsError("未找到已发布的 Folio 剧集");
  }

  const validPublication = publication?.work === ref.workSlug && publication.chapter === ref.chapterSlug
    ? publication : null;
  const editorial = record(validPublication?.editorial);
  const commentary = records(editorial.commentary);
  const content = records(chapterPage.blocks);
  const publicScenes = records(chapterPage.scenes);
  const scenes = records(validPublication?.scenes)
    .filter(scene => sceneSlug.safeParse(scene.id).success && sceneSlug.safeParse(scene.character).success
      && shortText(scene.characterName, 120) && shortText(scene.prompt, 600))
    .filter(scene => (!ref.characterSlug || scene.character === ref.characterSlug) && (!ref.sceneId || scene.id === ref.sceneId));
  const preferredScene = scenes.find(scene => commentary.some(note => note.sceneId === scene.id)) ?? scenes[0];
  const notes = commentary.filter(note => !note.sceneId || note.sceneId === preferredScene?.id);

  let character = {
    sceneId: shortText(preferredScene?.id, 160),
    characterSlug: shortText(preferredScene?.character, 160),
    characterName: shortText(preferredScene?.characterName, 120),
    question: shortText(notes.find(note => note.question)?.question ?? preferredScene?.prompt, 600),
  };
  if (!character.sceneId && !validPublication) {
    const candidate = publicScenes.find(scene => sceneSlug.safeParse(scene.slug).success
      && (!ref.sceneId || ref.sceneId === scene.slug));
    if (candidate) {
      const page = await knowledge(`${base}/scenes/${candidate.slug}`, signal);
      const cast = records(page?.scene_cast).find(member => sceneSlug.safeParse(member.slug).success
        && shortText(member.name, 120) && (!ref.characterSlug || member.slug === ref.characterSlug));
      if (cast) {
        const characterName = shortText(cast.name, 120);
        character = {
          sceneId: String(candidate.slug), characterSlug: String(cast.slug), characterName,
          question: `${characterName}，在「${shortText(candidate.title, 120) || shortText(chapter.title, 120)}」这一刻，哪件事让你改变了主意？`,
        };
      }
    }
  }

  const episode = validPublication?.episode ?? chapter.episode;
  const hook = shortText(notes.find(note => note.hook)?.hook, 1200)
    || shortText(chapter.intro, 1200) || shortText(content[0]?.text, 1200);
  if (typeof episode !== "number" || !Number.isSafeInteger(episode) || episode < 1 || !hook || !character.characterName) {
    throw new OpsError("该剧集缺少可用的角色场景或剧情钩子");
  }
  return {
    ...character, workSlug: ref.workSlug, chapterSlug: ref.chapterSlug, episode, workTitle: title, hook,
    airedAt: asDate(record(validPublication?.regions).cn),
    highlights: strings([...records(editorial.facts).map(fact => fact.text), ...content.map(block => block.text)], 6, 360),
    conflicts: strings(notes.map(note => note.setup ?? note.text), 4, 300),
    questions: strings([character.question, ...notes.map(note => note.question)], 4, 600),
  };
}

export interface WeeklyCatalog {
  episodes: Episode[];
  works: Pick<Episode, "workSlug" | "workTitle">[];
  warning?: string;
}

export async function weeklyEpisodes(signal: AbortSignal): Promise<WeeklyCatalog> {
  const project = ({ highlights: _highlights, conflicts: _conflicts, questions: _questions, ...episode }: Hooks): Episode => episode;
  if (isDemo()) return {
    episodes: demoEpisodes.map(project),
    works: demoEpisodes.map(({ workSlug, workTitle }) => ({ workSlug, workTitle })),
  };
  if (!process.env.CONTENT_API_URL) return { episodes: [], works: [], warning: "尚未配置 Folio 内容服务" };

  const response = await knowledge("weekly-updates?region=cn", signal);
  if (!Array.isArray(response?.items)) throw new OpsError("Folio 周更数据暂不可用");

  // Rights can be negotiated before broadcast. Do not apply the playable-episode cap here.
  const items = records(response.items);
  const titles = new Map<string, string>();
  for (const item of items) {
    const work = slug.safeParse(item.work);
    const title = shortText(item.workName, 200);
    if (work.success && title && !title.includes("\0") && (item.status === "aired" || item.status === "scheduled")) {
      titles.set(work.data, title);
    }
  }
  const aired = items
    .filter(item => item.status === "aired" && asDate(item.airedAt)
      && slug.safeParse(item.work).success && slug.safeParse(item.chapter).success)
    .sort((a, b) => Date.parse(String(b.airedAt)) - Date.parse(String(a.airedAt))).slice(0, 16);
  const episodes: Episode[] = [];
  let warning: string | undefined;
  for (let offset = 0; offset < aired.length; offset += 4) {
    signal.throwIfAborted();
    const results = await Promise.allSettled(aired.slice(offset, offset + 4).map(async item => ({
      ...project(await getHooks({ workSlug: String(item.work), chapterSlug: String(item.chapter) }, signal)),
      airedAt: asDate(item.airedAt),
    })));
    for (const result of results) {
      if (result.status === "fulfilled") episodes.push(result.value);
      else warning = "部分周更缺少可用的剧集或角色资料";
    }
  }
  signal.throwIfAborted();
  for (const episode of episodes) titles.set(episode.workSlug, episode.workTitle);
  const works = Array.from(titles, ([workSlug, workTitle]) => ({ workSlug, workTitle }));
  return { episodes, works, warning };
}

function runPreviewCli(executable: string, hooks: Hooks, input: unknown, signal: AbortSignal): Promise<unknown> {
  const allowed = ["PATH", "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "CONTENT_PUBLISH_DATABASE_URL"];
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    allowed.includes(name) || name.startsWith("EDITOR_ROLEPLAY_MODEL_")));
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["preview", hooks.workSlug, hooks.chapterSlug, hooks.sceneId], {
      stdio: ["pipe", "pipe", "ignore"], signal, killSignal: "SIGKILL",
      env: { ...env, NODE_ENV: process.env.NODE_ENV },
    });
    const output: Buffer[] = [];
    let length = 0;
    let failure: Error | undefined;
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > jsonLimit) {
        failure ??= new Error("Preview result exceeded limit");
        child.kill("SIGKILL");
        return;
      }
      output.push(chunk);
    });
    child.on("error", error => { failure ??= error; });
    child.stdin.on("error", error => { failure ??= error; });
    child.on("close", code => {
      if (failure || code !== 0) return reject(failure ?? new Error("Preview process failed"));
      try {
        resolve(JSON.parse(Buffer.concat(output).toString("utf8")) as unknown);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

export async function roleplayReply(hooks: Hooks, hookPrompt: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (isDemo()) return demoReplies[hooks.workSlug];

  const bridge = process.env.FOLIO_PREVIEW_URL;
  const executable = process.env.KNOWLEDGE_CONTENT_BIN?.trim();
  if (!bridge && !executable) {
    throw new OpsError("请配置 Folio 试演服务 FOLIO_PREVIEW_URL 或 KNOWLEDGE_CONTENT_BIN");
  }
  const input = { locale: "zh-CN", turns: [{ action: "speak", text: hookPrompt }] };
  const previewSignal = upstreamSignal(signal, 85000);
  let parsed: Record<string, unknown>;
  try {
    if (bridge) {
      const token = process.env.FOLIO_PREVIEW_TOKEN?.trim();
      const response = await fetch(configuredUrl(bridge, "FOLIO_PREVIEW_URL"), {
        method: "POST", redirect: "error", cache: "no-store", signal: previewSignal,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          workSlug: hooks.workSlug, chapterSlug: hooks.chapterSlug, sceneId: hooks.sceneId, ...input,
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Preview response error");
      }
      parsed = record(await boundedJson(response, jsonLimit));
    } else {
      parsed = record(await runPreviewCli(executable!, hooks, input, previewSignal));
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof OpsError) throw error;
    throw new OpsError("Folio 角色试演未完成，请检查试演服务");
  }
  const session = record(parsed.session);
  const turn = records(record(session.state).turns)[0];
  const answer = shortText(turn?.answer, 2000);
  if (!answer) throw new OpsError("Folio 角色试演没有返回对话正文");
  return answer;
}
