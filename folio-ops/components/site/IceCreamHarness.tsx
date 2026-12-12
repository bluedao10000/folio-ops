"use client";

import { ArrowLeft, ChatBubble, HalfMoon, MediaImage, RefreshDouble, Sparks, SunLight, WarningCircle, Xmark } from "iconoir-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Episode, Mode, Pack, Provider } from "@/src/contracts/ops-types";
import { SidebarNav } from "@/components/primitives/SidebarNav";
import { PromptBar } from "@/components/primitives/PromptBar";
import { ChatThread } from "@/components/primitives/ChatThread";
import { DiffTable } from "@/components/primitives/DiffTable";
import { RecordsTable } from "@/components/primitives/RecordsTable";
import { InsightCards } from "@/components/primitives/InsightCards";
import { MorningBrief } from "./MorningBrief";
import { StudioPane } from "./StudioPane";
import { imageAssets, imageModelLabel, modeLabels, promptMode } from "./ops-data";
import { useBrief, useWorkspace, type SendOptions } from "./useOps";

function PanelHeader({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return <header className="ops-panel-header"><div className="ops-panel-title">{children}</div><div className="ops-panel-actions">{actions}</div></header>;
}

function usePreferences() {
  const [provider, setProvider] = useState<Provider>("gemini");
  const [dark, setDark] = useState(false);
  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    try {
      const saved = window.localStorage.getItem("folio-ops:provider");
      if (saved === "gemini" || saved === "openai") setProvider(saved);
    } catch {}
  }, []);

  function pick(next: Provider) {
    setProvider(next);
    try { window.localStorage.setItem("folio-ops:provider", next); } catch {}
  }

  function toggle() {
    const root = document.documentElement;
    const next = !root.classList.contains("dark");
    root.classList.toggle("dark", next);
    setDark(next);
    try { window.localStorage.setItem("folio-ops:theme", next ? "dark" : "light"); } catch {}
  }

  return { provider, dark, pick, toggle };
}

function mentionedEpisode(text: string, episodes: Episode[]) {
  const matches = episodes.filter((item) => text.toLowerCase().includes(`@${item.workSlug}`) || text.includes(`@${item.workTitle}`));
  return matches.find(({ episode }) => new RegExp(`第\\s*${episode}\\s*集`).test(text)) ?? (matches.length === 1 ? matches[0] : undefined);
}

