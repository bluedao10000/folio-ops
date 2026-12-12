"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Artifact, Brief, Channel, ChatRequest, DiffPreview, Episode, Hooks, Mode, OpsEvent, Pack, Provider } from "@/src/contracts/ops-types";
import { approvedSchema, briefSchema, diffSchema, eventSchema, promptMode } from "./ops-data";

async function errorMessage(response: Response, fallback: string) {
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string") return payload.error;
  } catch {
    return fallback;
  }
  return fallback;
}

function mergePacks(packs: Pack[], updates: Pack[]) {
  const byId = new Map(packs.map((pack) => [pack.id, pack]));
  for (const pack of updates) {
    const current = byId.get(pack.id);
    if (current && current.version > pack.version) continue;
    if (current && current.license.version > pack.license.version) {
      byId.set(pack.id, { ...pack, license: current.license });
    } else {
      byId.set(pack.id, pack);
    }
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function useBrief() {
  const [brief, setBrief] = useState<Brief>();
  const [packs, setPacks] = useState<Pack[]>([]);
  const [issue, setIssue] = useState("");
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    try {
      const response = await fetch("/api/brief", { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error(await errorMessage(response, "简报读取失败"));
      const next = briefSchema.parse(await response.json());
      if (pending.current !== request || request.signal.aborted) return;
      setBrief(next);
      setPacks(next.packs);
      setIssue("");
    } catch (error) {
      if (pending.current === request) {
        setIssue(error instanceof Error && error.name !== "AbortError" && error.name !== "ZodError" ? error.message : "简报暂时无法读取");
      }
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === request) pending.current = null;
    }
  }, []);

  const upsert = useCallback((updates: Pack[]) => {
    const request = pending.current;
    pending.current = null;
    request?.abort();
    setPacks((old) => mergePacks(old, updates));
  }, []);

  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible" && !pending.current) void refresh();
    };
    const timer = window.setInterval(onVisible, 8_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      const request = pending.current;
      pending.current = null;
      request?.abort();
    };
  }, [refresh]);

  return { brief, packs, issue, refresh, upsert };
}

type ToolEvent = Extract<OpsEvent, { type: "tool" }>;
type SessionEvent = Extract<OpsEvent, { type: "session" }>;
type ReviewMode = "studio" | "assets";
interface PreviewState { value: DiffPreview; error?: string }
export interface Turn {
  id: number;
  prompt: string;
  provider: Provider;
  selection?: string;
  mode: Mode;
  text: string;
  tools: ToolEvent[];
  hooks?: Hooks;
  result?: { packId: string; title: string };
  ended?: "done" | "stopped" | "error";
  error?: string;
}
interface ResultSet { packs: Pack[]; recommendation: string }
interface Thread {
  turns: Turn[];
  sessionId?: string;
  session?: SessionEvent;
  packId?: string;
  episode?: Episode;
  channel: Channel;
  records?: Extract<Artifact, { kind: "records" }>;
  insights?: ResultSet;
  previews: Partial<Record<ReviewMode, PreviewState>>;
}
interface Run { key: string; id: number; controller: AbortController }
export interface SendOptions {
  episode?: Episode;
  pack?: Pack;
  channel?: Channel;
  selection?: string;
  provider?: Provider;
  regenerate?: boolean;
}

const freshThread = (): Thread => ({ turns: [], channel: "xiaohongshu", previews: {} });

