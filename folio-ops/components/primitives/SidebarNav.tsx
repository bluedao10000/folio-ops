"use client";

import { ChatBubble, GraphUp, LayoutLeft, Page, Plus, ViewGrid, Xmark } from "iconoir-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import type { Mode, Pack } from "@/src/contracts/ops-types";
import { channelLabels, modeLabels } from "../site/ops-data";

const nav = [
  { key: "gallery", icon: ViewGrid },
  { key: "insights", icon: GraphUp },
  { key: "morning", icon: Page },
  { key: "studio", icon: ChatBubble, label: "当前会话" },
] as const;

export function SidebarNav({
  mode, packs, activePackId, hasConversation, reportOpen, collapsed, mobileOpen, onToggle, onNavigate, onNew, onOpen,
}: {
  mode: Mode; packs: Pack[]; activePackId?: string; collapsed: boolean;
  hasConversation: boolean; reportOpen: boolean; mobileOpen: boolean;
  onToggle(): void; onNavigate(mode: Mode): void; onNew(): void; onOpen(pack: Pack): void;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (mobileOpen) toggle.current?.focus();
  }, [mobileOpen]);

  function keepFocus(event: KeyboardEvent<HTMLElement>) {
    if (!mobileOpen || event.key !== "Tab") return;
    const buttons = event.currentTarget.querySelectorAll("button");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    const edge = event.shiftKey ? first : last;
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  const toggleLabel = !mobileOpen && collapsed ? "展开侧栏" : "收起侧栏";
  return (
    <aside id="ops-sidebar" className="ops-sidebar" data-collapsed={collapsed} data-mobile-open={mobileOpen}
      role={mobileOpen ? "dialog" : undefined} aria-modal={mobileOpen || undefined}
      aria-label="Folio Ops 工作视图" onKeyDown={keepFocus}>
      <div className="ops-sidebar-brand">
        <strong className="ops-sidebar-copy">Folio Ops</strong>
        <button ref={toggle} type="button" className="ops-icon-button ops-sidebar-toggle" onClick={onToggle}
          aria-label={toggleLabel} aria-expanded={mobileOpen || !collapsed} title={toggleLabel}>
          {mobileOpen ? <Xmark width={18} height={18} /> : <LayoutLeft width={18} height={18} />}
        </button>
      </div>
      <button type="button" className="ops-new-button" aria-label="新建会话" onClick={onNew} title="新建会话 (Ctrl / ⌘ + K)">
        <Plus width={17} height={17} /> <span className="ops-sidebar-copy">新建会话</span><kbd className="ops-sidebar-copy">⌘ K</kbd>
      </button>
      <nav className="ops-nav" aria-label="工作视图">
        {nav.filter(({ key }) => key !== "studio" || hasConversation).map((item) => {
          const { key, icon: Icon } = item;
          const label = "label" in item ? item.label : modeLabels[key];
          const current = mode === key && (key !== "morning" || reportOpen);
          return <button type="button" key={key} data-testid={`mode-${key}`} className="ops-nav-button" aria-current={current ? "page" : undefined}
            onClick={() => onNavigate(key)} aria-label={label} title={label}>
            <Icon width={17} height={17} aria-hidden="true" /><span className="ops-sidebar-copy">{label}</span>
          </button>;
        })}
      </nav>
      {packs.length > 0 && <div className="ops-recents">
        <h2>最近图文包</h2>
        {packs.slice(0, 12).map((pack) => (
          <button type="button" key={pack.id} className="ops-recent" data-testid="recent-pack" aria-current={mode === "studio" && pack.id === activePackId ? "true" : undefined}
            onClick={() => onOpen(pack)} title={`${pack.title} · ${channelLabels[pack.link.channel]}`}>
            <ChatBubble width={15} height={15} aria-hidden="true" />
            <span>{pack.title}</span>
          </button>
        ))}
      </div>}
    </aside>
  );
}
