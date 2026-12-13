import { ArrowRight, Calendar, CheckCircle, Link, Sparks, WarningCircle } from "iconoir-react";
import type { Task } from "@/src/contracts/discovery";
import type { DiscoveryBoard } from "./useDiscovery";

const statusLabels: Record<Task["status"], string> = {
  pending: "待领取", review: "待核实", claimed: "编辑中", published: "已发布", ignored: "已忽略", withdrawn: "已撤回",
};

export function taskStatus(task: Task) {
  return task.status === "published" && task.kind !== "episode"
    ? task.kind === "hot" ? "已收录" : "已绑定"
    : statusLabels[task.status];
}

export function taskRank(task: Task) {
  if (!task.rank) return;
  const rise = task.rankDelta ?? 0;
  return `Bangumi 第 ${task.rank} 名${rise ? ` · ${rise > 0 ? "上升" : "下降"} ${Math.abs(rise)} 位` : ""}`;
}

export function shanghaiTime(raw?: string) {
  if (!raw || !Number.isFinite(Date.parse(raw))) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(raw));
}

export function sourceLink(raw?: string) {
  if (!raw?.startsWith("https://")) return;
  try {
    const link = new URL(raw);
    if (!link.username && !link.password) return link.href;
  } catch {}
}

export function taskTitle(task: Task) {
  return task.episode ? `${task.title} · 第 ${task.episode} 集` : task.title;
}

const groups = [
  { id: "updates", label: "待更新", icon: Calendar, keep: (task: Task) => task.kind === "episode" && ["pending", "claimed"].includes(task.status) },
  { id: "hot", label: "热门候选", icon: Sparks, keep: (task: Task) => task.kind === "hot" && ["pending", "claimed"].includes(task.status) },
  { id: "review", label: "待核实", icon: WarningCircle, keep: (task: Task) => task.status === "review" && task.kind !== "mapping" && task.kind !== "hot" },
  { id: "mapping", label: "待绑定作品", icon: Link, keep: (task: Task) => task.kind === "mapping" && ["pending", "review", "claimed"].includes(task.status) },
  { id: "history", label: "已处理", icon: CheckCircle, keep: (task: Task) => ["published", "withdrawn", "ignored"].includes(task.status) },
] as const;

function TaskCard({ task, open }: { task: Task; open(id: string): void }) {
  const title = taskTitle(task);
  const time = shanghaiTime(task.airedAt);
  const details = taskRank(task) ?? (time ? `${time} · 国内播出`
    : task.kind === "mapping" ? "核对 Bangumi 对应季度" : "核对正片分集来源");
  return (
    <a className="ops-discovery-card" data-testid="discovery-task" data-task-id={task.id} data-status={task.status}
      href={`?task=${encodeURIComponent(task.id)}`}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open(task.id);
      }}>
      <div><strong>{title}</strong><small>{details}{task.assignee && ` · ${task.assignee}`}</small></div>
      <span className="ops-discovery-task-status">{taskStatus(task)}</span>
      <ArrowRight width={15} height={15} aria-hidden="true" />
    </a>
  );
}

export function DiscoveryCards({ board, issue, onOpen, onRefresh }: {
  board?: DiscoveryBoard; issue: string; onOpen(id: string): void; onRefresh(): void;
}) {
  if ((!board || board.mode === "off") && !issue) return null;
  const batches = groups.map(group => ({ ...group, tasks: board?.tasks.filter(group.keep) ?? [] }));
  return (
    <section className="ops-discovery-board" aria-labelledby="discovery-board-title" data-testid="discovery-board">
      <div className="ops-discovery-heading">
        <div><h2 id="discovery-board-title">剧集待办</h2>
          {board?.lastSuccessAt && <p>最近对账 {shanghaiTime(board.lastSuccessAt)}</p>}
        </div>
        <button type="button" className="ops-button ops-secondary" onClick={onRefresh}>刷新待办</button>
      </div>
      {board?.mode === "shadow" && <p className="ops-discovery-notice">当前为试运行，可查看对账结果。</p>}
      {[issue, ...board?.warnings ?? []].filter(Boolean).map((message, index) => (
        <p className="ops-discovery-notice" role="status" key={index}><WarningCircle width={15} height={15} />{message}</p>
      ))}
      {batches.every(({ tasks }) => !tasks.length) && !issue && <p className="ops-list-empty">暂无剧集待办。</p>}
      {batches.filter(({ tasks }) => tasks.length).map(({ id, tasks, label, icon: Icon }) => (
        <details className="ops-discovery-group" key={id} open={id === "history" ? undefined : true}>
          <summary><Icon width={16} height={16} aria-hidden="true" />{label} <span>{tasks.length}</span></summary>
          <div className="ops-discovery-cards">{tasks.map(task => <TaskCard key={task.id} task={task} open={onOpen} />)}</div>
        </details>
      ))}
    </section>
  );
}