async function readChat(response: Response, emit: (event: OpsEvent) => void) {
  if (!response.ok) throw new Error(await errorMessage(response, "连接 Pi 失败"));
  if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    throw new Error("Pi 返回了无法读取的会话流");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done = false;

  function readFrame(frame: string) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, "")).join("\n");
    if (!data) return;
    const parsed = eventSchema.safeParse(JSON.parse(data));
    if (!parsed.success) throw new Error("Pi 返回了不兼容的会话事件");
    const event = parsed.data;
    if (event.type === "done") done = true;
    emit(event);
  }

  try {
    while (!done) {
      const next = await reader.read();
      buffer += decoder.decode(next.value, { stream: !next.done });
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (!done && boundary) {
        readFrame(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
      if (buffer.length > 4_194_304) throw new Error("会话事件超出读取上限");
      if (next.done) {
        if (!done && buffer.trim()) readFrame(buffer);
        break;
      }
    }
    if (!done) throw new Error("会话连接中断，可重新发送最后一条指令");
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function useWorkspace(provider: Provider, upsert: (packs: Pack[]) => void, refresh: () => Promise<void>) {
  const [threads, setThreads] = useState<Record<string, Thread>>(() => ({ initial: freshThread() }));
  const [key, setKey] = useState("initial");
  const [mode, setMode] = useState<Mode>("morning");
  const [running, setRunning] = useState(false);
  const [working, setWorking] = useState(false);
  const [actionIssue, setActionIssue] = useState("");
  const [notice, setNotice] = useState("");
  const keyRef = useRef(key);
  const run = useRef<Run | null>(null);
  const action = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const thread = threads[key];

  const change = useCallback((threadKey: string, update: (value: Thread) => Thread) => {
    setThreads((old) => ({ ...old, [threadKey]: update(old[threadKey] ?? freshThread()) }));
  }, []);

  const updateTurn = useCallback((request: Run, update: (turn: Turn) => Turn) => {
    change(request.key, (value) => ({ ...value, turns: value.turns.map((turn) => turn.id === request.id ? update(turn) : turn) }));
  }, [change]);

  const stop = useCallback(() => {
    const request = run.current;
    if (!request) return;
    run.current = null;
    request.controller.abort();
    updateTurn(request, (turn) => turn.ended ? turn : { ...turn, ended: "stopped" });
    setRunning(false);
  }, [updateTurn]);

  const navigate = useCallback((next: Mode) => {
    setMode(next);
    setActionIssue("");
    setNotice("");
  }, []);

  const switchThread = useCallback((next: string) => {
    if (next === keyRef.current) return;
    stop();
    const pending = action.current;
    action.current = null;
    pending?.abort();
    setWorking(false);
    keyRef.current = next;
    setKey(next);
  }, [stop]);

  const newThread = useCallback(() => {
    const next = `new-${++sequence.current}`;
    change(next, freshThread);
    switchThread(next);
    navigate("morning");
  }, [change, navigate, switchThread]);

  const openPack = useCallback((pack: Pack) => {
    const next = Object.keys(threads).find((id) => threads[id].sessionId === pack.piSessionId) ?? `pack-${pack.piSessionId}`;
    change(next, (value) => ({ ...value, packId: pack.id, sessionId: pack.piSessionId, channel: pack.link.channel, episode: undefined }));
    switchThread(next);
    navigate("studio");
  }, [change, navigate, switchThread, threads]);

  const chooseEpisode = useCallback((episode: Episode) => {
    change(keyRef.current, (value) => ({ ...value, episode, packId: undefined }));
    navigate("studio");
  }, [change, navigate]);

  const clearEpisode = useCallback(() => {
    change(keyRef.current, (value) => ({ ...value, episode: undefined }));
  }, [change]);

  const chooseChannel = useCallback((channel: Channel) => {
    change(keyRef.current, (value) => ({ ...value, channel }));
  }, [change]);

  async function send(input: string, options: SendOptions = {}) {
    const message = input.trim();
    if (!message || run.current || action.current) return false;
    const targetMode = promptMode(message, mode);
    const request = { key: keyRef.current, id: ++sequence.current, controller: new AbortController() };
    const channel = options.channel ?? thread.channel;
    const explicitEpisode = options.regenerate ? undefined : options.episode ?? thread.episode;
    const packId = options.pack?.id ?? (targetMode === "studio" && !explicitEpisode ? thread.packId : undefined);
    const turnProvider = options.provider ?? provider;
    const body: ChatRequest = {
      message, mode: targetMode, provider: turnProvider, sessionId: options.regenerate ? options.pack?.piSessionId : thread.sessionId,
      episode: targetMode === "studio" ? explicitEpisode : undefined,
      packId, channel, selection: options.selection, regenerate: options.regenerate,
    };
    run.current = request;
    change(request.key, (value) => ({
      ...value,
      episode: options.episode ?? value.episode,
      packId: targetMode === "studio" && options.episode ? undefined : value.packId,
      channel,
      turns: [...value.turns, { id: request.id, prompt: message, provider: turnProvider, mode: targetMode, selection: options.selection, text: "", tools: [] }],
      previews: targetMode === "studio" || targetMode === "assets" ? { ...value.previews, [targetMode]: undefined } : value.previews,
    }));
    navigate(targetMode);
    setRunning(true);
    let returnedError = "";
    let currentSession = body.sessionId;
    let resultMode: Mode = targetMode;
    let creative = false;
    const current = () => run.current === request && keyRef.current === request.key;

    function onEvent(event: OpsEvent) {
      if (!current()) return;
      switch (event.type) {
        case "session":
          if (currentSession && event.sessionId !== currentSession) throw new Error("Pi 返回了不同的会话标识");
          currentSession = event.sessionId;
          change(request.key, (value) => ({ ...value, session: event, sessionId: event.sessionId }));
          break;
        case "text_delta":
          updateTurn(request, (turn) => ({ ...turn, text: turn.text + event.delta }));
          break;
        case "tool":
          updateTurn(request, (turn) => {
            const index = turn.tools.findLastIndex((step) => step.tool === event.tool && step.phase === "start");
            const tools = [...turn.tools];
            if (event.phase === "start" || index === -1) tools.push(event);
            else tools[index] = event;
            return { ...turn, tools };
          });
          break;
        case "artifact": {
          const artifact = event.artifact;
          if (artifact.kind === "pack") {
            creative = true;
            resultMode = "studio";
            upsert([artifact.pack]);
            change(request.key, (value) => ({ ...value, packId: artifact.pack.id, episode: undefined, channel: artifact.pack.link.channel }));
            updateTurn(request, (turn) => ({ ...turn, result: { packId: artifact.pack.id, title: artifact.pack.title } }));
          } else if (artifact.kind === "diff_preview" && artifact.sessionId === currentSession) {
            const scope = targetMode === "studio" && artifact.patch.kind !== "license" ? "studio" : "assets";
            if (!creative) resultMode = scope;
            change(request.key, (value) => ({ ...value, previews: { ...value.previews, [scope]: { value: artifact } } }));
          } else if (artifact.kind === "records") {
            if (!creative) resultMode = "assets";
            change(request.key, (value) => ({ ...value, records: artifact }));
          } else if (artifact.kind === "insights") {
            if (!creative) resultMode = "insights";
            change(request.key, (value) => ({ ...value, insights: artifact }));
          } else if (artifact.kind === "hooks") {
            updateTurn(request, (turn) => ({ ...turn, hooks: artifact.hooks }));
          }
          break;
        }
        case "error":
          returnedError = event.message;
          updateTurn(request, (turn) => ({ ...turn, error: event.message, ended: "error" }));
          break;
        case "done":
          if (!returnedError) {
            updateTurn(request, (turn) => ({ ...turn, ended: "done", mode: resultMode }));
            if (resultMode !== targetMode) setMode((current) => current === targetMode ? resultMode : current);
          }
          break;
      }
    }

    try {
      const response = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(body), signal: request.controller.signal,
      });
      await readChat(response, onEvent);
    } catch (error) {
      if (current() && !request.controller.signal.aborted && !returnedError) {
        const description = error instanceof Error && !(error instanceof SyntaxError) && !(error instanceof TypeError)
          ? error.message : "Pi 会话连接失败，请重试";
        updateTurn(request, (turn) => ({ ...turn, error: description, ended: "error" }));
      }
    } finally {
      if (current()) {
        run.current = null;
        setRunning(false);
        void refresh();
      }
    }
    return true;
  }

  function setVisiblePack(pack: Pack) {
    change(keyRef.current, (value) => ({ ...value, packId: pack.id, episode: undefined, channel: pack.link.channel }));
  }

  function clearRecords() {
    change(keyRef.current, (value) => ({ ...value, records: undefined }));
  }

  function clearInsights() {
    change(keyRef.current, (value) => ({ ...value, insights: undefined }));
  }

  function dismissPreview(scope: ReviewMode) {
    change(keyRef.current, (value) => ({ ...value, previews: { ...value.previews, [scope]: undefined } }));
  }

  async function previewPack(pack: Pack) {
    if (action.current || run.current) return;
    const request = new AbortController();
    const threadKey = keyRef.current;
    const sessionId = thread.sessionId ?? pack.piSessionId;
    action.current = request;
    setWorking(true);
    setActionIssue("");
    try {
      const response = await fetch("/api/preview", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
        body: JSON.stringify({ sessionId, filters: { packIds: [pack.id] }, patch: { kind: "pack", status: "APPROVED" } }),
      });
      if (!response.ok) throw new Error(await errorMessage(response, "无法生成定稿预览"));
      const value = diffSchema.parse(await response.json());
      if (action.current !== request || keyRef.current !== threadKey || value.sessionId !== sessionId) return;
      change(threadKey, (old) => ({ ...old, previews: { ...old.previews, studio: { value } } }));
    } catch (error) {
      if (action.current === request) setActionIssue(error instanceof Error && error.name !== "ZodError" ? error.message : "无法读取定稿预览");
    } finally {
      if (action.current === request) {
        action.current = null;
        setWorking(false);
      }
    }
  }

  async function approve(scope: ReviewMode, value: DiffPreview) {
    if (action.current || run.current || thread.previews[scope]?.value.id !== value.id) return;
    const request = new AbortController();
    const threadKey = keyRef.current;
    action.current = request;
    setWorking(true);
    try {
      const response = await fetch("/api/approve", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
        body: JSON.stringify({ previewId: value.id, sessionId: value.sessionId }),
      });
      if (!response.ok) throw new Error(await errorMessage(response, "无法确认变更"));
      const result = approvedSchema.parse(await response.json());
      if (action.current !== request || keyRef.current !== threadKey) return;
      if (result.packs.length) upsert(result.packs);
      change(threadKey, (old) => ({
        ...old, previews: { ...old.previews, [scope]: undefined },
        records: value.patch.kind === "license" && value.rows.some(row => row.version === 0) ? undefined : old.records,
      }));
      setNotice(value.patch.kind === "pack" && value.patch.status === "APPROVED" ? "图文包已定稿" : "变更已保存");
      void refresh();
    } catch (error) {
      if (action.current !== request) return;
      const message = error instanceof Error && error.name !== "ZodError" ? error.message : "无法确认变更";
      change(threadKey, (old) => ({ ...old, previews: { ...old.previews, [scope]: { value, error: message } } }));
      void refresh();
    } finally {
      if (action.current === request) {
        action.current = null;
        setWorking(false);
      }
    }
  }

  useEffect(() => () => {
    const pending = run.current;
    run.current = null;
    pending?.controller.abort();
    const mutation = action.current;
    action.current = null;
    mutation?.abort();
  }, []);

  return {
    thread, key, mode, running, working, actionIssue, notice, send, stop, navigate, newThread, openPack, setVisiblePack,
    chooseEpisode, clearEpisode, chooseChannel, clearRecords, clearInsights, dismissPreview, previewPack, approve,
  };
}
