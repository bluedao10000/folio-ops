"use client";

import { useRef, type ReactNode } from "react";
import { ArrowRight, GraphUp, ViewGrid, WarningCircle } from "iconoir-react";
import type { Brief, Episode, Pack } from "@/src/contracts/ops-types";
import { Newsroom, useNewsroom } from "./Newsroom";
import { formatNumber, formatRate, sameDayInShanghai, summarize } from "./ops-data";

function EpisodeList({ episodes, onEpisode, isNewRelease }: {
  episodes: Episode[];
  onEpisode(episode: Episode): void;
  isNewRelease?(episode: Episode): boolean;
}) {
  return (
    <ul className="ops-episode-list">
      {episodes.map((episode) => (
        <li key={`${episode.workSlug}:${episode.chapterSlug}`}>
          <button type="button" className="ops-episode-link" data-testid="brief-episode" onClick={() => onEpisode(episode)}>
            <span className="ops-episode-copy">
              <strong>{episode.workTitle} · 第 {episode.episode} 集</strong>
              <small>{episode.hook.trim() || episode.question.trim() || `与${episode.characterName}开启试聊`}</small>
            </span>
            {isNewRelease?.(episode) && <span className="ops-episode-new">新入库</span>}
            <ArrowRight width={14} height={14} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MorningBrief({
  brief, packs, composer, reportOpen, onToggleReport, onEpisode, onGallery, onInsights, discovery, pendingTasks = 0, discoveryIssue,
}: {
  brief?: Brief;
  packs: Pack[];
  composer: ReactNode;
  reportOpen: boolean;
  onToggleReport(): void;
  onEpisode(episode: Episode): void;
  onGallery(): void;
  onInsights(): void;
  discovery?: ReactNode;
  pendingTasks?: number;
  discoveryIssue?: string;
}) {
  const newsroom = useNewsroom();
  const focusReport = useRef(false);
  const episodes = brief?.episodes ?? [];
  const released = brief?.newReleases;
  const isNewRelease = (episode: Episode) => Boolean(released?.some(
    (item) => item.workSlug === episode.workSlug && item.chapterSlug === episode.chapterSlug,
  ));
  const recommended = [...episodes].sort((a, b) =>
    Number(isNewRelease(b)) - Number(isNewRelease(a)) || (Date.parse(b.airedAt ?? "") || 0) - (Date.parse(a.airedAt ?? "") || 0),
  );

  if (!reportOpen) {
    const notices = [
      newsroom.pending > 0 && `编辑部 ${newsroom.pending} 项待决策`,
      pendingTasks > 0 && `剧集 ${pendingTasks} 项待处理`,
      newsroom.error && "编辑部连接异常",
      newsroom.actionIssue && "编辑部操作需核对",
      discoveryIssue && "剧集待办有异常",
    ].filter(Boolean);
    return (
      <section className="ops-welcome" id="ops-welcome" aria-labelledby="ops-welcome-title">
        <h1 id="ops-welcome-title">今天想做哪一集？</h1>
        <div className="ops-welcome-composer">{composer}</div>
        {recommended.length > 0 && (
          <nav className="ops-welcome-episodes" aria-label="剧集建议">
            <EpisodeList episodes={recommended.slice(0, 3)} onEpisode={onEpisode} />
          </nav>
        )}
        {notices.length > 0 && (
          <div className="ops-welcome-notice">
            <button type="button" aria-label={`查看运营简报，${notices.join("，")}`} onClick={() => {
              focusReport.current = true;
              onToggleReport();
            }}>
              <WarningCircle width={14} height={14} aria-hidden="true" />
              <span>{notices.join(" · ")}</span>
              <ArrowRight width={13} height={13} aria-hidden="true" />
            </button>
          </div>
        )}
      </section>
    );
  }

  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const newEpisodes = released
    ? episodes.filter(isNewRelease)
    : episodes.filter(({ airedAt }) => airedAt && sameDayInShanghai(airedAt, today));
  const airedDatesKnown = episodes.length > 0 && episodes.every(({ airedAt }) => Boolean(airedAt));
  const datesKnown = Boolean(released) || newEpisodes.length > 0 || airedDatesKnown;
  const published = packs.filter((pack) => pack.publishedAt && sameDayInShanghai(pack.publishedAt, yesterday));
  const { totals, reported } = summarize(published);
  const drafts = packs.filter(({ status }) => status === "DRAFT").length;
  const dateLabel = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "long",
  }).format(today);
  const funnel = [
    { stage: "点击", value: totals.clicks },
    { stage: "开聊", value: totals.guestTurn1Users },
    { stage: "两轮", value: totals.guestTurn2Users },
    { stage: "注册", value: totals.registeredUsers },
  ];

  return (
    <section className="ops-brief-report" id="ops-report" aria-labelledby="ops-report-title">
      <header className="ops-report-heading">
        <p>{dateLabel} · 上海</p>
        <h1 id="ops-report-title" tabIndex={-1} ref={(title) => {
          if (title && focusReport.current) {
            focusReport.current = false;
            title.focus();
          }
        }}>运营简报</h1>
      </header>
      <dl className="ops-brief-stats">
        <div>
          <dt>昨日发布 · 首轮试聊</dt>
          <dd><strong>{reported ? `${formatNumber(totals.guestTurn1Users)} 人` : "—"}</strong>
            <small>{reported ? `开聊率 ${formatRate(totals.guestTurn1Users, totals.clicks)}` : brief ? "暂无归因回执" : "正在读取简报"}</small></dd>
        </div>
        <div>
          <dt>{released ? "今日新入库剧集" : "今日播出剧集"}</dt>
          <dd><strong>{brief && datesKnown ? `${formatNumber(newEpisodes.length)} 集` : "—"}</strong>
            <small>{newEpisodes.length ? newEpisodes.map(({ workTitle }) => workTitle).join(" · ") : datesKnown ? "可从近期剧集中选题" : "暂无今日播出数据"}</small></dd>
        </div>
        <div>
          <dt>画廊图文包</dt>
          <dd><strong>{brief ? `${formatNumber(packs.length)} 套` : "—"}</strong>
            {drafts > 0 && <small>{drafts} 套草稿</small>}</dd>
        </div>
      </dl>
      {reported > 0 && (
        <div className="ops-brief-funnel" aria-label="昨日发布图文累计转化">
          <span>昨日发布 · {reported}/{published.length} 包已回流</span>
          <ol>
            {funnel.map(({ stage, value }, index) => (
              <li key={stage}>{index > 0 && <ArrowRight width={12} height={12} aria-hidden="true" />}
                {stage} <b>{formatNumber(value)}</b></li>
            ))}
          </ol>
        </div>
      )}
      <Newsroom {...newsroom} />
      {discovery}
      <section className="ops-brief-list" aria-labelledby="ops-brief-episodes-title">
        <h2 id="ops-brief-episodes-title">{newEpisodes.length ? "今日选题与近期剧集" : "近期剧集"}</h2>
        {recommended.length > 0
          ? <EpisodeList episodes={recommended.slice(0, 6)} onEpisode={onEpisode} isNewRelease={isNewRelease} />
          : <p className="ops-list-empty">{brief ? "内容源暂无近期剧集。" : "正在读取近期剧集…"}</p>}
      </section>
      <nav className="ops-brief-commands" aria-label="运营工具">
        <button type="button" onClick={onGallery}>
          <ViewGrid width={16} height={16} aria-hidden="true" />画廊
          <ArrowRight width={14} height={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={onInsights}>
          <GraphUp width={16} height={16} aria-hidden="true" />复盘试聊数据
          <ArrowRight width={14} height={14} aria-hidden="true" />
        </button>
      </nav>
    </section>
  );
}
