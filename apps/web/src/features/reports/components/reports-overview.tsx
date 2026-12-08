"use client";

import { useId, useState, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

import { listReportsForExport } from "../api/reports-gateway";
import {
  type Report,
  type ReportFilters,
  type ReportType,
  TYPE_LABELS,
} from "../lib/report-presentation";
import {
  awaitingDelta,
  bucketLabels,
  categoryRows,
  chartScale,
  countDelta,
  customRangeError,
  DASHBOARD_STATUS,
  type DashboardRange,
  type Delta,
  durationDelta,
  formatDuration,
  formatRangeButton,
  RANGE_PRESETS,
  type RangePreset,
  rateDelta,
  type ReportStage,
  type ReportsSummary,
  reportsCsv,
  sparkPoints,
  volumeSubtitle,
} from "../lib/reports-dashboard";
import styles from "./reports-page.module.css";

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(" ");

export function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The reports request failed. Try again.";
}

export function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/* The design's own stroke icons. */
export function Svg({
  size = 18,
  width = 1.8,
  children,
}: {
  size?: number;
  width?: number;
  children: ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}
export const DownloadIcon = ({ size = 18 }: { size?: number }) => (
  <Svg size={size} width={size < 18 ? 2 : 1.9}>
    <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
  </Svg>
);
export const ArrowRight = () => (
  <Svg size={14} width={2.2}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Svg>
);

/* ------------------------------------------------------------ Filters */

export function RangeControls({
  range,
  onPreset,
  onCustom,
}: {
  range: DashboardRange;
  onPreset: (preset: RangePreset) => void;
  onCustom: (range: DashboardRange) => void;
}) {
  return (
    <>
      <div role="group" aria-label="Date range" className={styles.segmented}>
        {RANGE_PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            aria-pressed={range.preset === preset.key}
            className={styles.segment}
            onClick={() => onPreset(preset.key)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <RangePicker range={range} onChange={onCustom} />
    </>
  );
}

function RangePicker({
  range,
  onChange,
}: {
  range: DashboardRange;
  onChange: (range: DashboardRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setFrom(range.from);
          setTo(range.to);
          setError(null);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.field}
          aria-label={`Date range: ${formatRangeButton(range)}. Choose dates`}
        >
          <Svg>
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M3 10h18M8 3v4M16 3v4" />
          </Svg>
          {formatRangeButton(range)}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={styles.portal}>
        <form
          noValidate
          className={styles.rangeForm}
          onSubmit={(event) => {
            event.preventDefault();
            const problem = customRangeError(from, to);
            setError(problem);
            if (problem) return;
            onChange({ preset: null, from, to });
            setOpen(false);
          }}
        >
          <div className={styles.rangeField}>
            <label htmlFor={`${id}-from`}>From (EAT)</label>
            <input
              id={`${id}-from`}
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className={styles.rangeField}>
            <label htmlFor={`${id}-to`}>To (EAT)</label>
            <input
              id={`${id}-to`}
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          ) : null}
          <div className={styles.rangeActions}>
            <button
              type="button"
              className={styles.smallButton}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={cx(styles.smallButton, styles.smallPrimary)}
            >
              Apply
            </button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function ExportMenu({
  filters,
  label,
}: {
  filters: ReportFilters;
  label: {
    author: (report: Report) => string;
    department: (report: Report) => string;
  };
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function exportCsv() {
    setBusy(true);
    setMessage(null);
    try {
      const { items, truncated } = await listReportsForExport(filters);
      downloadFile(
        filters.from && filters.to
          ? `reports-${filters.from}-to-${filters.to}.csv`
          : "reports-all.csv",
        reportsCsv(items, {
          type: (type) => TYPE_LABELS[type],
          status: (status) => DASHBOARD_STATUS[status].label,
          ...label,
        }),
        "text/csv;charset=utf-8",
      );
      setMessage(
        truncated
          ? `Exported the first ${items.length} reports. Narrow the filters to export the rest.`
          : `Exported ${items.length} ${items.length === 1 ? "report" : "reports"}.`,
      );
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy}
            aria-busy={busy}
          >
            <DownloadIcon />
            Export
            <Svg size={14} width={2.2}>
              <path d="M6 9l6 6 6-6" />
            </Svg>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className={cx(styles.portal, styles.popover)}>
          <DropdownMenuItem
            className={styles.menuItem}
            onSelect={() => window.print()}
          >
            <span className={cx(styles.menuBadge, styles.badgePdf)}>PDF</span>
            <span className={styles.menuText}>
              <span className={styles.menuTitle}>Summary report</span>
              <span className={styles.menuNote}>
                Print or save the charts and KPIs as PDF
              </span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem className={styles.menuItem} disabled>
            <span className={cx(styles.menuBadge, styles.badgeXls)}>XLS</span>
            <span className={styles.menuText}>
              <span className={styles.menuTitle}>Excel workbook</span>
              <span className={styles.menuNote}>
                Not available yet: use Raw data
              </span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            className={styles.menuItem}
            onSelect={() => void exportCsv()}
          >
            <span className={cx(styles.menuBadge, styles.badgeCsv)}>CSV</span>
            <span className={styles.menuText}>
              <span className={styles.menuTitle}>Raw data</span>
              <span className={styles.menuNote}>
                Every report matching the filters
              </span>
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span role="status" className={styles.srOnly}>
        {busy ? "Preparing the export…" : (message ?? "")}
      </span>
    </>
  );
}

/* ---------------------------------------------------------------- KPIs */

function DeltaBadge({ delta }: { delta: Delta | null }) {
  if (!delta) return null;
  return (
    <span
      className={cx(
        styles.delta,
        delta.tone === "good"
          ? styles.deltaGood
          : delta.tone === "warn"
            ? styles.deltaWarn
            : styles.deltaNeutral,
      )}
      title={delta.description}
    >
      {delta.text}
      <span className={styles.srOnly}> ({delta.description})</span>
    </span>
  );
}

function Kpi({
  label,
  value,
  note,
  delta,
  spark,
  dark = false,
}: {
  label: string;
  value: string;
  note: string;
  delta: Delta | null;
  spark: string;
  dark?: boolean;
}) {
  return (
    <section
      aria-label={label}
      className={cx(styles.kpi, dark && styles.kpiDark)}
    >
      <div className={styles.kpiHead}>
        <h3 className={styles.kpiLabel}>{label}</h3>
        <DeltaBadge delta={delta} />
      </div>
      <div className={styles.kpiBody}>
        <div className={styles.kpiValueBlock}>
          <span className={styles.kpiValue}>{value}</span>
          <span className={styles.kpiNote}>{note}</span>
        </div>
        <svg
          aria-hidden="true"
          width="96"
          height="36"
          viewBox="0 0 100 36"
          preserveAspectRatio="none"
          className={styles.spark}
        >
          <polyline
            points={spark}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    </section>
  );
}

export function Kpis({ summary }: { summary: ReportsSummary | undefined }) {
  const buckets = summary?.buckets ?? [];
  const submitted = summary?.submitted.current ?? 0;
  const onTime = summary?.onTimeRate.current ?? null;
  const review = summary?.avgReviewHours.current ?? null;
  const awaiting = summary?.awaitingReview.current ?? 0;
  return (
    <div className={styles.kpis}>
      <Kpi
        dark
        label="Reports submitted"
        value={summary ? String(submitted) : "—"}
        note="vs previous period"
        delta={
          summary
            ? countDelta(submitted, summary.submitted.previous ?? 0)
            : null
        }
        spark={sparkPoints(buckets.map((bucket) => bucket.submitted))}
      />
      <Kpi
        label="On-time rate"
        value={onTime === null ? "—" : `${onTime}%`}
        note={
          summary && onTime === null
            ? "No submissions in this range"
            : "Submitted by due date"
        }
        delta={summary ? rateDelta(onTime, summary.onTimeRate.previous) : null}
        spark={sparkPoints(
          buckets.map((bucket) =>
            bucket.submitted
              ? Math.round((bucket.onTime / bucket.submitted) * 100)
              : null,
          ),
        )}
      />
      <Kpi
        label="Avg. review time"
        value={formatDuration(review)}
        note="Submit to decision"
        delta={
          summary
            ? durationDelta(review, summary.avgReviewHours.previous)
            : null
        }
        spark={sparkPoints(buckets.map((bucket) => bucket.avgReviewHours))}
      />
      <Kpi
        label="Awaiting review"
        value={summary ? String(awaiting) : "—"}
        note="Need a decision"
        delta={
          summary
            ? awaitingDelta(awaiting, summary.awaitingReview.previous ?? 0)
            : null
        }
        spark={sparkPoints(buckets.map((bucket) => bucket.awaitingReview))}
      />
    </div>
  );
}

/* ------------------------------------------------------- Volume chart */

export function VolumeChart({
  summary,
  range,
}: {
  summary: ReportsSummary;
  range: DashboardRange;
}) {
  const [hover, setHover] = useState(-1);
  const values = summary.buckets.map((bucket) => bucket.submitted);
  const { top, ticks } = chartScale(values);
  const labels = summary.buckets.map((bucket) =>
    bucketLabels(bucket, summary.unit, summary.buckets.length),
  );
  const gap = values.length > 8 ? "6px" : "14px";
  const subtitle = volumeSubtitle(summary.unit, range);
  const chartLabel = `Bar chart of reports submitted, ${subtitle.toLowerCase()}: ${labels
    .map((label, index) => `${label.long} ${values[index]}`)
    .join(", ")}`;
  return (
    <section
      aria-labelledby="reports-volume"
      className={cx(styles.panel, styles.volume)}
    >
      <div className={styles.panelHead}>
        <div className={styles.panelTitle}>
          <h2 id="reports-volume" className={styles.h2}>
            Reports submitted
          </h2>
          <span className={styles.sub}>{subtitle}</span>
        </div>
        <div className={styles.total}>
          <span className={styles.totalValue}>
            {summary.submitted.current ?? 0}
          </span>
          <span className={styles.totalNote}>in this range</span>
        </div>
      </div>
      <div className={styles.chart}>
        <div aria-hidden="true" className={styles.axis}>
          {ticks.map((tick, index) => (
            <span key={index}>{tick}</span>
          ))}
        </div>
        <div className={styles.plotColumn}>
          <div
            role="img"
            aria-label={chartLabel}
            className={styles.plot}
            style={{ gap }}
            onMouseLeave={() => setHover(-1)}
          >
            {values.map((value, index) => {
              const percent = (value / top) * 100;
              const on = hover === index;
              return (
                <div
                  key={summary.buckets[index]!.start}
                  className={styles.barSlot}
                  onMouseEnter={() => setHover(index)}
                >
                  <div
                    className={cx(
                      styles.bar,
                      on ? styles.barActive : hover !== -1 && styles.barDim,
                    )}
                    style={{ height: `${percent}%` }}
                  />
                  {on ? (
                    <div
                      aria-hidden="true"
                      className={styles.tooltip}
                      style={{ bottom: `calc(${percent}% + 10px)` }}
                    >
                      <span className={styles.tooltipLabel}>
                        {labels[index]!.long}
                      </span>
                      <span className={styles.tooltipValue}>
                        {value} {value === 1 ? "report" : "reports"}
                      </span>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <div aria-hidden="true" className={styles.ticks} style={{ gap }}>
            {labels.map((label, index) => (
              <span key={index}>{label.tick}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------- Donut */

export function Categories({
  summary,
  selected,
  onSelect,
}: {
  summary: ReportsSummary;
  selected: ReportType | null;
  onSelect: (type: ReportType | null) => void;
}) {
  const { total, rows } = categoryRows(summary.byType);
  const circumference = 2 * Math.PI * 64;
  const fractions = rows.map((row) => (total === 0 ? 0 : row.count / total));
  const segments = rows.map((row, index) => {
    const fraction = fractions[index]!;
    const before = fractions
      .slice(0, index)
      .reduce((sum, value) => sum + value, 0);
    const length = Math.max(0, fraction * circumference - (fraction ? 3 : 0));
    return {
      ...row,
      dash: `${length.toFixed(2)} ${(circumference - length).toFixed(2)}`,
      offset: (-before * circumference).toFixed(2),
    };
  });
  const chosen = rows.find((row) => row.type === selected);
  return (
    <section
      aria-labelledby="reports-categories"
      className={cx(styles.panel, styles.categories)}
    >
      <div className={styles.panelTitle}>
        <h2 id="reports-categories" className={styles.h2}>
          By category
        </h2>
        <span className={styles.sub}>
          Click a category to filter the reports below
        </span>
      </div>
      <div className={styles.donut}>
        <svg
          role="img"
          aria-label={`Reports by category: ${rows
            .map((row) => `${TYPE_LABELS[row.type]} ${row.count}`)
            .join(", ")}`}
          width="168"
          height="168"
          viewBox="0 0 168 168"
        >
          <circle
            cx="84"
            cy="84"
            r="64"
            fill="none"
            stroke="var(--r-track)"
            strokeWidth="22"
          />
          {segments.map((segment) =>
            segment.count ? (
              <circle
                key={segment.type}
                cx="84"
                cy="84"
                r="64"
                fill="none"
                stroke={segment.color}
                strokeWidth={selected === segment.type ? 26 : 22}
                strokeDasharray={segment.dash}
                strokeDashoffset={segment.offset}
                opacity={selected && selected !== segment.type ? 0.25 : 1}
              />
            ) : null,
          )}
        </svg>
        <div className={styles.donutCenter}>
          <span className={styles.donutValue}>
            {chosen ? chosen.count : total}
          </span>
          <span className={styles.donutLabel}>
            {chosen ? TYPE_LABELS[chosen.type] : "reports"}
          </span>
        </div>
      </div>
      <div className={styles.legend}>
        {rows.map((row) => (
          <button
            key={row.type}
            type="button"
            aria-pressed={selected === row.type}
            className={styles.legendRow}
            onClick={() => onSelect(selected === row.type ? null : row.type)}
          >
            <span className={styles.swatch} style={{ background: row.color }} />
            <span className={styles.legendName}>{TYPE_LABELS[row.type]}</span>
            <span className={styles.legendCount}>{row.count}</span>
            <span className={styles.legendPct}>{row.percent}%</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/* --------------------------------------------------------- Departments */

export function Departments({ summary }: { summary: ReportsSummary }) {
  const average = summary.onTimeRate.current;
  return (
    <section aria-labelledby="reports-departments" className={styles.panel}>
      <div className={styles.panelTitle}>
        <h2 id="reports-departments" className={styles.h2}>
          On-time submission by department
        </h2>
        <span className={styles.sub}>
          Share of reports submitted by their due date
        </span>
      </div>
      {summary.byDepartment.length === 0 ? (
        <p className={styles.state}>
          No department reports were submitted in this range.
        </p>
      ) : (
        <ul className={styles.deptList} role="list">
          {summary.byDepartment.map((department) => (
            <li key={department.departmentId} className={styles.dept}>
              <div className={styles.deptHead}>
                <span className={styles.deptName}>{department.name}</span>
                <span className={styles.deptPct}>
                  {department.onTimeRate}%
                  <span className={styles.srOnly}>
                    {" "}
                    ({department.onTime} of {department.submitted} on time)
                  </span>
                </span>
              </div>
              <div className={styles.track} aria-hidden="true">
                <div
                  className={styles.fill}
                  style={{ width: `${department.onTimeRate}%` }}
                />
                {average !== null ? (
                  <span
                    className={styles.marker}
                    style={{ left: `${average}%` }}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {average !== null && summary.byDepartment.length ? (
        <div className={styles.markerLegend}>
          <span aria-hidden="true" />
          Overall on-time rate: {average}%
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------ Pipeline */

const PIPELINE: readonly {
  stage: ReportStage;
  key: keyof ReportsSummary["pipeline"];
  tone: string | undefined;
  icon: ReactNode;
}[] = [
  {
    stage: "DRAFT",
    key: "draft",
    tone: styles.toneDraft,
    icon: (
      <>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
      </>
    ),
  },
  {
    stage: "AWAITING",
    key: "awaitingReview",
    tone: styles.toneReview,
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  },
  {
    stage: "APPROVED",
    key: "approved",
    tone: styles.toneApproved,
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12l3 3 5-6" />
      </>
    ),
  },
  {
    stage: "RETURNED",
    key: "returned",
    tone: styles.toneReturned,
    icon: (
      <>
        <path d="M9 14L4 9l5-5" />
        <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
      </>
    ),
  },
];

export function Pipeline({
  summary,
  selected,
  canReview,
  onSelect,
}: {
  summary: ReportsSummary;
  selected: ReportStage | null;
  canReview: boolean;
  onSelect: (stage: ReportStage | null) => void;
}) {
  const awaiting = summary.pipeline.awaitingReview;
  return (
    <section aria-labelledby="reports-pipeline" className={styles.panel}>
      <div className={styles.panelHead}>
        <div className={styles.panelTitle}>
          <h2 id="reports-pipeline" className={styles.h2}>
            Review pipeline
          </h2>
          <span className={styles.sub}>
            Where this range&apos;s reports are now · click to filter
          </span>
        </div>
        {canReview && awaiting > 0 ? (
          <button
            type="button"
            className={cx(styles.reviewLink, styles.noPrint)}
            onClick={() => onSelect("AWAITING")}
          >
            Review {awaiting} now
            <ArrowRight />
          </button>
        ) : null}
      </div>
      <div className={styles.tiles}>
        {PIPELINE.map((entry) => (
          <button
            key={entry.stage}
            type="button"
            aria-pressed={selected === entry.stage}
            className={styles.tile}
            onClick={() =>
              onSelect(selected === entry.stage ? null : entry.stage)
            }
          >
            <span className={cx(styles.tileLabel, entry.tone)}>
              <Svg size={16} width={2}>
                {entry.icon}
              </Svg>
              {STAGE_LABELS[entry.stage]}
            </span>
            <span className={styles.tileValue}>
              {summary.pipeline[entry.key]}
            </span>
          </button>
        ))}
      </div>
      <div className={styles.pipeFoot}>
        <span>Average time from submit to approval</span>
        <strong>{formatDuration(summary.avgApprovalHours)}</strong>
      </div>
    </section>
  );
}

export const STAGE_LABELS: Record<ReportStage, string> = {
  DRAFT: "Draft",
  AWAITING: "Awaiting review",
  APPROVED: "Approved",
  RETURNED: "Returned",
};
