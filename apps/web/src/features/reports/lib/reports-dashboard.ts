import type { components } from "@event-platform/api-client";

import {
  APP_TIME_ZONE,
  formatInZone,
  utcToZonedLocal,
} from "@/lib/app-timezone";

import type { Report, ReportStatus, ReportType } from "./report-presentation";

export type ReportsSummary = components["schemas"]["ReportsSummaryResponse"];
export type SummaryBucket = ReportsSummary["buckets"][number];
export type SummaryUnit = ReportsSummary["unit"];

/** The design's quick ranges; `custom` is a range picked in the calendar. */
export type RangePreset = "1d" | "7d" | "30d";
export const RANGE_PRESETS: readonly {
  key: RangePreset;
  label: string;
  days: number;
}[] = [
  { key: "1d", label: "1D", days: 1 },
  { key: "7d", label: "7D", days: 7 },
  { key: "30d", label: "30D", days: 30 },
];

export interface DashboardRange {
  preset: RangePreset | null;
  /** Inclusive EAT calendar dates, `YYYY-MM-DD`. */
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;
export const MAX_RANGE_DAYS = 366;

/** Today's EAT calendar date. */
export function todayInAppZone(now: Date = new Date()): string {
  return utcToZonedLocal(now.toISOString(), APP_TIME_ZONE).slice(0, 10);
}

export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00.000Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function presetRange(
  preset: RangePreset,
  today: string,
): DashboardRange {
  const days = RANGE_PRESETS.find((entry) => entry.key === preset)!.days;
  return { preset, from: addDays(today, -(days - 1)), to: today };
}

export function rangeDays(range: Pick<DashboardRange, "from" | "to">): number {
  return (
    (Date.parse(`${range.to}T00:00:00.000Z`) -
      Date.parse(`${range.from}T00:00:00.000Z`)) /
      DAY_MS +
    1
  );
}

/** A custom range is valid when both dates exist, in order, within a year. */
export function customRangeError(from: string, to: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    return "Choose a start and an end date.";
  const days = rangeDays({ from, to });
  if (Number.isNaN(days)) return "Choose a start and an end date.";
  if (days < 1) return "The end date must be on or after the start date.";
  if (days > MAX_RANGE_DAYS) return "Choose a range of at most 366 days.";
  return null;
}

const utc = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const day = (ymd: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(
    utc(ymd),
  );

/** Calendar dates as one compact span: "Dec 3, 2026", "Nov 1 – 30, 2026",
 * "Nov 29 – Dec 5, 2026", "Dec 28, 2026 – Jan 3, 2027". */
export function formatDateSpan(from: string, to: string): string {
  if (from === to)
    return day(from, { month: "short", day: "numeric", year: "numeric" });
  if (from.slice(0, 4) !== to.slice(0, 4))
    return `${day(from, { month: "short", day: "numeric", year: "numeric" })} – ${day(to, { month: "short", day: "numeric", year: "numeric" })}`;
  if (from.slice(0, 7) === to.slice(0, 7))
    return `${day(from, { month: "short", day: "numeric" })} – ${day(to, { day: "numeric" })}, ${to.slice(0, 4)}`;
  return `${day(from, { month: "short", day: "numeric" })} – ${day(to, { month: "short", day: "numeric" })}, ${to.slice(0, 4)}`;
}

/** The range button's text, as the design writes it: "Nov 8 – Dec 7, 2026". */
export function formatRangeButton(range: DashboardRange): string {
  if (range.from === range.to)
    return day(range.from, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  if (range.from.slice(0, 4) !== range.to.slice(0, 4))
    return formatDateSpan(range.from, range.to);
  return `${day(range.from, { month: "short", day: "numeric" })} – ${day(range.to, { month: "short", day: "numeric" })}, ${range.to.slice(0, 4)}`;
}

const UNIT_WORDS: Record<SummaryUnit, string> = {
  HOUR2: "Per two hours",
  DAY: "Per day",
  WEEK: "Per week",
  MONTH: "Per month",
};

/** The volume chart's subtitle: "Per week, last 30 days". */
export function volumeSubtitle(
  unit: SummaryUnit,
  range: DashboardRange,
): string {
  const span =
    range.preset === "1d"
      ? "today"
      : range.preset
        ? `last ${rangeDays(range)} days`
        : formatDateSpan(range.from, range.to);
  return `${UNIT_WORDS[unit]}, ${span}`;
}

const zoned = (iso: string, options: Intl.DateTimeFormatOptions) =>
  formatInZone(iso, options);

function hourLabel(iso: string): string {
  return zoned(iso, { hour: "numeric", hour12: true })
    .replace(/\s/g, "")
    .toLowerCase();
}

/** Axis tick and tooltip label for one bucket, in EAT. */
export function bucketLabels(
  bucket: Pick<SummaryBucket, "start" | "end">,
  unit: SummaryUnit,
  count: number,
): { tick: string; long: string } {
  const lastInstant = new Date(Date.parse(bucket.end) - 1).toISOString();
  switch (unit) {
    case "HOUR2":
      return {
        tick: hourLabel(bucket.start),
        long: `${hourLabel(bucket.start)} – ${hourLabel(bucket.end)} EAT`,
      };
    case "DAY":
      return {
        tick:
          count <= 7
            ? zoned(bucket.start, { weekday: "short" })
            : zoned(bucket.start, { month: "short", day: "numeric" }),
        long: zoned(bucket.start, {
          weekday: "short",
          month: "short",
          day: "numeric",
        }),
      };
    case "WEEK": {
      const start = zoned(bucket.start, { month: "short", day: "numeric" });
      const end = zoned(lastInstant, { month: "short", day: "numeric" });
      return { tick: start, long: start === end ? start : `${start} – ${end}` };
    }
    case "MONTH":
      return {
        tick: zoned(bucket.start, { month: "short" }),
        long: zoned(bucket.start, { month: "long", year: "numeric" }),
      };
  }
}

/** Five evenly spaced y-axis ticks over a rounded maximum, top first. */
const NICE_STEPS = [1, 2, 3, 5, 10, 15, 20, 25, 30, 50, 75, 100, 150, 200, 250];

/** Five evenly spaced whole-number y-axis ticks, top first: the smallest
 * "nice" step whose four intervals cover the tallest bar. */
export function chartScale(values: readonly number[]): {
  top: number;
  ticks: number[];
} {
  const max = Math.max(1, ...values);
  let step = NICE_STEPS.find((candidate) => candidate * 4 >= max);
  if (step === undefined) {
    const magnitude = 10 ** Math.floor(Math.log10(max / 4));
    step = Math.ceil(max / 4 / magnitude) * magnitude;
  }
  const top = step * 4;
  return { top, ticks: [4, 3, 2, 1, 0].map((index) => step * index) };
}

/** Polyline points for a 100×36 sparkline; null gaps carry the last value. */
export function sparkPoints(values: readonly (number | null)[]): string {
  let last: number | null = null;
  const filled = values.map((value) => {
    if (value !== null) last = value;
    return last;
  });
  const first = filled.find((value) => value !== null) ?? 0;
  const series = filled.map((value) => value ?? first);
  if (series.length === 0) return "0,18 100,18";
  if (series.length === 1) return `0,18 100,18`;
  const max = Math.max(...series);
  const min = Math.min(...series);
  const range = max - min || 1;
  return series
    .map((value, index) => {
      const x = (index / (series.length - 1)) * 100;
      const y = max === min ? 18 : 32 - ((value - min) / range) * 28;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

export type DeltaTone = "good" | "warn" | "neutral";
export interface Delta {
  text: string;
  tone: DeltaTone;
  description: string;
}

const signed = (value: number, digits = 0) => {
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return "±0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(digits)}`;
};

function tone(change: number, higherIsBetter: boolean): DeltaTone {
  if (change === 0) return "neutral";
  return change > 0 === higherIsBetter ? "good" : "warn";
}

/** "+12%" against the previous range of equal length. */
export function countDelta(current: number, previous: number): Delta {
  if (previous === 0)
    return {
      text: current === 0 ? "±0" : `+${current}`,
      tone: tone(current, true),
      description: "No reports in the previous period",
    };
  const percent = ((current - previous) / previous) * 100;
  return {
    text: `${signed(percent)}%`,
    tone: tone(Math.round(percent), true),
    description: `${previous} in the previous period`,
  };
}

export function rateDelta(
  current: number | null,
  previous: number | null,
): Delta | null {
  if (current === null || previous === null) return null;
  const change = current - previous;
  return {
    text: `${signed(change)} pts`,
    tone: tone(change, true),
    description: `${previous}% in the previous period`,
  };
}

/** Review time reads in days from a day upward, otherwise in hours. */
export function formatDuration(hours: number | null): string {
  if (hours === null) return "—";
  if (hours >= 24) {
    const days = Math.round((hours / 24) * 10) / 10;
    return `${days} ${days === 1 ? "day" : "days"}`;
  }
  const rounded = Math.round(hours * 10) / 10;
  return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
}

export function durationDelta(
  current: number | null,
  previous: number | null,
): Delta | null {
  if (current === null || previous === null) return null;
  const change = current - previous;
  const inDays = Math.max(current, previous) >= 24;
  return {
    text: inDays ? `${signed(change / 24, 1)} d` : `${signed(change, 1)} h`,
    // Faster review is better.
    tone: tone(Number(change.toFixed(1)), false),
    description: `${formatDuration(previous)} in the previous period`,
  };
}

export function awaitingDelta(current: number, previous: number): Delta {
  const change = current - previous;
  return {
    text: signed(change),
    // More reports waiting is a warning, as in the design.
    tone: change > 0 ? "warn" : change < 0 ? "good" : "neutral",
    description: `${previous} in the previous period`,
  };
}

export const CATEGORY_COLORS: Record<ReportType, string> = {
  DAILY: "#2F6DC4",
  WEEKLY: "#D9895F",
  MONTHLY: "#A3376A",
  POST_EVENT: "#2E7D6B",
  CAMPAIGN_COMPLETION: "#8A6A1F",
};

/** The design shows Daily, Weekly and Monthly always; other report types
 * appear only when the range holds some. */
export function categoryRows(byType: ReportsSummary["byType"]) {
  const counts = new Map(byType.map((entry) => [entry.type, entry.count]));
  const always: ReportType[] = ["DAILY", "WEEKLY", "MONTHLY"];
  const extra = byType
    .map((entry) => entry.type)
    .filter((type) => !always.includes(type));
  const types = [...always, ...extra];
  const total = types.reduce((sum, type) => sum + (counts.get(type) ?? 0), 0);
  return {
    total,
    rows: types.map((type) => {
      const count = counts.get(type) ?? 0;
      return {
        type,
        count,
        percent: total === 0 ? 0 : Math.round((count / total) * 100),
        color: CATEGORY_COLORS[type],
      };
    }),
  };
}

/** The design's status words for the recent-reports table and pipeline. */
export const DASHBOARD_STATUS: Record<
  ReportStatus,
  { label: string; tone: "draft" | "review" | "approved" | "returned" }
> = {
  DRAFT: { label: "Draft", tone: "draft" },
  SUBMITTED: { label: "Awaiting review", tone: "review" },
  UNDER_REVIEW: { label: "Under review", tone: "review" },
  REVIEWED: { label: "Approved", tone: "approved" },
  CHANGES_REQUESTED: { label: "Returned", tone: "returned" },
};

export function initials(name: string): string {
  const words = name
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  return (
    words.length > 1
      ? `${words[0]![0]}${words[1]![0]}`
      : (words[0] ?? "?").slice(0, 2)
  ).toUpperCase();
}

/** Page buttons around the current page, at most five. */
export function pageWindow(page: number, pages: number): number[] {
  const size = Math.min(5, pages);
  const start = Math.min(Math.max(1, page - 2), pages - size + 1);
  return Array.from({ length: size }, (_, index) => start + index);
}

const CSV_HEADER = [
  "Title",
  "Category",
  "Status",
  "Author",
  "Department",
  "Period start",
  "Period end",
  "Submitted (EAT)",
  "Reviewed (EAT)",
];

function csvCell(value: string): string {
  // Neutralise spreadsheet formulas and quote every cell.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

const stamp = (iso: string | null) =>
  iso ? utcToZonedLocal(iso).replace("T", " ") : "";

/** The raw-data export: one row per report, times in EAT. */
export function reportsCsv(
  reports: readonly Report[],
  label: {
    type: (type: ReportType) => string;
    status: (status: ReportStatus) => string;
    author: (report: Report) => string;
    department: (report: Report) => string;
  },
): string {
  const rows = reports.map((report) =>
    [
      report.title,
      label.type(report.type),
      label.status(report.status),
      label.author(report),
      label.department(report),
      report.periodStart,
      report.periodEnd,
      stamp(report.submittedAt),
      stamp(report.reviewedAt),
    ]
      .map(csvCell)
      .join(","),
  );
  return [CSV_HEADER.map(csvCell).join(","), ...rows].join("\r\n");
}

/** The review pipeline's stages; each is one or more report statuses. */
export type ReportStage = "DRAFT" | "AWAITING" | "APPROVED" | "RETURNED";
export const STAGE_STATUSES: Record<ReportStage, readonly ReportStatus[]> = {
  DRAFT: ["DRAFT"],
  AWAITING: ["SUBMITTED", "UNDER_REVIEW"],
  APPROVED: ["REVIEWED"],
  RETURNED: ["CHANGES_REQUESTED"],
};
export const REPORT_STAGES = Object.keys(STAGE_STATUSES) as ReportStage[];

/** The stage a status filter selects, or null when it is none of them. */
export function stageOf(
  statuses: readonly ReportStatus[] | null | undefined,
): ReportStage | null {
  if (!statuses?.length) return null;
  const key = [...statuses].sort().join(",");
  return (
    REPORT_STAGES.find(
      (stage) => [...STAGE_STATUSES[stage]].sort().join(",") === key,
    ) ?? null
  );
}

/** "Dec 3, 2026 · 2:05 PM" in EAT, for the Submitted column. */
export function formatSubmitted(iso: string): string {
  return formatInZone(iso, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).replace(/, (\d{1,2}:\d{2})/, " · $1");
}
