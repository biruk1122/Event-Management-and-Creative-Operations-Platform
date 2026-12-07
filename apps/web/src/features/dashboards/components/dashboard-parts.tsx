"use client";

import type { Route } from "next";
import Link from "next/link";
import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { components } from "@event-platform/api-client";
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  CalendarRange,
  FolderKanban,
  Hash,
  ListTodo,
  Megaphone,
  Receipt,
  SquareCheckBig,
  Video,
  type LucideIcon,
} from "lucide-react";
import { formatInZone } from "@/lib/app-timezone";
import type { DashboardPanel } from "../lib/dashboard-presentation";
import type { Tone } from "../lib/dashboard-layout";
import { DashboardHeader, HEADER_ACTIONS_ID } from "./dashboard-intro";
import styles from "./dashboard-workspace.module.css";

type Schemas = components["schemas"];
export type Item = Schemas["DashboardItem"];
type List = { items: Item[]; hasMore: boolean };

export function cx(...names: (string | false | null | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

/** A card's list payload, when it has one. */
export function listOf(panel: DashboardPanel | undefined): List | null {
  if (!panel || !("data" in panel) || !panel.data) return null;
  const data = panel.data as Partial<List>;
  return Array.isArray(data.items) && typeof data.hasMore === "boolean"
    ? (data as List)
    : null;
}

/** A card's count: an explicit total, else the bounded list length. */
export function valueOf(panel: DashboardPanel | undefined): string | null {
  if (!panel || !("data" in panel) || !panel.data) return null;
  const data = panel.data as { count?: unknown };
  if (typeof data.count === "number") return String(data.count);
  const list = listOf(panel);
  return list ? `${list.items.length}${list.hasMore ? "+" : ""}` : null;
}

export function hasData(panel: DashboardPanel | undefined) {
  return (
    !!panel &&
    (panel.state === "ready" ||
      panel.state === "empty" ||
      panel.state === "partial")
  );
}

const SPECIAL_LABELS: Record<string, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
};
export function humanize(value: string) {
  if (SPECIAL_LABELS[value]) return SPECIAL_LABELS[value];
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const KIND_LABELS: Record<string, string> = {
  TODO: "To-Do",
  TASK_ACTIVITY: "Task activity",
  CAMPAIGN_ACTIVITY: "Campaign activity",
  PERSONAL: "Personal event",
};

/* ---------- EAT date formatting ---------- */
const day = (iso: string) =>
  formatInZone(iso, { month: "short", day: "numeric", year: "numeric" });
const shortDay = (iso: string) =>
  formatInZone(iso, { month: "short", day: "numeric" });
const time = (iso: string) =>
  formatInZone(iso, { hour: "numeric", minute: "2-digit" });

/** The date line of a dashboard item, always in EAT (or floating when the
 * source has no time zone). */
export function itemWhen(item: Item): string {
  if (item.dueAt) return `Due ${day(item.dueAt)} · ${time(item.dueAt)} EAT`;
  if (item.startAt && item.endAt) {
    return day(item.startAt) === day(item.endAt)
      ? `${day(item.startAt)} · ${time(item.startAt)} – ${time(item.endAt)} EAT`
      : `${shortDay(item.startAt)} → ${day(item.endAt)} · EAT`;
  }
  if (item.startAt)
    return `Starts ${day(item.startAt)} · ${time(item.startAt)} EAT`;
  if (item.endAt) return `Ends ${day(item.endAt)} · ${time(item.endAt)} EAT`;
  if (item.dueDate)
    return `Due ${item.dueDate}${item.dueTime ? ` at ${item.dueTime}` : ""} (floating date/time; no timezone)`;
  if (item.occurredAt)
    return `${humanize(item.activityType ?? "Activity")} · ${day(item.occurredAt)} · ${time(item.occurredAt)} EAT`;
  return "";
}

/** An instant as "2026-12-07 19:04 EAT". */
export function refreshedAt(iso: string) {
  const local = formatInZone(iso, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  // "12/07/2026, 19:04" -> "2026-12-07 19:04"
  const match = /(\d{2})\/(\d{2})\/(\d{4}),? (\d{2}:\d{2})/.exec(local);
  return match
    ? `${match[3]}-${match[1]}-${match[2]} ${match[4]} EAT`
    : `${local} EAT`;
}

/** A calendar day (YYYY-MM-DD, already an EAT day) as "Mon, 7 Dec 2026". */
export function longDay(value: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(new Date(`${value}T00:00:00Z`));
  const read = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${read("weekday")}, ${read("day")} ${read("month")} ${read("year")}`;
}

/* ---------- Header ---------- */
const noSubscription = () => () => {};
/**
 * Renders the dashboard header. With `inPage`, the page has already
 * server-rendered the header (title and description), so only the actions
 * are portalled into its slot once mounted; otherwise (standalone use, such
 * as tests) a complete header is rendered here.
 */
export function DashboardHeaderSlot({
  intro,
  actions,
  inPage,
}: {
  intro: ReactNode;
  actions?: ReactNode;
  inPage: boolean;
}) {
  const slot = useSyncExternalStore(
    noSubscription,
    () => (inPage ? document.getElementById(HEADER_ACTIONS_ID) : null),
    () => null,
  );
  if (inPage) return slot && actions ? createPortal(actions, slot) : null;
  return <DashboardHeader intro={intro} actions={actions} />;
}

/* ---------- Shared bits ---------- */
const kindIcons: Record<string, LucideIcon> = {
  TASK: SquareCheckBig,
  TASK_ACTIVITY: Activity,
  EVENT: CalendarRange,
  MEETING: Video,
  PROJECT: FolderKanban,
  TODO: ListTodo,
  PERSONAL: CalendarDays,
  REMINDER: CalendarDays,
  CHANNEL: Hash,
  CAMPAIGN_ACTIVITY: Megaphone,
  EXPENSE: Receipt,
};

export function SectionHead({
  id,
  title,
  subtitle,
  as: Heading = "h2",
}: {
  id: string;
  title: string;
  subtitle?: string | undefined;
  as?: "h2" | "h3";
}) {
  return (
    <div className={styles.panelTitleBlock}>
      <Heading id={id} className={styles.sectionTitle}>
        {title}
      </Heading>
      {subtitle ? <span className={styles.subtitle}>{subtitle}</span> : null}
    </div>
  );
}

/** Explains a card that is not showing results, with a retry when allowed. */
export function PanelState({
  panel,
  title,
  onRetry,
  refreshing,
}: {
  panel: DashboardPanel;
  title: string;
  onRetry?: (() => void) | undefined;
  refreshing?: boolean | undefined;
}) {
  if (panel.state === "loading")
    return <span role="status">Loading {title.toLowerCase()}…</span>;
  if (panel.state === "disconnected") return <span>Not connected</span>;
  if (panel.state !== "unavailable" && panel.state !== "partial") return null;
  const retryable =
    panel.state === "unavailable"
      ? panel.retryable
      : panel.retryable ||
        Object.values(panel.sources ?? {}).some(
          (source) => source.state === "unavailable" && source.retryable,
        );
  return (
    <span className={styles.chips}>
      <span role="status">
        {panel.state === "partial"
          ? "Some sources could not be loaded"
          : "Unavailable"}
        {panel.requestId ? ` · Ref ${panel.requestId}` : ""}
      </span>
      {retryable && onRetry ? (
        <button
          type="button"
          className={styles.inlineAction}
          aria-label={`Retry ${title.toLowerCase()}`}
          aria-disabled={refreshing}
          onClick={() => {
            if (!refreshing) onRetry();
          }}
        >
          Retry
        </button>
      ) : null}
    </span>
  );
}

/* ---------- KPI tile ---------- */
export function KpiTile({
  title,
  color,
  panel,
  href,
  stale,
  onRetry,
  refreshing,
  summaryOnly = false,
}: {
  title: string;
  color: string;
  panel: DashboardPanel;
  href?: Route | undefined;
  stale: boolean;
  onRetry?: (() => void) | undefined;
  refreshing?: boolean | undefined;
  /** The same card is also shown as a panel below: the tile then only
   * summarises it (no heading, state text or retry of its own). */
  summaryOnly?: boolean;
}) {
  const value = hasData(panel) ? valueOf(panel) : null;
  const Label = summaryOnly ? "p" : "h3";
  return (
    <div
      data-slot={summaryOnly ? undefined : "card"}
      className={cx(styles.kpi, href && styles.kpiLinked)}
    >
      <div className={styles.kpiTop}>
        <span
          aria-hidden="true"
          className={styles.kpiDot}
          style={{ background: color }}
        />
        {href ? (
          <ArrowUpRight aria-hidden="true" size={14} color="#B09199" />
        ) : null}
      </div>
      <span
        className={cx(styles.kpiValue, value !== null && "tabular-nums")}
        aria-hidden={value === null ? true : undefined}
      >
        {value ?? (panel.state === "loading" ? "…" : "—")}
      </span>
      <Label className={styles.kpiLabel}>
        {href ? (
          <Link href={href} className={cx(styles.stretched, styles.plain)}>
            {title}
          </Link>
        ) : (
          title
        )}
      </Label>
      {stale && !summaryOnly ? (
        <span className={styles.subtle}>Stale</span>
      ) : null}
      {!summaryOnly && (value === null || panel.state === "partial") ? (
        <span className={styles.subtle}>
          <PanelState
            panel={panel}
            title={title}
            onRetry={onRetry}
            refreshing={refreshing}
          />
        </span>
      ) : null}
    </div>
  );
}

/* ---------- Summary row (Today, Finance, Communication) ---------- */
export function SummaryRow({
  title,
  detail,
  value,
  href,
  initials,
  tone,
  panel,
  onRetry,
  refreshing,
  stale,
}: {
  title: string;
  detail: ReactNode;
  value: string | null;
  href?: Route | undefined;
  initials?: string | undefined;
  tone?: Tone | undefined;
  panel: DashboardPanel;
  onRetry?: (() => void) | undefined;
  refreshing?: boolean | undefined;
  stale: boolean;
}) {
  const ready = hasData(panel);
  return (
    <div data-slot="card" className={styles.summary}>
      {initials ? (
        <span
          aria-hidden="true"
          className={cx(
            styles.initials,
            tone === "amber" ? styles.toneAmber : styles.toneBlue,
          )}
        >
          {initials}
        </span>
      ) : null}
      <div className={styles.summaryText}>
        <h3 className={styles.summaryTitle}>
          {href ? (
            <Link href={href} className={cx(styles.stretched, styles.plain)}>
              {title}
            </Link>
          ) : (
            title
          )}
        </h3>
        <span className={styles.subtle}>
          {ready ? detail : null}
          {stale ? " · Stale" : ""}
          {!ready || panel.state === "partial" ? (
            <PanelState
              panel={panel}
              title={title}
              onRetry={onRetry}
              refreshing={refreshing}
            />
          ) : null}
        </span>
      </div>
      {ready && value !== null ? (
        <span className={cx(styles.summaryCount, "tabular-nums")}>{value}</span>
      ) : (
        <span className={styles.summaryDash}>—</span>
      )}
    </div>
  );
}

/** "No matching items", the first titles, or empty-source names. */
export function listDetail(panel: DashboardPanel): string {
  const list = listOf(panel);
  if (!list) return "";
  if (list.items.length === 0) {
    const sources =
      "sources" in panel && panel.sources
        ? Object.entries(panel.sources)
            .filter(([, source]) => source.state !== "denied")
            .map(([name]) => name)
        : [];
    if (sources.length > 1) {
      const names = sources.map((name, index) =>
        index === 0 ? humanize(name) : name.toLowerCase(),
      );
      return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}: none`;
    }
    return "No matching items";
  }
  const titles = list.items.slice(0, 2).map((item) => item.title);
  return `${titles.join(", ")}${list.items.length > 2 || list.hasMore ? "…" : ""}`;
}

/* ---------- Item rows ---------- */
export function ItemRows({ list }: { list: List }) {
  if (list.items.length === 0)
    return <p className={styles.empty}>No matching items.</p>;
  return (
    <ul className={styles.rows}>
      {list.items.map((item) => {
        const Icon = kindIcons[item.kind] ?? SquareCheckBig;
        const reasons = item.attentionReasons ?? [];
        const showStatus =
          item.status &&
          !(item.status === "BLOCKED" && reasons.includes("BLOCKED"));
        return (
          <li key={`${item.kind}-${item.id}`} className={styles.row}>
            <span aria-hidden="true" className={styles.rowIcon}>
              <Icon size={16} />
            </span>
            <div className={styles.rowText}>
              <span className={styles.rowTitle}>{item.title}</span>
              <span className={styles.subtle}>
                {item.kind !== "TASK"
                  ? `${KIND_LABELS[item.kind] ?? humanize(item.kind)}${itemWhen(item) ? " · " : ""}`
                  : ""}
                {itemWhen(item)}
              </span>
            </div>
            <div className={styles.pills}>
              {showStatus ? (
                <span
                  className={cx(
                    styles.statusPill,
                    item.status === "UNDER_REVIEW" && styles.statusReview,
                  )}
                >
                  {humanize(item.status!)}
                </span>
              ) : null}
              {reasons
                .filter((reason) => reason !== "UNDER_REVIEW")
                .map((reason) => (
                  <span
                    key={reason}
                    className={cx(styles.statusPill, styles.statusAlert)}
                  >
                    {humanize(reason)}
                  </span>
                ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Tabbed list panel ("Needs attention") ---------- */
export type ListTab = {
  key: string;
  label: string;
  panel: DashboardPanel;
  linkLabel: string;
  href?: Route | undefined;
};

export function TabbedListPanel({
  id,
  title,
  tabs,
  className,
  onRetry,
  refreshing,
  staleKeys,
}: {
  id: string;
  title: string;
  tabs: ListTab[];
  className?: string | undefined;
  onRetry?: ((key: string) => void) | undefined;
  refreshing?: boolean | undefined;
  staleKeys: string[];
}) {
  const [selected, setSelected] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const baseId = useId();
  const index = Math.min(selected, tabs.length - 1);
  const current = tabs[index]!;
  const list = listOf(current.panel);
  const scope =
    "scope" in current.panel && current.panel.scope
      ? `Scope: ${current.panel.scope}`
      : undefined;
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + tabs.length) % tabs.length;
    setSelected(next);
    tabRefs.current[next]?.focus();
  };
  return (
    <section
      data-slot="card"
      aria-labelledby={id}
      className={cx(styles.panel, className)}
    >
      <div className={styles.panelHead}>
        <SectionHead id={id} title={title} subtitle={scope} />
        {tabs.length > 1 ? (
          <div
            role="tablist"
            aria-label={`${title} lists`}
            className={cx(styles.segmented, styles.segmentedSmall)}
          >
            {tabs.map((tab, position) => (
              <button
                key={tab.key}
                ref={(element) => {
                  tabRefs.current[position] = element;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${tab.key}`}
                aria-selected={position === index}
                aria-controls={`${baseId}-panel`}
                tabIndex={position === index ? 0 : -1}
                className={cx(
                  styles.segment,
                  position === index && styles.segmentActive,
                )}
                onClick={() => setSelected(position)}
                onKeyDown={move}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div
        id={`${baseId}-panel`}
        role={tabs.length > 1 ? "tabpanel" : undefined}
        aria-labelledby={
          tabs.length > 1 ? `${baseId}-tab-${current.key}` : undefined
        }
        className={styles.section}
      >
        {staleKeys.includes(current.key) ? (
          <span className={styles.subtle}>Stale · refresh to update</span>
        ) : null}
        {list ? <ItemRows list={list} /> : null}
        {!hasData(current.panel) || current.panel.state === "partial" ? (
          <span className={styles.subtle}>
            <PanelState
              panel={current.panel}
              title={current.label}
              onRetry={onRetry ? () => onRetry(current.key) : undefined}
              refreshing={refreshing}
            />
          </span>
        ) : null}
      </div>
      {list?.hasMore || (current.href && hasData(current.panel)) ? (
        <div className={styles.panelFoot}>
          {list?.hasMore ? (
            <span className={styles.subtle}>
              More items available in the source workspace.
            </span>
          ) : null}
          {current.href && hasData(current.panel) ? (
            <Link href={current.href} className={styles.footLink}>
              {current.linkLabel} →
            </Link>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
