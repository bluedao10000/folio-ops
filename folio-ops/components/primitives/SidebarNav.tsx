"use client";

import { BookStack, ChatBubble, GraphUp, LayoutLeft, MediaImage, Plus, SunLight } from "iconoir-react";
import type { Mode, Pack } from "@/src/contracts/ops-types";
import { channelLabels, modeLabels, packName } from "../site/ops-data";

const nav = [
  { key: "morning", icon: SunLight, tone: "blue" },
  { key: "studio", icon: MediaImage, tone: "green" },
  { key: "assets", icon: BookStack, tone: "purple" },
  { key: "insights", icon: GraphUp, tone: "orange" },
] as const;

export function SidebarNav({
  mode, packs, activePackId, collapsed, onToggle, onNavigate, onNew, onOpen,
}: {
  mode: Mode; packs: Pack[]; activePackId?: string; collapsed: boolean;
  onToggle(): void; onNavigate(mode: Mode): void; onNew(): void; onOpen(pack: Pack): void;
}) {
  return (
    <aside className={`ops-sidebar ops-window${collapsed ? " is-collapsed" : ""}`} aria-label="Folio Ops 工作视图">
      <div className="ops-sidebar-brand">
        <span className="ops-monogram" aria-hidden="true">F</span>
        <div className="ops-sidebar-copy"><strong>Folio Ops</strong><small>时光运营工作台</small></div>
        <button type="button" className="ops-icon-button ops-sidebar-toggle" onClick={onToggle}
          aria-label={collapsed ? "展开侧栏" : "收起侧栏"} aria-expanded={!collapsed} title={collapsed ? "展开侧栏" : "收起侧栏"}>
          <LayoutLeft width={16} height={16} />
        </button>
      </div>
      <button type="button" className="ops-new-button" aria-label="新建会话" onClick={onNew} title="新建会话 (Ctrl / ⌘ + K)">
        <Plus width={17} height={17} /> <span className="ops-sidebar-copy">新建会话</span><kbd className="ops-sidebar-copy">⌘ K</kbd>
      </button>
      <nav className="ops-nav" aria-label="工作视图">
        {nav.map(({ key, icon: Icon, tone }) => (
          <button type="button" key={key} data-testid={`mode-${key}`} data-tone={tone} className="ops-nav-button" aria-current={mode === key ? "page" : undefined}
            onClick={() => onNavigate(key)} aria-label={modeLabels[key]} title={modeLabels[key]}>
            <Icon width={17} height={17} aria-hidden="true" /><span className="ops-sidebar-copy">{modeLabels[key]}</span>
          </button>
        ))}
      </nav>
      <div className="ops-recents">
        <h2>最近图文包</h2>
        {packs.length ? packs.slice(0, 12).map((pack) => (
          <button type="button" key={pack.id} className="ops-recent" data-testid="recent-pack" aria-current={mode === "studio" && pack.id === activePackId ? "true" : undefined}
            onClick={() => onOpen(pack)} title={`${pack.title} · ${channelLabels[pack.link.channel]}`}>
            <ChatBubble width={15} height={15} aria-hidden="true" />
            <span><strong>{pack.title}</strong><small>{packName(pack)}</small></span>
          </button>
        )) : <p className="ops-recent-zero">还没有图文包</p>}
      </div>
      <div className="ops-sidebar-foot ops-sidebar-copy"><span className="ops-pi-avatar" aria-hidden="true">π</span> Pi Agent</div>
    </aside>
  );
}
