"use client";

import { ArrowLeft, ArrowUpRight, ChatBubble, HalfMoon, LayoutLeft, MediaImage, RefreshDouble, SunLight, WarningCircle, Xmark } from "iconoir-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ReferencePicker } from "../primitives/ReferencePicker";
import { usesBase } from "@/src/contracts/ops-types";
import type { Episode, Mode, Pack, Provider } from "@/src/contracts/ops-types";
import { routeReview } from "@/src/contracts/triage";
import { SidebarNav } from "@/components/primitives/SidebarNav";
import { PromptBar } from "@/components/primitives/PromptBar";
import { ChatThread } from "@/components/primitives/ChatThread";
import { InsightCards } from "@/components/primitives/InsightCards";
import { MorningBrief } from "./MorningBrief";
import { DiscoveryCards } from "./DiscoveryCards";
import { DiscoveryTask } from "./DiscoveryTask";
import { StudioPane } from "./StudioPane";
import { GalleryPane } from "./GalleryPane";
import { PackActions, PackBadge } from "./PackActions";
import { channelLabels, modeLabels, promptMode } from "./ops-data";
import { useBrief, useWorkspace, type SendOptions } from "./useOps";
import { useDiscovery } from "./useDiscovery";

function PanelHeader({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  return <header className="ops-panel-header"><div className="ops-panel-title">{children}</div><div className="ops-panel-actions">{actions}</div></header>;
}

function usePreferences() {
  const [provider, setProvider] = useState<Provider>("openai");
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
  const discovery = useDiscovery();
  const [uploading, setUploading] = useState(false);
  const { mode, thread, running } = workspace;
  const working = workspace.working || uploading;
  const [collapsed, setCollapsed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarTrigger = useRef<HTMLButtonElement>(null);
  const canvasTrigger = useRef<HTMLButtonElement>(null);
  const canvasDismiss = useRef<HTMLButtonElement>(null);
  const contentScroll = useRef<HTMLDivElement>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [closedCanvasId, setClosedCanvasId] = useState<string>();
  const [mobilePane, setMobilePane] = useState<"primary" | "companion">("primary");
  const [draft, setDraft] = useState("");
  const [focusKey, setFocusKey] = useState(0);
  const [snapshotId, setSnapshotId] = useState<string>();
  const [galleryPackId, setGalleryPackId] = useState<string>();
  const [galleryViewKey, setGalleryViewKey] = useState(0);
  const episodes = brief?.episodes ?? [];
  const packById = new Map(packs.map((pack) => [pack.id, pack]));
  const pack = thread.packId ? packById.get(thread.packId) : undefined;
  const snapshot = snapshotId ? packById.get(snapshotId) : undefined;
  const galleryPack = galleryPackId ? packById.get(galleryPackId) : undefined;
  const records = thread.records?.packs.map((record) => packById.get(record.id) ?? record) ?? packs;
  const insightPacks = thread.insights?.packs.map((record) => packById.get(record.id) ?? record) ?? packs.filter(({ status }) => status === "PUBLISHED");
  const latestTurn = thread.turns.at(-1);
  const demo = brief?.demo || thread.session?.demo;
  const { id: discoveryId, open: openTask } = discovery;
  const discoveryOpen = mode === "morning" && Boolean(discoveryId);
  const canvasOpen = Boolean(mode === "studio" && pack && pack.id !== closedCanvasId);
  const hasConversation = Boolean(pack || thread.episode || thread.turns.some((turn) => turn.mode === "studio"));
  const { navigate: navigateWorkspace, newThread: resetWorkspace } = workspace;

  useEffect(() => {
    if (discoveryId) {
      setReportOpen(true);
      navigateWorkspace("morning");
    }
  }, [discoveryId, navigateWorkspace]);

  useEffect(() => {
    if (contentScroll.current) contentScroll.current.scrollTop = 0;
  }, [reportOpen]);

  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 730px)");
    const resize = () => {
      if (!narrow.matches) setSidebarOpen(false);
    };
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, []);

  function focusComposer() {
    setFocusKey((value) => value + 1);
  }

  const closeSidebar = useCallback(() => {
    if (!sidebarOpen) return;
    setSidebarOpen(false);
    requestAnimationFrame(() => sidebarTrigger.current?.focus());
  }, [sidebarOpen]);

  function navigate(next: Mode) {
    if (discoveryId) openTask();
    setReportOpen(next === "morning");
    setFocusKey(0);
    if (next !== mode) setClosedCanvasId(undefined);
    setMobilePane("primary");
    workspace.navigate(next);
    if (next !== "studio") void refresh();
    closeSidebar();
  }

  const newThread = useCallback(() => {
    if (discoveryId) openTask();
    setDraft("");
    setSnapshotId(undefined);
    setGalleryPackId(undefined);
    setClosedCanvasId(undefined);
    setMobilePane("primary");
    setReportOpen(false);
    setSidebarOpen(false);
    resetWorkspace();
    setFocusKey((value) => value + 1);
  }, [discoveryId, openTask, resetWorkspace]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        newThread();
      } else if (sidebarOpen && event.key === "Escape") {
        event.preventDefault();
        closeSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeSidebar, newThread, sidebarOpen]);

  function pickEpisode(episode: Episode) {
    workspace.chooseEpisode(episode);
    setReportOpen(false);
    setClosedCanvasId(undefined);
    setMobilePane("primary");
    setDraft(`/pack 为 @${episode.workTitle} 第${episode.episode}集 做一套图文包。`);
    focusComposer();
  }

  function promoteEpisode(episode: Episode) {
    openTask();
    workspace.newThread();
    pickEpisode(episode);
  }

  function openDiscovery(id: string) {
    setReportOpen(true);
    workspace.navigate("morning");
    openTask(id);
  }

  function backToReport() {
    setReportOpen(true);
    openTask();
  }

  function toggleReport() {
    if (discoveryId) openTask();
    if (reportOpen || discoveryOpen) focusComposer();
    setReportOpen(!reportOpen && !discoveryOpen);
  }

  function openPack(selected: Pack, canvas = true) {
    if (discoveryId) openTask();
    if (selected.piSessionId !== thread.sessionId || mode !== "studio") setDraft("");
    setReportOpen(false);
    setFocusKey(0);
    setClosedCanvasId(undefined);
    workspace.openPack(selected);
    setMobilePane(canvas ? "companion" : "primary");
    closeSidebar();
  }

  function openPackById(id: string) {
    const match = packById.get(id);
    if (match) openPack(match);
  }

  function reopenCanvas() {
    setClosedCanvasId(undefined);
    setMobilePane("companion");
    requestAnimationFrame(() => canvasDismiss.current?.focus());
  }

  function closeCanvas(id: string) {
    setClosedCanvasId(id);
    setMobilePane("primary");
    requestAnimationFrame(() => canvasTrigger.current?.focus());
  }

  function runPrompt(value: string, options: SendOptions = {}) {
    if (!value.trim() || running || working) return;
    const message = value.trim();
    const destination = promptMode(message, mode);
    const bareGallery = /^\/(assets|gallery)$/.test(message);
    const scope = options.pack ?? (mode === "gallery" && !bareGallery && destination === "gallery" ? galleryPack : undefined);
    const episode = options.episode ?? (!scope && !thread.episode && destination === "studio" ? mentionedEpisode(message, episodes) : undefined);
    if (bareGallery) {
      workspace.clearRecords();
      setGalleryPackId(undefined);
      setGalleryViewKey((key) => key + 1);
    }
    setReportOpen(false);
    setMobilePane(destination === "gallery" && !bareGallery ? "companion" : "primary");
    setDraft("");
    void workspace.send(value, { ...options, pack: scope, episode: scope ? undefined : episode });
  }

  function selectGalleryPack(selected: Pack) {
    setGalleryPackId(selected.id);
    setMobilePane("companion");
  }

  function refine(instruction: string) {
    if (!pack) return;
    runPrompt(`/edit ${instruction}`, { pack, channel: pack.link.channel });
  }

  function polish(selection: string) {
    if (!pack) return;
    runPrompt("/edit 润色所选文案，突出当集的人物冲突与试聊邀请。", { pack, selection, channel: pack.link.channel });
  }

  function regenerate(provider: Provider) {
    if (!pack || running || working) return;
    preferences.pick(provider);
    runPrompt("/pack 同题重出一版", { pack, channel: pack.link.channel, provider, regenerate: true });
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
  const modeToggle = (to: "primary" | "companion", label: string, icon: ReactNode) => (
    <button type="button" className="ops-button ops-secondary ops-mobile-toggle" onClick={() => setMobilePane(to)}>{icon}{label}</button>
  );
  const subject = thread.episode ?? pack ?? latestTurn?.hooks;
  const prompt = (
    <PromptBar controls={usesBase(thread.visualStyle) && <ReferencePicker
      key={[workspace.key, subject?.workSlug, subject?.chapterSlug, subject?.characterSlug].join(":")}
      subject={subject} ids={thread.referenceIds ?? []} layout={thread.layout ?? "notes"} disabled={running || working}
      required={thread.visualStyle !== "free"} onSelect={workspace.chooseReferences} onLayout={workspace.chooseLayout} onBusy={setUploading}/>}
      mode={mode} value={draft} episodes={episodes} episode={thread.episode} channel={thread.channel}
      provider={preferences.provider} imageModels={brief?.imageModels} visualStyle={thread.visualStyle} busy={running} disabled={working} focusKey={focusKey}
      onChange={setDraft} onEpisode={(episode) => {
        if (running || working) return;
        workspace.chooseEpisode(episode);
        setReportOpen(false);
        if (mode === "morning") focusComposer();
      }} onChannel={workspace.chooseChannel} onProvider={preferences.pick} onVisualStyle={workspace.chooseVisualStyle}
      onSend={runPrompt} onStop={workspace.stop} onDetach={workspace.clearEpisode} />
  );
  const warning = issue || brief?.warning;
  const warningBanner = warning && (
    <div className="ops-warning" role={issue ? "alert" : "status"}><WarningCircle width={16} height={16} /><span>{warning}</span>
      {issue && <button type="button" onClick={() => void refresh()}><RefreshDouble width={14} height={14} />重试</button>}</div>
  );
  const galleryBlank = !galleryPack && (
    <div className="ops-chat-empty"><h2>查找图文包</h2>
      <button type="button" className="ops-chat-suggestion" onClick={() => runPrompt("/gallery 查找草稿图文包")}>查看草稿</button>
      <button type="button" className="ops-chat-suggestion" onClick={() => runPrompt("/gallery 查找已发布图文包")}>查看已发布图文包</button>
    </div>
  );
  const studioBlank = (
    <div className="ops-chat-empty ops-studio-welcome">
      <h2>{pack ? "继续创作" : thread.episode ? `${thread.episode.workTitle} · 第 ${thread.episode.episode} 集` : "想创作什么？"}</h2>
      <p>{pack ? "说说想怎么修改这套图文包。" : thread.episode ? thread.episode.hook : "输入 @ 选择剧集。"}</p>
    </div>
  );
  const chatActions = { packs: packById, busy: running || working, onSave: workspace.saveChanges };
  const demoBadge = demo && <span className="ops-demo">演示</span>;
  const pendingTasks = discovery.board?.tasks.filter((task) =>
    !routeReview(task) && ["pending", "review", "claimed"].includes(task.status)).length;
  const discoveryIssue = demo ? undefined : discovery.issue || discovery.board?.warnings[0];
  const board = <DiscoveryCards board={discovery.board} issue={demo ? "" : discovery.issue}
    onOpen={openDiscovery} onRefresh={() => void discovery.refresh()} />;
  const taskSheet = discovery.task && discovery.board
    ? <DiscoveryTask key={discovery.task.id} task={discovery.task} mode={discovery.board.mode} actor={discovery.board.actor}
        provider={preferences.provider} onProvider={preferences.pick} onTask={discovery.setTask} onBack={backToReport}
        onPromotion={promoteEpisode} onRefresh={async () => {
          const result = await discovery.refresh(discovery.id);
          return result?.selected ?? result?.tasks.find(item => item.id === discovery.id);
        }} />
    : <div className="ops-discovery-thread" data-testid="discovery-deep-link">
        <button type="button" className="ops-discovery-text ops-discovery-back" onClick={backToReport}>
          <ArrowLeft width={16} height={16} />运营简报
        </button>
        <p className="ops-discovery-notice" role="status">{discovery.issue
          || (discovery.board ? "找不到此待办，或剧集追更尚未开启。" : "正在读取邮件关联的待办…")}</p>
      </div>;

  return (
    <main className="ops-shell" data-testid="ops-shell">
      <SidebarNav mode={mode} packs={packs} activePackId={pack?.id} hasConversation={hasConversation}
        reportOpen={reportOpen || discoveryOpen} collapsed={collapsed} mobileOpen={sidebarOpen}
        onToggle={() => sidebarOpen ? closeSidebar() : setCollapsed((value) => !value)}
        onNavigate={navigate} onNew={newThread} onOpen={openPack} />
      {sidebarOpen && <button type="button" className="ops-rail-backdrop" tabIndex={-1} aria-label="关闭导航" onClick={closeSidebar} />}
      <div className="ops-stage" data-mode={mode} data-mobile-pane={mobilePane}
        data-split={canvasOpen || mode === "gallery" || Boolean(mode === "insights" && snapshot)} inert={sidebarOpen || undefined}>
        <button ref={sidebarTrigger} type="button" className="ops-icon-button ops-sidebar-open" data-testid="sidebar-open"
          aria-label="打开导航" title="打开导航" aria-expanded={sidebarOpen} aria-controls="ops-sidebar"
          onClick={() => setSidebarOpen(true)}><LayoutLeft width={20} height={20} /></button>
        {mode === "gallery" ? (
          <>
            <section className="ops-panel ops-primary-pane" data-testid="gallery-pane">
              <PanelHeader actions={<>{demoBadge}{modeToggle("companion", "对话", <ChatBubble width={14} height={14} />)}{themeControl}</>}>
                <h2>{modeLabels.gallery}</h2>
              </PanelHeader>
              {warningBanner}
              <GalleryPane key={galleryViewKey} packs={records} selected={galleryPackId} searched={Boolean(thread.records)} pending={!brief && !issue}
                onSelect={selectGalleryPack} onReset={workspace.clearRecords} />
            </section>
            <aside className="ops-panel ops-companion-pane ops-dock" aria-label="画廊对话">
              <PanelHeader actions={modeToggle("primary", "返回画廊", <ArrowLeft width={14} height={14} />)}>
                <h2>画廊对话</h2>
              </PanelHeader>
              {galleryPack && (
                <section className="ops-gallery-detail" aria-label={galleryPack.title}>
                  <header>
                    <div><p>{channelLabels[galleryPack.link.channel]}</p><h3>{galleryPack.title}</h3></div><PackBadge status={galleryPack.status} />
                    <button type="button" className="ops-icon-button" aria-label="关闭图文包详情" onClick={() => setGalleryPackId(undefined)}><Xmark width={16} height={16} /></button>
                  </header>
                  <PackActions key={galleryPack.id} pack={galleryPack} busy={running || working} archive onSave={workspace.saveChanges} />
                  <button type="button" className="ops-text-button ops-gallery-open" onClick={() => openPack(galleryPack)}>
                    打开双图画布 <ArrowUpRight width={14} height={14} />
                  </button>
                </section>
              )}
              <ChatThread key={workspace.key} turns={thread.turns} mode="gallery" blank={galleryBlank} onOpen={openPackById} {...chatActions} />
              <div className="ops-composer ops-composer-dock">{prompt}</div>
            </aside>
          </>
        ) : (
          <>
            <section className="ops-panel ops-primary-pane">
              <PanelHeader actions={<>{demoBadge}
                {mode === "morning" && <button type="button" className="ops-button ops-brief-toggle" data-testid="brief-toggle" aria-expanded={reportOpen || discoveryOpen} aria-controls="ops-morning-content"
                  onClick={toggleReport}>{reportOpen || discoveryOpen ? "返回创作" : "运营简报"}</button>}
                {canvasOpen && modeToggle("companion", "画布", <MediaImage width={14} height={14} />)}
                {mode === "studio" && pack && !canvasOpen && <button ref={canvasTrigger} type="button" className="ops-button ops-secondary" data-testid="canvas-open"
                  onClick={reopenCanvas}><MediaImage width={14} height={14} />画布</button>}
                {mode === "insights" && snapshot && modeToggle("companion", "快照", <MediaImage width={14} height={14} />)}
                {themeControl}</>}>
                {mode === "morning" ? <span className="ops-mobile-brand">Folio Ops</span> : <h2>{modeLabels[mode]}</h2>}
              </PanelHeader>
              {warningBanner}
              {mode === "morning" && (
                <div id="ops-morning-content" className="ops-content-scroll" ref={contentScroll} key={discoveryOpen ? discoveryId : "brief"}>{discoveryOpen ? taskSheet
                  : <MorningBrief brief={brief} packs={packs} onEpisode={pickEpisode} composer={prompt} reportOpen={reportOpen}
                    pendingTasks={pendingTasks} discoveryIssue={discoveryIssue} onToggleReport={toggleReport}
                    discovery={board} onGallery={() => navigate("gallery")} onInsights={() => navigate("insights")} />}</div>
              )}
              {mode === "studio" && <ChatThread key={workspace.key} turns={thread.turns} mode="studio" blank={studioBlank} onOpen={openPackById} {...chatActions} />}
              {mode === "insights" && (
                <ChatThread key={workspace.key} turns={thread.turns} mode="insights" onOpen={openPackById} {...chatActions} leading={
                  <InsightCards packs={insightPacks} filtered={Boolean(thread.insights)} demo={Boolean(demo)} dark={preferences.dark}
                    recommendation={thread.insights?.recommendation} onClear={workspace.clearInsights}
                    onOpen={(selected) => { setSnapshotId(selected.id); setMobilePane("companion"); }} onUse={useRecommendation} />} />
              )}
              {mode !== "morning" && <div className="ops-composer">{prompt}</div>}
            </section>
            {canvasOpen && pack && (
              <aside className="ops-panel ops-companion-pane ops-studio" data-testid="studio-pane">
                <PanelHeader actions={<>{modeToggle("primary", "返回对话", <ArrowLeft width={14} height={14} />)}
                  <button ref={canvasDismiss} type="button" className="ops-icon-button ops-canvas-close" aria-label="关闭画布" title="关闭画布" data-testid="canvas-close"
                    onClick={() => closeCanvas(pack.id)}><Xmark width={17} height={17} /></button>
                </>}>
                  <h2>双图画布</h2>
                </PanelHeader>
                <StudioPane key={pack.id} pack={pack} running={running} working={working}
                  onEdit={refine} onPolish={polish} onRegenerate={regenerate} onSave={workspace.saveChanges} />
              </aside>
            )}
            {mode === "insights" && snapshot && (
              <aside className="ops-panel ops-companion-pane ops-studio">
                <PanelHeader actions={<button type="button" className="ops-icon-button" aria-label="关闭图文快照" title="关闭图文快照"
                  onClick={() => { setSnapshotId(undefined); setMobilePane("primary"); }}><Xmark width={17} height={17} /></button>}>
                  <h2>图文快照</h2>
                </PanelHeader>
                <StudioPane key={snapshot.id} pack={snapshot} running={false} snapshot />
              </aside>
            )}
          </>
        )}
      </div>
    </main>
  );
}
