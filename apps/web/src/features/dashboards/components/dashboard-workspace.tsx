"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronRight, RefreshCw, SlidersHorizontal } from "lucide-react";
import type { components } from "@event-platform/api-client";
import { destinations } from "@/components/shell/navigation";
import {
  canEnter,
  visibleCards,
  type Audience,
  type DashboardAccess,
  type DashboardPanel,
} from "../lib/dashboard-presentation";
import {
  analyticsMeasures,
  attentionTabs,
  communicationRows,
  departmentAreas,
  employeeCommunicationRows,
  employeeKpis,
  financeRows,
  managementKpis,
  todayRows,
} from "../lib/dashboard-layout";
import { dashboardContext } from "../lib/dashboard-context";
import {
  dashboardFilterError,
  defaultDashboardFilters,
  type DashboardFilters,
} from "../lib/dashboard-selection";
import { AnalyticsMeasure } from "./dashboard-analytics";
import { DashboardIntro } from "./dashboard-intro";
import {
  DashboardHeaderSlot,
  KpiTile,
  SectionHead,
  SummaryRow,
  TabbedListPanel,
  cx,
  hasData,
  itemWhen,
  listDetail,
  listOf,
  longDay,
  refreshedAt,
  valueOf,
} from "./dashboard-parts";
import styles from "./dashboard-workspace.module.css";

type Schemas = components["schemas"];

export interface DashboardWorkspaceProps {
  access: DashboardAccess | null;
  audience: Audience;
  accessStatus?: "ready" | "checking" | "error" | "signedOut";
  /** The page has server-rendered the header; only portal its actions. */
  headerInPage?: boolean;
  /** A request-level failure shown under the controls. */
  alert?: ReactNode;
  panels?: Record<string, DashboardPanel>;
  day?: string;
  asOf?: string | undefined;
  filters?: DashboardFilters;
  initialDraft?: DashboardFilters;
  onDraftChange?: (filters: DashboardFilters) => void;
  staleKeys?: string[];
  refreshing?: boolean;
  notice?: string;
  onRefresh?: () => void;
  onRetry?: (key: string) => void;
  onAudienceChange?: (audience: Audience) => void;
  onApply?: (filters: DashboardFilters) => void;
  onCheckAccess?: () => void;
}

const UNAVAILABLE: DashboardPanel = { state: "disconnected" };