export function IceCreamHarness() {
  const preferences = usePreferences();
  const { brief, packs, issue, refresh, upsert } = useBrief();
  const workspace = useWorkspace(preferences.provider, upsert, refresh);
  const { mode, thread, running, working } = workspace;
  const [collapsed, setCollapsed] = useState(false);
  const [mobilePane, setMobilePane] = useState<"primary" | "companion">("primary");
  const [draft, setDraft] = useState("");
  const [focusKey, setFocusKey] = useState(0);
  const [snapshotId, setSnapshotId] = useState<string>();
  const episodes = brief?.episodes ?? [];
  const packById = new Map(packs.map((pack) => [pack.id, pack]));
  const pack = thread.packId ? packById.get(thread.packId) : undefined;
  const snapshot = snapshotId ? packById.get(snapshotId) : undefined;
  const preview = thread.previews.assets?.value;
  const changedRows = new Set(preview?.rows.map(({ id }) => id));
  const matchedPacks = thread.records?.packs.map((record) => packById.get(record.id) ?? record) ?? packs;
  const matchedIds = new Set(matchedPacks.map(({ id }) => id));
  const related = preview && thread.records ? packs.filter((record) =>
    !matchedIds.has(record.id) && changedRows.has(preview.patch.kind === "license" ? record.workSlug : record.id),
  ) : [];
  const records = [...related, ...matchedPacks];
  const licensesBySlug = new Map(brief?.licenses.map((license) => [license.workSlug, license]));
  const licenseMatches = new Map(thread.records?.licenses?.map(license => [license.workSlug, license]) ?? []);
  if (preview?.patch.kind === "license") {
    for (const id of changedRows) {
      const license = licensesBySlug.get(id);
      if (license && !licenseMatches.has(id)) licenseMatches.set(id, license);
    }
  }
  const representedWorks = new Set(records.map(({ workSlug }) => workSlug));
  const visibleLicenses = thread.records ? licenseMatches : licensesBySlug;
  const standaloneLicenses = [...visibleLicenses.values()].filter(({ workSlug }) => !representedWorks.has(workSlug)).map((license) => {
    const latest = licensesBySlug.get(license.workSlug);
    return latest && latest.version >= license.version ? latest : license;
  });
  const insightPacks = thread.insights?.packs.map((record) => packById.get(record.id) ?? record) ?? packs.filter(({ status }) => status === "PUBLISHED");
  const latestTurn = thread.turns.at(-1);
  const currentProvider = running ? latestTurn?.provider ?? preferences.provider : preferences.provider;
  const currentModel = imageModelLabel(currentProvider, brief?.imageModels);
  const demo = brief?.demo || thread.session?.demo;
  const studioPreview = thread.previews.studio;
  const assetsPreview = thread.previews.assets;
  const studioFinal = studioPreview?.value.patch.kind === "pack" && studioPreview.value.patch.status === "APPROVED";
  const studioDiff = !studioFinal || !pack || studioPreview?.value.rows.some(({ id }) => id === pack.id) ? studioPreview : undefined;
  const awaitingScans = studioFinal && pack && imageAssets(pack).some((asset) => asset?.copyright?.status !== "PASS");

  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 730px)");
    const resize = () => setCollapsed(narrow.matches);
    resize();
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, []);

  function focusComposer() {
    setFocusKey((value) => value + 1);
  }

  function navigate(next: Mode) {
    setMobilePane("primary");
    workspace.navigate(next);
    if (window.matchMedia("(max-width: 730px)").matches) setCollapsed(true);
  }

  function newThread() {
    setDraft("");
    setSnapshotId(undefined);
    setMobilePane("primary");
    workspace.newThread();
    focusComposer();
    if (window.matchMedia("(max-width: 730px)").matches) setCollapsed(true);
  }

  const { newThread: resetWorkspace } = workspace;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setDraft("");
        setSnapshotId(undefined);
        setMobilePane("primary");
        resetWorkspace();
        setFocusKey((value) => value + 1);
        if (window.matchMedia("(max-width: 730px)").matches) setCollapsed(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [resetWorkspace]);

  function pickEpisode(episode: Episode) {
    workspace.chooseEpisode(episode);
    setMobilePane("primary");
    setDraft(`/pack 为 @${episode.workTitle} 第${episode.episode}集 制作双图图文包，用当集人物冲突引出和${episode.characterName}的试聊。`);
    focusComposer();
  }

  function openPack(selected: Pack, canvas = true) {
    if (selected.piSessionId !== thread.sessionId || mode !== "studio") setDraft("");
    workspace.openPack(selected);
    setMobilePane(canvas ? "companion" : "primary");
    if (window.matchMedia("(max-width: 730px)").matches) setCollapsed(true);
  }

  function openPackById(id: string) {
    const match = packById.get(id);
    if (match) openPack(match);
  }

  function runPrompt(value: string, options: SendOptions = {}) {
    if (!value.trim() || running || working) return;
    const episode = options.episode ?? (!thread.episode && (mode === "morning" || mode === "studio") ? mentionedEpisode(value, episodes) : undefined);
    const destination = promptMode(value, mode);
    setMobilePane(destination === "assets" ? "companion" : "primary");
    setDraft("");
    void workspace.send(value, { ...options, episode });
  }

  function edit(selection?: string) {
    if (!pack) return;
    setMobilePane("primary");
    if (selection) runPrompt("/edit 润色所选文案，突出当集的人物冲突与试聊邀请。", { pack, selection });
    else {
      setDraft("/edit ");
      focusComposer();
    }
  }

  function regenerate(provider: Provider) {
    if (!pack || running || working) return;
    preferences.pick(provider);
    void workspace.send("/pack 同题重出一版", { pack, channel: pack.link.channel, provider, regenerate: true });
  }

  function useRecommendation(suggestion: string, source?: Pack) {
    const episode = source && episodes.find((item) => item.workSlug === source.workSlug && item.chapterSlug === source.chapterSlug);
    if (episode) workspace.chooseEpisode(episode);
    else if (source) openPack(source, false);
    else navigate("studio");
    setMobilePane("primary");
    setDraft(`/pack ${suggestion}`.slice(0, 4_000));
    focusComposer();
  }

  const themeControl = (
    <button type="button" className="ops-icon-button ops-theme" aria-label={preferences.dark ? "切换浅色" : "切换暗色"}
      title={preferences.dark ? "浅色" : "暗色"} data-testid="theme-toggle" onClick={preferences.toggle}>
      {preferences.dark ? <SunLight width={16} height={16} /> : <HalfMoon width={16} height={16} />}
    </button>
  );
  const runtime = (
    <span className="ops-runtime" title={currentModel} aria-label={`${running ? "本轮使用" : "当前创作模型"} ${currentModel}`}>
      <i data-running={running} aria-hidden="true" /><span>{currentModel}</span>
    </span>
  );
  const modeToggle = (to: "primary" | "companion", label: string, icon: ReactNode) => (
    <button type="button" className="ops-button ops-secondary ops-mobile-toggle" onClick={() => setMobilePane(to)}>{icon}{label}</button>
  );
  const prompt = (
    <PromptBar mode={mode} value={draft} episodes={episodes} episode={thread.episode} channel={thread.channel}
      provider={preferences.provider} imageModels={brief?.imageModels} busy={running} disabled={working} focusKey={focusKey}
      onChange={setDraft} onEpisode={(episode) => { if (!running && !working) workspace.chooseEpisode(episode); }} onChannel={workspace.chooseChannel} onProvider={preferences.pick}
      onSend={runPrompt} onStop={workspace.stop} onDetach={workspace.clearEpisode} />
  );
  const warning = issue || brief?.warning;
  const warningBanner = warning && (
    <div className="ops-warning" role={issue ? "alert" : "status"}><WarningCircle width={16} height={16} /><span>{warning}</span>
      {issue && <button type="button" onClick={() => void refresh()}><RefreshDouble width={14} height={14} />重试</button>}</div>
  );
  const notices = workspace.actionIssue || workspace.notice;
  const diff = (scope: "assets" | "studio") => {
    const state = scope === "studio" ? studioDiff : assetsPreview;
    if (!state) return null;
    return <DiffTable key={state.value.id} preview={state.value} working={working} busy={running}
      error={state.error} blocked={scope === "studio" && awaitingScans ? "双图通过版权检测后可确认定稿。" : undefined}
      onConfirm={() => void workspace.approve(scope, state.value)} onDismiss={() => workspace.dismissPreview(scope)} />;
  };
  const threadBlank = mode === "assets" ? (
    <div className="ops-chat-empty"><Sparks width={22} height={22} /><h2>用一句话管理图文包</h2>
      <button type="button" className="ops-chat-suggestion" onClick={() => runPrompt("/assets 查找版权待复核的图文包")}>查找版权待复核的图文包</button>
      <button type="button" className="ops-chat-suggestion" onClick={() => runPrompt("/assets 查找已获商业投流授权的图文包")}>查看已获商业投流授权的图文包</button>
    </div>
  ) : (
    <div className="ops-chat-empty"><Sparks width={23} height={23} />
      <h2>{pack ? "继续这份图文包的会话" : thread.episode ? `${thread.episode.workTitle} · 第 ${thread.episode.episode} 集` : "从一个剧情钩子开始"}</h2>
      <p>{pack ? "可以让 Pi 改图、润色，或为另一个渠道制作新包。" : thread.episode ? thread.episode.hook : "用 @ 选一集，或告诉 Pi 你想制作什么。"}</p>
    </div>
  );

  return (
    <main className="ops-shell">
      <SidebarNav mode={mode} packs={packs} activePackId={pack?.id} collapsed={collapsed} onToggle={() => setCollapsed((value) => !value)}
        onNavigate={navigate} onNew={newThread} onOpen={openPack} />
      {!collapsed && <button type="button" className="ops-rail-backdrop" aria-label="收起侧栏" onClick={() => setCollapsed(true)} />}
      <div className="ops-stage" data-mode={mode} data-mobile-pane={mobilePane} data-split={mode === "studio" || mode === "assets" || Boolean(mode === "insights" && snapshot)}>
        {mode === "assets" ? (
          <>
            <section className="ops-window ops-panel ops-primary-pane">
              <PanelHeader actions={<>{demo && <span className="ops-tag" data-tone="orange">演示</span>}{modeToggle("companion", "Pi 对话", <ChatBubble width={14} height={14} />)}{themeControl}</>}>
                <h1>{modeLabels.assets}</h1>
              </PanelHeader>
              {warningBanner}
              {diff("assets")}
              {notices && <p className="ops-panel-notice" role={workspace.actionIssue ? "alert" : "status"}>{notices}</p>}
              <RecordsTable packs={records} licenses={standaloneLicenses} searched={Boolean(thread.records)} pending={!brief && !issue}
                preview={assetsPreview?.value} onOpen={openPack} onReset={workspace.clearRecords} />
            </section>
            <aside className="ops-window ops-panel ops-companion-pane ops-dock">
              <PanelHeader actions={<>{runtime}{modeToggle("primary", assetsPreview ? "查看变更" : "返回矩阵", <ArrowLeft width={14} height={14} />)}</>}>
                <span className="ops-pi-avatar" aria-hidden="true">π</span><h2>Pi 资产助手</h2>
              </PanelHeader>
              <ChatThread key={workspace.key} turns={thread.turns} mode="assets" blank={threadBlank} onOpen={openPackById} />
              <div className="ops-composer ops-composer-dock">{prompt}</div>
            </aside>
          </>
        ) : (
          <>
            <section className="ops-window ops-panel ops-primary-pane">
              <PanelHeader actions={<>{demo && <span className="ops-tag" data-tone="orange">演示</span>}{mode !== "morning" && runtime}
                {mode === "studio" && modeToggle("companion", "画布", <MediaImage width={14} height={14} />)}
                {mode === "insights" && snapshot && modeToggle("companion", "快照", <MediaImage width={14} height={14} />)}
                {themeControl}</>}><h2>{modeLabels[mode]}</h2></PanelHeader>
              {warningBanner}
              {mode === "morning" && (
                <div className="ops-content-scroll"><MorningBrief brief={brief} packs={packs} provider={currentProvider} onEpisode={pickEpisode}
                  onAssets={() => navigate("assets")} onInsights={() => navigate("insights")} /></div>
              )}
              {mode === "studio" && <ChatThread key={workspace.key} turns={thread.turns} mode="studio" blank={threadBlank} onOpen={openPackById}
                footer={<>{diff("studio")}{notices && <p className="ops-panel-notice" role={workspace.actionIssue ? "alert" : "status"}>{notices}</p>}</>} />}
              {mode === "insights" && (
                <div className="ops-content-scroll">
                  <InsightCards packs={insightPacks} filtered={Boolean(thread.insights)} demo={Boolean(demo)} dark={preferences.dark}
                    recommendation={thread.insights?.recommendation} onClear={workspace.clearInsights}
                    onOpen={(selected) => { setSnapshotId(selected.id); setMobilePane("companion"); }} onUse={useRecommendation} />
                  {thread.turns.some((turn) => turn.mode === "insights") && <ChatThread key={workspace.key} turns={thread.turns} mode="insights" onOpen={openPackById} />}
                </div>
              )}
              <div className="ops-composer">{prompt}</div>
            </section>
            {mode === "studio" && (
              <aside className="ops-window ops-panel ops-companion-pane ops-studio">
                <PanelHeader actions={modeToggle("primary", "返回对话", <ArrowLeft width={14} height={14} />)}><MediaImage width={17} height={17} /><h2>图文画布</h2></PanelHeader>
                <StudioPane key={pack?.id} pack={pack} running={running} working={working} hasPreview={Boolean(studioDiff)} imageModels={brief?.imageModels}
                  onEdit={edit} onRegenerate={regenerate} onPreview={() => { if (pack) { void workspace.previewPack(pack); setMobilePane("primary"); } }} />
              </aside>
            )}
            {mode === "insights" && snapshot && (
              <aside className="ops-window ops-panel ops-companion-pane ops-studio">
                <PanelHeader actions={<button type="button" className="ops-icon-button" aria-label="关闭图文快照" title="关闭图文快照"
                  onClick={() => { setSnapshotId(undefined); setMobilePane("primary"); }}><Xmark width={17} height={17} /></button>}>
                  <MediaImage width={17} height={17} /><h2>图文快照</h2>
                </PanelHeader>
                <StudioPane key={snapshot.id} pack={snapshot} running={false} imageModels={brief?.imageModels} snapshot />
              </aside>
            )}
          </>
        )}
      </div>
    </main>
  );
}
