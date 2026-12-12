import { ArrowRight, BookStack, Calendar, GraphUp, MediaImage } from "iconoir-react";
import type { Brief, Episode, Pack, Provider } from "@/src/contracts/ops-types";
import { formatNumber, formatRate, imageAssets, imageModelLabel, sameDayInShanghai, summarize } from "./ops-data";

export function MorningBrief({ brief, packs, provider, onEpisode, onAssets, onInsights }: {
  brief?: Brief; packs: Pack[]; provider: Provider; onEpisode(episode: Episode): void; onAssets(): void; onInsights(): void;
}) {
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const episodes = brief?.episodes ?? [];
  const released = brief?.newReleases;
  const isNewRelease = (episode: Episode) => Boolean(released?.some((item) => item.workSlug === episode.workSlug && item.chapterSlug === episode.chapterSlug));
  const newEpisodes = released ? episodes.filter(isNewRelease) : episodes.filter(({ airedAt }) => airedAt && sameDayInShanghai(airedAt, today));
  const airedDatesKnown = episodes.length > 0 && episodes.every(({ airedAt }) => Boolean(airedAt));
  const datesKnown = Boolean(released) || newEpisodes.length > 0 || airedDatesKnown;
  const recommended = [...episodes].sort((a, b) => Number(isNewRelease(b)) - Number(isNewRelease(a)) || (Date.parse(b.airedAt ?? "") || 0) - (Date.parse(a.airedAt ?? "") || 0));
  const published = packs.filter((pack) => pack.publishedAt && sameDayInShanghai(pack.publishedAt, yesterday));
  const { totals, reported } = summarize(published);
  const cleared = packs.filter((pack) => imageAssets(pack).every((asset) => asset?.copyright?.status === "PASS")).length;
  const licensed = brief?.licenses.filter((license) => license.licenseStatus.startsWith("LICENSED_")
    && (!license.validUntil || Date.parse(license.validUntil) > today.getTime())).length ?? 0;
  const dateLabel = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "long" }).format(today);
  const modelLabel = imageModelLabel(provider, brief?.imageModels);

  return (
    <div className="ops-morning">
      <div className="ops-morning-heading">
        <div className="ops-morning-meta">
          <p className="ops-date"><Calendar width={14} height={14} />{dateLabel} <span>·</span> 上海</p>
          <span className="ops-brief-model" title={modelLabel} aria-label={`创作模型 ${modelLabel}`}>
            <i className={`ops-model-dot ${provider}`} aria-hidden="true" /><span>{modelLabel}</span>
          </span>
        </div>
        <h1>今天想让读者和谁聊聊？</h1>
      </div>
      <div className="ops-brief-grid">
        <div className="ops-kpi"><span>昨日发布 · 首轮试聊</span><strong>{reported ? formatNumber(totals.guestTurn1Users) : "—"}{reported > 0 && <small> 人</small>}</strong>
          <p>{reported ? `开聊率 ${formatRate(totals.guestTurn1Users, totals.clicks)}` : brief ? "暂无归因回执" : "正在读取简报"}</p></div>
        <div className="ops-kpi"><span>{released ? "今日新入库剧集" : "今日播出剧集"}</span><strong>{brief && datesKnown ? formatNumber(newEpisodes.length) : "—"}{brief && datesKnown && <small> 集</small>}</strong>
          <p>{newEpisodes.length ? newEpisodes.map(({ workTitle }) => workTitle).join(" · ") : datesKnown ? "可从近期周更中选题" : "暂无今日播出数据"}</p></div>
        <div className="ops-kpi"><span>双图检测通过 / 已授权</span><strong>{brief ? <>{formatNumber(cleared)} / <span data-testid="brief-license-count">{formatNumber(licensed)}</span></> : "—"}</strong>
          <p>图文包 / 作品{brief?.demo ? " · 演示数据" : ""}</p></div>
      </div>
      {reported > 0 && (
        <div className="ops-brief-funnel" aria-label="昨日发布图文累计转化">
          <span>昨日发布 · {reported}/{published.length} 包已回流</span>
          <div>{[["点击", totals.clicks], ["开聊", totals.guestTurn1Users], ["两轮", totals.guestTurn2Users], ["注册", totals.registeredUsers]].map(([stage, value], i) =>
            <span key={stage}>{i > 0 && <ArrowRight width={12} height={12} aria-hidden="true" />}{stage} <b>{formatNumber(Number(value))}</b></span>
          )}</div>
        </div>
      )}
      <section className="ops-brief-list" aria-label="出图文包">
        <h2>近期周更</h2>
        {recommended.length ? recommended.slice(0, 6).map((episode) => (
          <button type="button" className="ops-suggestion ops-episode" data-testid="brief-episode" onClick={() => onEpisode(episode)}
            key={`${episode.workSlug}:${episode.chapterSlug}`}>
            <span className="ops-suggestion-icon" data-tone="blue"><MediaImage width={17} height={17} /></span>
            <span className="ops-suggestion-text"><strong>{episode.workTitle} · 第 {episode.episode} 集</strong>
              <small>{episode.hook || episode.question || `与${episode.characterName}开启试聊`}</small></span>
            {isNewRelease(episode) && <span className="ops-tag" data-tone="green">新入库</span>}<code className="ops-suggestion-code">/pack</code><ArrowRight width={16} height={16} className="ops-suggestion-arrow" />
          </button>
        )) : <p className="ops-list-empty">{brief ? "内容源暂无近期剧集。" : "正在读取近期剧集…"}</p>}
      </section>
      <div className="ops-brief-commands">
        <button type="button" className="ops-suggestion" onClick={onAssets}>
          <span className="ops-suggestion-icon" data-tone="purple"><BookStack width={17} height={17} /></span>
          <span className="ops-suggestion-text"><strong>查看图文包与授权</strong></span>
          <code className="ops-suggestion-code">/assets</code><ArrowRight width={16} height={16} className="ops-suggestion-arrow" />
        </button>
        <button type="button" className="ops-suggestion" onClick={onInsights}>
          <span className="ops-suggestion-icon" data-tone="orange"><GraphUp width={17} height={17} /></span>
          <span className="ops-suggestion-text"><strong>复盘进站试聊数据</strong></span>
          <code className="ops-suggestion-code">/funnel</code><ArrowRight width={16} height={16} className="ops-suggestion-arrow" />
        </button>
      </div>
    </div>
  );
}
