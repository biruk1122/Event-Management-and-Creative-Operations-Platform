"use client";

import type { CSSProperties } from "react";
import {
  chartScale,
  preciseRate,
  type Overview,
  type OverviewMonth,
} from "../lib/analytics-presentation";
import { monthShort } from "../lib/analytics-period";
import { RefreshIcon } from "./analytics-icons";
import s from "./analytics-page.module.css";

const RING_RADIUS = 70;
const RING = 2 * Math.PI * RING_RADIUS;
const share = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(1)}%` : "0%";

/** The dark completion hero and the four KPI cards. */
export function KpiBento({
  overview,
  self,
}: {
  overview: Overview;
  self: boolean;
}) {
  const { total, completed, pending, overdue } = overview.counts;
  const rate = total ? completed / total : 0;
  const rateText = preciseRate(overview.counts);
  const onTime = Math.max(0, pending - overdue);
  const kpis = [
    {
      label: "Eligible tasks",
      value: total,
      note: self
        ? "Assigned to you, created in period · cancelled excluded"
        : "Created in period · cancelled excluded",
      color: "var(--a-created)",
    },
    {
      label: "Completed",
      value: completed,
      note: "Current status is Done",
      color: "var(--a-accent)",
    },
    {
      label: "Pending",
      value: pending,
      note: "Includes Under Review",
      color: "var(--a-pending-dot)",
    },
    {
      label: "Overdue",
      value: overdue,
      note: "Pending and past due at refresh",
      color: "var(--a-overdue-dot)",
    },
  ];
  return (
    <section aria-label="Task completion rate" className={s.bento}>
      <div className={s.hero}>
        <div className={s.ring}>
          <svg
            role="img"
            aria-label={`Completion rate ${
              total ? `${(rate * 100).toFixed(1)} percent` : "not available"
            }`}
            width="176"
            height="176"
            viewBox="0 0 176 176"
          >
            <circle
              cx="88"
              cy="88"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--a-dark-track)"
              strokeWidth="14"
            />
            {completed > 0 && (
              <circle
                cx="88"
                cy="88"
                r={RING_RADIUS}
                fill="none"
                stroke="var(--a-accent)"
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={`${(rate * RING).toFixed(1)} ${RING.toFixed(1)}`}
                transform="rotate(-90 88 88)"
              />
            )}
          </svg>
          <div className={s.ringCenter} aria-hidden="true">
            <span className={s.ringValue}>{rateText}</span>
            <span className={s.ringCaption}>completion</span>
          </div>
        </div>
        <div className={s.heroBody}>
          <span className={s.heroLabel}>TASK COMPLETION RATE</span>
          <p className={s.heroSentence}>
            {total
              ? `${completed} of ${total} eligible tasks delivered this period`
              : "No eligible tasks in this period yet"}
          </p>
          <div className={s.stack} aria-hidden="true">
            <span
              style={{
                width: share(completed, total),
                background: "var(--a-accent)",
              }}
            />
            <span
              style={{
                width: share(onTime, total),
                background: "var(--a-pending-on-time)",
              }}
            />
            <span
              style={{
                width: share(overdue, total),
                background: "var(--a-overdue-bar)",
              }}
            />
          </div>
          <ul className={s.legend}>
            <li>
              <span
                className={s.swatch}
                style={{ background: "var(--a-accent)" }}
              />
              Completed
            </li>
            <li>
              <span
                className={s.swatch}
                style={{ background: "var(--a-pending-on-time)" }}
              />
              Pending, on time
            </li>
            <li>
              <span
                className={s.swatch}
                style={{ background: "var(--a-overdue-bar)" }}
              />
              Overdue
            </li>
          </ul>
        </div>
      </div>
      <dl className={s.kpis}>
        {kpis.map((kpi) => (
          <div key={kpi.label} className={s.kpi}>
            <dt className={s.kpiHead}>
              {kpi.label}
              <span
                className={s.dot}
                style={{ background: kpi.color }}
                aria-hidden="true"
              />
            </dt>
            <dd className={s.kpiValue}>{kpi.value}</dd>
            <dd className={s.kpiNote} style={{ margin: 0 }}>
              {kpi.note}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Measure = Exclude<keyof OverviewMonth, "month">;
const MULTIPLES: Array<{ key: Measure; title: string; color: string }> = [
  { key: "tasksCreated", title: "Tasks created", color: "var(--a-created)" },
  {
    key: "tasksCompleted",
    title: "Tasks completed",
    color: "var(--a-accent)",
  },
  { key: "eventsCreated", title: "Events created", color: "var(--a-multiple)" },
  {
    key: "projectsCreated",
    title: "Projects created",
    color: "var(--a-multiple)",
  },
  {
    key: "productionsCreated",
    title: "Productions created",
    color: "var(--a-multiple)",
  },
  {
    key: "campaignsCreated",
    title: "Campaigns created",
    color: "var(--a-multiple)",
  },
];
const COLUMNS: Array<{ key: Measure; label: string }> = [
  { key: "tasksCreated", label: "Tasks created" },
  { key: "eventsCreated", label: "Events" },
  { key: "projectsCreated", label: "Projects" },
  { key: "productionsCreated", label: "Productions" },
  { key: "campaignsCreated", label: "Campaigns" },
  { key: "tasksCompleted", label: "Tasks completed" },
];

/** Monthly created-vs-completed chart, small multiples and exact values.
 * A measure outside the caller's scope comes back null and is not shown. */
export function MonthlyActivity({
  overview,
  monthsLabel,
  current,
  refreshing,
  onRefresh,
}: {
  overview: Overview;
  monthsLabel: string;
  current: string;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const months = overview.months;
  const measures = (list: typeof MULTIPLES | typeof COLUMNS) =>
    list.filter((entry) => months.some((month) => month[entry.key] !== null));
  const multiples = measures(MULTIPLES) as typeof MULTIPLES;
  const columns = measures(COLUMNS) as typeof COLUMNS;
  const max = Math.max(
    0,
    ...months.flatMap((month) => [month.tasksCreated, month.tasksCompleted]),
  );
  const scale = chartScale(max);
  const empty = months.every((month) =>
    MULTIPLES.every((entry) => !month[entry.key]),
  );
  const height = (value: number): CSSProperties => ({
    height: `${Math.max(value ? 2 : 0, (value / scale.top) * 100).toFixed(1)}%`,
  });
  const first = months[0]?.month ?? current;
  const last = months.at(-1)?.month ?? current;
  return (
    <section aria-labelledby="activity-heading" className={s.card}>
      <div className={s.cardHead}>
        <div className={s.cardTitleGroup}>
          <h2 id="activity-heading" className={s.cardTitle}>
            Monthly activity
          </h2>
          <p className={s.cardLede}>
            EAT activity months, {monthsLabel}. Each measure is a separate count
            — never add them together.
          </p>
        </div>
        <div className={s.chartLegend}>
          <span>
            <span
              className={s.swatch}
              style={{ background: "var(--a-created)" }}
            />
            Tasks created
          </span>
          <span>
            <span
              className={s.swatch}
              style={{ background: "var(--a-accent)" }}
            />
            Tasks completed
          </span>
          <span>
            <span className={`${s.swatch} ${s.hatchSwatch}`} />
            Month in progress
          </span>
          <button
            type="button"
            className={s.iconButton}
            aria-label="Refresh monthly activity"
            onClick={onRefresh}
            disabled={refreshing}
          >
            <RefreshIcon className={refreshing ? s.spinning : undefined} />
          </button>
        </div>
      </div>

      <div
        className={s.plotScroll}
        role="region"
        aria-label="Monthly chart, scrollable on narrow screens"
        tabIndex={0}
      >
        <div className={`${s.chart} ${months.length > 6 ? s.dense : ""}`}>
          <div className={s.axis} aria-hidden="true">
            {scale.ticks.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
          <div className={s.plotColumn}>
            <div className={s.plot}>
              <div className={s.gridLine} style={{ top: 0 }} />
              <div className={s.gridLine} style={{ top: "33.33%" }} />
              <div className={s.gridLine} style={{ top: "66.66%" }} />
              <div className={s.baseline} />
              <ul
                className={s.bars}
                aria-label="Tasks created and completed by month"
              >
                {months.map((month) => {
                  const partial = month.month === current;
                  const name = `${monthShort(month.month)} ${month.month.slice(0, 4)}${
                    partial ? " (in progress)" : ""
                  }`;
                  return (
                    <li
                      key={month.month}
                      className={s.barPair}
                      aria-label={`${name}: ${month.tasksCreated} created, ${month.tasksCompleted} completed`}
                    >
                      <span className={s.barColumn} aria-hidden="true">
                        <span className={`${s.barValue} ${s.createdValue}`}>
                          {month.tasksCreated}
                        </span>
                        <span
                          className={`${s.bar} ${s.createdBar} ${partial ? s.partial : ""}`}
                          style={height(month.tasksCreated)}
                        />
                      </span>
                      <span className={s.barColumn} aria-hidden="true">
                        <span className={`${s.barValue} ${s.completedValue}`}>
                          {month.tasksCompleted}
                        </span>
                        <span
                          className={`${s.bar} ${s.completedBar} ${partial ? s.partial : ""}`}
                          style={height(month.tasksCompleted)}
                        />
                      </span>
                    </li>
                  );
                })}
              </ul>
              {empty && (
                <div className={s.overlay}>
                  <div className={s.emptyCard} role="status">
                    <span className={s.emptyTitle}>
                      No activity in this period
                    </span>
                    <span className={s.emptyText}>
                      Widen the date range to see trends.
                    </span>
                  </div>
                </div>
              )}
            </div>
            <div className={s.monthLabels} aria-hidden="true">
              {months.map((month) => (
                <span key={month.month}>
                  {monthShort(month.month)}
                  {month.month === current ? " ·" : ""}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      <ul className={s.multiples} aria-label="Period totals by measure">
        {multiples.map((entry) => {
          const values = months.map((month) => month[entry.key] ?? 0);
          const top = Math.max(1, ...values);
          const total = values.reduce((sum, value) => sum + value, 0);
          return (
            <li key={entry.key} className={s.multiple}>
              <div className={s.multipleHead}>
                <span className={s.multipleTitle}>
                  {entry.title}
                  <span className={s.multipleTotal}>{total}</span>
                </span>
                <span className={s.multipleCaption}>period total</span>
              </div>
              <div className={s.spark} aria-hidden="true">
                {months.map((month, index) => {
                  const value = values[index]!;
                  const partial = month.month === current;
                  return (
                    <span key={month.month}>
                      <i
                        style={{
                          height: `${value ? Math.max(6, (value / top) * 100) : 0}%`,
                          background: partial
                            ? `repeating-linear-gradient(135deg, ${entry.color} 0 3px, var(--a-multiple-hatch) 3px 6px)`
                            : entry.color,
                        }}
                      />
                    </span>
                  );
                })}
              </div>
              <div className={s.sparkEnds} aria-hidden="true">
                <span>{monthShort(first)}</span>
                <span>{monthShort(last)}</span>
              </div>
            </li>
          );
        })}
      </ul>

      <details className={s.details}>
        <summary>Exact monthly values</summary>
        <div
          className={s.detailsBody}
          role="region"
          aria-label="Exact monthly values, scrollable"
          tabIndex={0}
        >
          <table className={s.exactTable}>
            <caption className={s.srOnly}>Exact monthly values</caption>
            <thead>
              <tr>
                <th scope="col">Month (EAT)</th>
                {columns.map((column) => (
                  <th key={column.key} scope="col">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((month) => (
                <tr key={month.month}>
                  <td>{month.month}</td>
                  {columns.map((column) => (
                    <td key={column.key}>{month[column.key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className={s.footnote}>
            Creation counts include cancelled records. Completions count
            distinct task transitions per EAT month, regardless of creation
            date. The current month may be partial.
          </p>
        </div>
      </details>
    </section>
  );
}