export function DashboardWorkspace({
  access,
  audience,
  accessStatus = "ready",
  headerInPage = false,
  alert,
  panels = {},
  day = "",
  asOf,
  filters,
  initialDraft,
  onDraftChange,
  staleKeys = [],
  refreshing = false,
  notice,
  onRefresh,
  onRetry,
  onAudienceChange,
  onApply,
  onCheckAccess,
}: DashboardWorkspaceProps) {
  const id = useId();
  const draft = initialDraft ?? filters;
  const [draftDay, setDraftDay] = useState(draft?.day ?? day);
  const [campaign, setCampaign] = useState(draft?.promotionCampaignId ?? "");
  const [from, setFrom] = useState(draft?.from ?? "");
  const [toExclusive, setToExclusive] = useState(draft?.toExclusive ?? "");
  const [months, setMonths] = useState(draft?.months ?? 3);
  const [limit, setLimit] = useState(draft?.limit ?? 5);
  const [error, setError] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [section, setSection] = useState("overview");
  const campaignRef = useRef<HTMLInputElement>(null);
  const focusCampaign = useRef(false);
  useEffect(() => {
    onDraftChange?.({
      day: draftDay,
      promotionCampaignId: campaign,
      from,
      toExclusive,
      months,
      limit,
    });
  }, [onDraftChange, draftDay, campaign, from, toExclusive, months, limit]);
  // "Choose campaign" opens Filters, then moves focus to the campaign field.
  useEffect(() => {
    if (filtersOpen && focusCampaign.current) {
      focusCampaign.current = false;
      campaignRef.current?.focus();
    }
  }, [filtersOpen]);

  const headerIntro = <DashboardIntro access={access} />;

  if (accessStatus !== "ready" || !access)
    return (
      <div className={styles.workspace}>
        <DashboardHeaderSlot intro={headerIntro} inPage={headerInPage} />
        <section
          aria-label="Dashboard access"
          className={cx(styles.panel, styles.section)}
        >
          <p role={accessStatus === "checking" ? "status" : "alert"}>
            {accessStatus === "checking"
              ? "Checking dashboard access…"
              : accessStatus === "signedOut"
                ? "Your session ended. Sign in to see your dashboard."
                : "We could not verify dashboard access. Protected results are hidden."}
          </p>
          {accessStatus === "signedOut" ? (
            <Link href="/login?next=%2Fdashboard">Sign in</Link>
          ) : onCheckAccess ? (
            <button
              type="button"
              className={styles.primaryButton}
              style={{ alignSelf: "flex-start" }}
              onClick={onCheckAccess}
            >
              Check access again
            </button>
          ) : null}
        </section>
      </div>
    );

  const context = dashboardContext(access);
  if (!canEnter(access, audience))
    return (
      <div className={styles.workspace}>
        <DashboardHeaderSlot intro={headerIntro} inPage={headerInPage} />
        <section role="alert" className={styles.panel}>
          <h2 className={styles.sectionTitle}>
            {context?.scope === "Not assigned"
              ? context.title
              : "Dashboard access unavailable"}
          </h2>
          <p>
            {context?.scope === "Not assigned"
              ? context.description
              : "You do not have access to this dashboard."}
          </p>
        </section>
      </div>
    );

  const cards = visibleCards(access, audience).filter(
    (item) => panels[item.key]?.state !== "denied",
  );
  const byKey = new Map(cards.map((item) => [item.key, item]));
  const routes = destinations(access);
  const permitted = new Set<string>(routes.map((item) => item.href));
  const panelOf = (key: string) => panels[key] ?? UNAVAILABLE;
  const hrefOf = (key: string): Route | undefined => {
    const href = byKey.get(key)?.href;
    return href && permitted.has(href.split("?")[0]!) && hasData(panelOf(key))
      ? href
      : undefined;
  };
  const retry = (key: string) => (onRetry ? () => onRetry(key) : undefined);
  const shown = (keys: string[]) => keys.filter((key) => byKey.has(key));
  const titleOf = (key: string) => byKey.get(key)?.title ?? key;
  const stale = (key: string) =>
    staleKeys.includes(key) && "data" in panelOf(key);
  const management = audience === "management";
  const disconnected = cards.some(
    (item) => !panels[item.key] || panels[item.key]?.state === "disconnected",
  );
  const sectionId = (name: string) => `${id}-${name}`;

  /* ----- Header actions ----- */
  const related = routes.filter(
    (route) => route.href === "/reports" || route.href === "/analytics",
  );
  const actions = (
    <>
      <div className={styles.headerButtons}>
        {related.map((route) => (
          <Link
            key={route.href}
            href={route.href}
            className={cx(styles.outlineButton, styles.plain)}
          >
            {route.label}
          </Link>
        ))}
        <button
          type="button"
          disabled
          title="Export is unavailable: the approved dashboard contract does not provide exports."
          aria-describedby={`${id}-export`}
          className={styles.disabledButton}
        >
          Export
        </button>
        <button
          type="button"
          aria-label="Refresh dashboard"
          aria-disabled={refreshing || !onRefresh}
          className={styles.primaryButton}
          onClick={() => {
            if (!refreshing) onRefresh?.();
          }}
        >
          <RefreshCw aria-hidden="true" size={16} strokeWidth={2.2} />
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      <span className={styles.subtle}>
        {asOf ? `Refreshed ${refreshedAt(asOf)} · ` : ""}
        <span id={`${id}-export`}>
          Export not available
          <span className="sr-only">
            : the approved dashboard contract does not provide exports.
          </span>
        </span>
      </span>
      {notice ? (
        <span role="status" className={styles.subtle}>
          {notice}
        </span>
      ) : null}
    </>
  );

  /* ----- Sections ----- */
  const kpiKeys = shown(
    (management ? managementKpis : employeeKpis).map((kpi) => kpi.key),
  );
  const kpiColor = new Map(
    [...managementKpis, ...employeeKpis].map((kpi) => [kpi.key, kpi.color]),
  );
  const attentionKeys = shown(attentionTabs.map((tab) => tab.key));
  const todayKeys = shown(todayRows.map((row) => row.key));
  const financeKeys = shown(financeRows);
  const communicationKeys = shown(
    management ? communicationRows : employeeCommunicationRows,
  );
  const analyticsKeys = shown(analyticsMeasures);
  const departmentCards = departmentAreas.filter((area) =>
    permitted.has(area.href.split("?")[0]!),
  );
  const showDepartments =
    management &&
    (access.role === "SUPER_ADMIN" || access.role === "ADMIN") &&
    departmentCards.length > 0;

  const sections = [
    kpiKeys.length && { key: "overview", label: "Overview" },
    !management &&
      shown(["myTasks", "myUpcomingDeadlines", "recentActivity", "myTodo"])
        .length && { key: "work", label: "My work" },
    (management
      ? attentionKeys.length + todayKeys.length + financeKeys.length
      : shown(["todaySchedule"]).length) && { key: "today", label: "Today" },
    showDepartments && { key: "departments", label: "Departments" },
    communicationKeys.length && {
      key: "communication",
      label: "Communication",
    },
    management &&
      analyticsKeys.length && { key: "analytics", label: "Analytics" },
  ].filter((entry): entry is { key: string; label: string } => !!entry);

  const communicationRow = (key: string) => {
    const panel = panelOf(key);
    const data = "data" in panel ? panel.data : undefined;
    const scope = "scope" in panel && panel.scope ? panel.scope : "";
    let detail: ReactNode = listDetail(panel);
    if (data && "totalConversations" in data) {
      const unread = data as Schemas["DashboardUnread"];
      detail = `Across ${unread.totalConversations} conversation${unread.totalConversations === 1 ? "" : "s"}${scope ? ` · ${scope}` : ""}`;
    } else if (key === "activeChannels") {
      const list = listOf(panel);
      detail = list?.items.length ? (
        <span className={styles.chips}>
          {list.items.map((item) => (
            <span key={item.id} className={styles.chip}>
              # {item.title}
            </span>
          ))}
        </span>
      ) : (
        "No active channels"
      );
    } else if (key === "upcomingMeetings" || key === "myUpcomingMeetings") {
      const first = listOf(panel)?.items[0];
      detail = first
        ? `${first.title} · ${itemWhen(first)}`
        : `None scheduled${scope ? ` · ${scope}` : ""}`;
    }
    return (
      <SummaryRow
        key={key}
        title={titleOf(key)}
        detail={detail}
        value={valueOf(panel)}
        href={hrefOf(key)}
        panel={panel}
        onRetry={retry(key)}
        refreshing={refreshing}
        stale={stale(key)}
      />
    );
  };

  const financeRow = (key: string) => {
    const panel = panelOf(key);
    if (key !== "budgetPlannedVsApproved")
      return (
        <SummaryRow
          key={key}
          title={titleOf(key)}
          detail={listDetail(panel)}
          value={valueOf(panel)}
          href={hrefOf(key)}
          panel={panel}
          onRetry={retry(key)}
          refreshing={refreshing}
          stale={stale(key)}
        />
      );
    const budget = ("data" in panel ? panel.data : undefined) as
      Schemas["DashboardBudgetList"] | undefined;
    const first = budget?.items[0];
    const more = (budget?.items.length ?? 0) - 1;
    return (
      <SummaryRow
        key={key}
        title={titleOf(key)}
        detail={
          first
            ? `${first.eventName}: ${first.actualApproved} approved, ${first.actualPending} pending of ${first.plannedAmount ? `${first.plannedAmount} ${first.currency ?? ""}`.trim() : "no plan"}${more > 0 || budget?.hasMore ? ` · ${more > 0 ? more : ""} more` : ""}`
            : "No event budgets in scope"
        }
        value={
          budget?.items.length
            ? `${budget.items.length}${budget.hasMore ? "+" : ""}`
            : null
        }
        href={hrefOf(key)}
        panel={panel}
        onRetry={retry(key)}
        refreshing={refreshing}
        stale={stale(key)}
      />
    );
  };

  const listPanel = (key: string, className: string | undefined) => (
    <TabbedListPanel
      key={key}
      id={`${sectionId("list")}-${key}`}
      title={titleOf(key)}
      className={className}
      staleKeys={staleKeys}
      onRetry={onRetry}
      refreshing={refreshing}
      tabs={[
        {
          key,
          label: titleOf(key),
          panel: panelOf(key),
          linkLabel: `Open ${titleOf(key).toLowerCase()} workspace`,
          href: hrefOf(key),
        },
      ]}
    />
  );

  const overviewSubtitle = !management
    ? "Your assignments, personal records and conversations"
    : context?.scope && context.scope !== "All departments"
      ? `Current ${context.scope} totals from authorized sources`
      : "Current organizational totals from authorized sources";

  return (
    <div className={styles.workspace}>
      <a
        href={`#${id}-results`}
        className="sr-only rounded-md underline focus:not-sr-only"
      >
        Skip to dashboard results
      </a>
      <DashboardHeaderSlot
        intro={headerIntro}
        actions={actions}
        inPage={headerInPage}
      />

      {/* Section tabs + filters */}
      <section aria-label="Dashboard controls" className={styles.toolbar}>
        <div className={styles.toolbarRow}>
          {sections.length > 0 ? (
            <nav aria-label="Dashboard sections" className={styles.segmented}>
              {sections.map((entry) => (
                <a
                  key={entry.key}
                  href={`#${sectionId(entry.key)}`}
                  aria-current={section === entry.key ? "true" : undefined}
                  onClick={() => setSection(entry.key)}
                  className={cx(
                    styles.segment,
                    styles.plain,
                    section === entry.key && styles.segmentActive,
                  )}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    textDecoration: "none",
                  }}
                >
                  {entry.label}
                </a>
              ))}
            </nav>
          ) : (
            <span />
          )}
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={`${id}-filters`}
            className={cx(styles.outlineButton, styles.compact)}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden="true" size={16} />
            Filters · {management ? "Management overview" : "My work"}
          </button>
        </div>
        {filtersOpen ? (
          <div id={`${id}-filters`} className={styles.filterPanel}>
            <form
              className={styles.filterGrid}
              onSubmit={(event) => {
                event.preventDefault();
                const next = {
                  ...defaultDashboardFilters(),
                  day: draftDay,
                  limit,
                  ...(management
                    ? {
                        from,
                        toExclusive,
                        months,
                        promotionCampaignId: campaign,
                      }
                    : {}),
                };
                const invalid = dashboardFilterError(audience, next);
                if (invalid) {
                  setError(invalid);
                  return;
                }
                setError("");
                onApply?.(next);
              }}
            >
              <div className={styles.field}>
                <label htmlFor={`${id}-audience`}>Dashboard view</label>
                <select
                  id={`${id}-audience`}
                  value={audience}
                  disabled={!onAudienceChange || refreshing}
                  onChange={(event) =>
                    onAudienceChange?.(event.target.value as Audience)
                  }
                >
                  {(["management", "employee"] as const)
                    .filter((value) => canEnter(access, value))
                    .map((value) => (
                      <option key={value} value={value}>
                        {value === "management"
                          ? "Management overview"
                          : "My work"}
                      </option>
                    ))}
                </select>
              </div>
              <div className={styles.field}>
                <label htmlFor={`${id}-day`}>Today (EAT)</label>
                <input
                  id={`${id}-day`}
                  type="date"
                  value={draftDay}
                  onChange={(event) => setDraftDay(event.target.value)}
                  disabled={!onApply || refreshing}
                />
              </div>
              {management ? (
                <div className={styles.field}>
                  <label htmlFor={`${id}-campaign`}>
                    Promotion campaign UUID
                  </label>
                  <input
                    id={`${id}-campaign`}
                    ref={campaignRef}
                    placeholder="Optional"
                    value={campaign}
                    onChange={(event) => setCampaign(event.target.value)}
                    disabled={!onApply || refreshing}
                  />
                </div>
              ) : null}
              <div className={styles.field}>
                <label htmlFor={`${id}-limit`}>Items per list (1–10)</label>
                <input
                  id={`${id}-limit`}
                  type="number"
                  min={1}
                  max={10}
                  step={1}
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                  disabled={!onApply || refreshing}
                />
              </div>
              {management ? (
                <>
                  <div className={styles.field}>
                    <label htmlFor={`${id}-from`}>Cohort start (EAT)</label>
                    <input
                      id={`${id}-from`}
                      type="date"
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                      disabled={!onApply || refreshing}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${id}-end`}>Cohort end, excl. (EAT)</label>
                    <input
                      id={`${id}-end`}
                      type="date"
                      value={toExclusive}
                      onChange={(event) => setToExclusive(event.target.value)}
                      disabled={!onApply || refreshing}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor={`${id}-months`}>
                      Monthly buckets (1–12)
                    </label>
                    <input
                      id={`${id}-months`}
                      type="number"
                      min={1}
                      max={12}
                      step={1}
                      value={months}
                      onChange={(event) =>
                        setMonths(Number(event.target.value))
                      }
                      disabled={!onApply || refreshing}
                    />
                  </div>
                </>
              ) : null}
              <button
                className={styles.applyButton}
                disabled={!onApply || refreshing}
              >
                Apply filters
              </button>
            </form>
            {error ? (
              <p role="alert" className={styles.help}>
                {error}
              </p>
            ) : null}
            <p className={styles.help}>
              {management
                ? "Cohort dates affect task and department analytics only; leave both blank for the current EAT month (max 366 days). Choose a campaign to see promotion performance — none is guessed. Lists are bounded previews, not full workspaces."
                : "Your assignments, personal records and conversation memberships only. Lists are bounded previews, not full workspaces."}
            </p>
          </div>
        ) : null}
      </section>

      {alert}
      {disconnected ? (
        <p role="status" className={styles.notice}>
          Dashboard data is not connected yet. No sample metrics or zero totals
          are shown.
        </p>
      ) : null}
      {staleKeys.length > 0 ? (
        <p role="status" className={cx(styles.notice, styles.subtle)}>
          Stale: last successful results in this account and scope. Refresh to
          update.
        </p>
      ) : null}

      <div
        id={`${id}-results`}
        tabIndex={-1}
        aria-busy={refreshing}
        className={styles.workspace}
      >
        {cards.length === 0 ? (
          <p className={styles.notice}>
            No dashboard cards are available with your current source
            permissions.
          </p>
        ) : null}

        {/* Overview KPI strip */}
        {kpiKeys.length ? (
          <section
            id={sectionId("overview")}
            aria-labelledby={`${sectionId("overview")}-title`}
            className={styles.section}
          >
            <div className={styles.sectionHead}>
              <h2
                id={`${sectionId("overview")}-title`}
                className={styles.sectionTitle}
              >
                Overview
              </h2>
              <span className={styles.subtitle}>{overviewSubtitle}</span>
            </div>
            <div className={styles.kpiGrid}>
              {kpiKeys.map((key) => (
                <KpiTile
                  key={key}
                  title={titleOf(key)}
                  color={kpiColor.get(key) ?? "#6E2B45"}
                  panel={panelOf(key)}
                  href={hrefOf(key)}
                  stale={stale(key)}
                  onRetry={retry(key)}
                  refreshing={refreshing}
                  summaryOnly={!management}
                />
              ))}
            </div>
          </section>
        ) : null}

        {management ? (
          <>
            {/* Needs attention + Today */}
            {attentionKeys.length + todayKeys.length + financeKeys.length ? (
              <div id={sectionId("today")} className={styles.split}>
                {attentionKeys.length ? (
                  <TabbedListPanel
                    id={`${sectionId("attention")}-title`}
                    title="Needs attention"
                    className={styles.wide}
                    staleKeys={staleKeys}
                    onRetry={onRetry}
                    refreshing={refreshing}
                    tabs={attentionTabs
                      .filter((tab) => byKey.has(tab.key))
                      .map((tab) => ({
                        key: tab.key,
                        label: titleOf(tab.key),
                        panel: panelOf(tab.key),
                        linkLabel: tab.linkLabel,
                        href: hrefOf(tab.key),
                      }))}
                  />
                ) : null}
                {todayKeys.length + financeKeys.length ? (
                  <section
                    aria-labelledby={`${sectionId("today")}-title`}
                    className={cx(styles.panel, styles.narrow)}
                  >
                    <SectionHead
                      id={`${sectionId("today")}-title`}
                      title="Today"
                      subtitle={
                        day
                          ? `${longDay(day)} · schedules and deadlines`
                          : "Schedules and deadlines"
                      }
                    />
                    {todayRows
                      .filter((row) => byKey.has(row.key))
                      .map((row) => {
                        const panel = panelOf(row.key);
                        return (
                          <SummaryRow
                            key={row.key}
                            title={titleOf(row.key)}
                            initials={row.initials}
                            tone={row.tone}
                            detail={listDetail(panel)}
                            value={valueOf(panel)}
                            href={hrefOf(row.key)}
                            panel={panel}
                            onRetry={retry(row.key)}
                            refreshing={refreshing}
                            stale={stale(row.key)}
                          />
                        );
                      })}
                    {financeKeys.length ? (
                      <>
                        {todayKeys.length ? (
                          <div aria-hidden="true" className={styles.divider} />
                        ) : null}
                        <span className={styles.overline}>FINANCE</span>
                        {financeKeys.map(financeRow)}
                      </>
                    ) : null}
                  </section>
                ) : null}
              </div>
            ) : null}

            {/* Department workspaces */}
            {showDepartments ? (
              <section
                id={sectionId("departments")}
                aria-labelledby={`${sectionId("departments")}-title`}
                className={styles.section}
              >
                <div className={styles.panelHead}>
                  <div className={styles.panelTitleBlock}>
                    <h2
                      id={`${sectionId("departments")}-title`}
                      className={styles.sectionTitle}
                    >
                      Department workspaces
                    </h2>
                    <span className={styles.subtitle}>
                      Choose an area to manage
                      {permitted.has("/users") ? (
                        <>
                          {" "}
                          · assign roles and departments in{" "}
                          <Link href="/users" className={styles.inlineLink}>
                            Users
                          </Link>
                        </>
                      ) : null}
                    </span>
                  </div>
                  {permitted.has("/departments") ? (
                    <Link
                      href="/departments"
                      className={cx(
                        styles.outlineButton,
                        styles.compact,
                        styles.plain,
                      )}
                    >
                      Manage departments
                    </Link>
                  ) : null}
                </div>
                <div className={styles.deptGrid}>
                  {departmentCards.map((area) => (
                    <Link
                      key={area.name}
                      href={area.href as Route}
                      className={cx(styles.dept, styles.plain)}
                    >
                      <span
                        aria-hidden="true"
                        className={styles.deptBadge}
                        style={{
                          background: area.background,
                          color: area.color,
                        }}
                      >
                        {area.initial}
                      </span>
                      <span className={styles.summaryText}>
                        <span className={styles.deptName}>{area.name}</span>
                        <span className={styles.deptDesc}>
                          {area.description}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        size={18}
                        className={styles.deptChevron}
                      />
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Communication + Analytics */}
            {communicationKeys.length + analyticsKeys.length ? (
              <div className={styles.split}>
                {communicationKeys.length ? (
                  <section
                    id={sectionId("communication")}
                    aria-labelledby={`${sectionId("communication")}-title`}
                    className={cx(styles.panel, styles.commPanel)}
                  >
                    <SectionHead
                      id={`${sectionId("communication")}-title`}
                      title="Communication"
                      subtitle="Your conversations and meetings"
                    />
                    {communicationKeys.map(communicationRow)}
                  </section>
                ) : null}
                {analyticsKeys.length ? (
                  <section
                    id={sectionId("analytics")}
                    aria-labelledby={`${sectionId("analytics")}-title`}
                    className={cx(styles.panel, styles.analyticsPanel)}
                  >
                    <div className={styles.sectionHead}>
                      <SectionHead
                        id={`${sectionId("analytics")}-title`}
                        title="Analytics"
                        subtitle="Delivery measures · all-time work, live state"
                      />
                      {asOf ? (
                        <span className={styles.subtle}>
                          Refreshed {refreshedAt(asOf)}
                        </span>
                      ) : null}
                    </div>
                    <div className={styles.analyticsGrid}>
                      {analyticsKeys.map((key) => (
                        <AnalyticsMeasure
                          key={key}
                          cardKey={key}
                          title={titleOf(key)}
                          panel={panelOf(key)}
                          href={hrefOf(key)}
                          onRetry={retry(key)}
                          refreshing={refreshing}
                          onChooseCampaign={() => {
                            if (filtersOpen) campaignRef.current?.focus();
                            else {
                              focusCampaign.current = true;
                              setFiltersOpen(true);
                            }
                          }}
                        />
                      ))}
                    </div>
                  </section>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <>
            {/* Employee: My work + Today */}
            {shown(["myTasks", "todaySchedule"]).length ? (
              <div id={sectionId("work")} className={styles.split}>
                {byKey.has("myTasks")
                  ? listPanel("myTasks", styles.wide)
                  : null}
                {byKey.has("todaySchedule") ? (
                  <div
                    id={sectionId("today")}
                    className={cx(styles.section, styles.narrow)}
                  >
                    {listPanel("todaySchedule", "")}
                  </div>
                ) : null}
              </div>
            ) : null}
            {shown(["myUpcomingDeadlines", "myTodo"]).length ? (
              <div
                id={byKey.has("myTasks") ? undefined : sectionId("work")}
                className={styles.split}
              >
                {byKey.has("myUpcomingDeadlines")
                  ? listPanel("myUpcomingDeadlines", styles.wide)
                  : null}
                {byKey.has("myTodo")
                  ? listPanel("myTodo", styles.narrow)
                  : null}
              </div>
            ) : null}
            {shown(["recentActivity"]).length || communicationKeys.length ? (
              <div className={styles.split}>
                {byKey.has("recentActivity")
                  ? listPanel("recentActivity", styles.wide)
                  : null}
                {communicationKeys.length ? (
                  <section
                    id={sectionId("communication")}
                    aria-labelledby={`${sectionId("communication")}-title`}
                    className={cx(styles.panel, styles.narrow)}
                  >
                    <SectionHead
                      id={`${sectionId("communication")}-title`}
                      title="Communication"
                      subtitle="Your conversations and meetings"
                    />
                    {communicationKeys.map(communicationRow)}
                  </section>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
