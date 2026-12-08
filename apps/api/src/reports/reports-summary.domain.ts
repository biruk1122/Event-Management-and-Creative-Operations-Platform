import {
  APP_CALENDAR_TIME_ZONE,
  localDayStartUtc,
} from "../analytics/analytics.policy.js";
import type { ReportStatus, ReportType } from "../generated/prisma/client.js";

/**
 * Reporting summary for the Reports page: volume, timeliness and review
 * progress, derived from the report rows the caller may already read.
 *
 * Every card uses one population, the same one the report list's date range
 * uses: reports whose activity date falls in the range. A report's activity
 * date is its latest submission, or its creation for a draft that was never
 * submitted (drafts have no submission time). Calendar days are Addis Ababa
 * (EAT) days.
 *
 * A report is on time when it was submitted before the end of its period's
 * last EAT day - the same cut-off the report reminder scheduler uses.
 */

export const SUMMARY_MAX_DAYS = 366;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export type SummaryUnit = "HOUR2" | "DAY" | "WEEK" | "MONTH";

export interface SummaryRow {
  submittedAt: Date | null;
  createdAt: Date;
  periodEnd: Date;
  reviewedAt: Date | null;
  status: ReportStatus;
  type: ReportType;
  departmentId: string | null;
  reportToId: string | null;
}

/** Latest submission, or creation for a never-submitted draft. */
export function activityAt(row: Pick<SummaryRow, "submittedAt" | "createdAt">) {
  return row.submittedAt ?? row.createdAt;
}

export interface SummaryWindow {
  /** Inclusive EAT calendar dates, `YYYY-MM-DD`. */
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  /** Instants: [start, endExclusive) of the range and the one before it. */
  start: Date;
  endExclusive: Date;
  previousStart: Date;
  unit: SummaryUnit;
  buckets: { start: Date; end: Date }[];
}

export interface SummaryBucket {
  start: string;
  end: string;
  submitted: number;
  onTime: number;
  /** Mean hours from submission to the review decision, or null. */
  avgReviewHours: number | null;
  awaitingReview: number;
}

export interface SummaryComparison {
  current: number | null;
  previous: number | null;
}

export interface ReportsSummary {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  unit: SummaryUnit;
  buckets: SummaryBucket[];
  submitted: SummaryComparison;
  onTimeRate: SummaryComparison;
  avgReviewHours: SummaryComparison;
  awaitingReview: SummaryComparison;
  byType: { type: ReportType; count: number }[];
  byDepartment: {
    departmentId: string;
    submitted: number;
    onTime: number;
    onTimeRate: number;
  }[];
  pipeline: {
    draft: number;
    awaitingReview: number;
    approved: number;
    returned: number;
  };
  avgApprovalHours: number | null;
}

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(value: string, days: number): string {
  return ymd(new Date(Date.parse(`${value}T00:00:00.000Z`) + days * DAY_MS));
}

function eatStart(value: string): Date {
  return localDayStartUtc(value, APP_CALENDAR_TIME_ZONE);
}

/** Validated window and buckets; returns null for an invalid range. */
export function summaryWindow(from: string, to: string): SummaryWindow | null {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
    ymd(new Date(`${value}T00:00:00.000Z`)) === value;
  if (!valid(from) || !valid(to)) return null;
  const days =
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) /
      DAY_MS +
    1;
  if (days < 1 || days > SUMMARY_MAX_DAYS) return null;

  const start = eatStart(from);
  const endExclusive = eatStart(addDays(to, 1));
  const previousFrom = addDays(from, -days);
  const previousTo = addDays(from, -1);
  const unit: SummaryUnit =
    days === 1 ? "HOUR2" : days <= 14 ? "DAY" : days <= 92 ? "WEEK" : "MONTH";

  const buckets: { start: Date; end: Date }[] = [];
  if (unit === "HOUR2") {
    for (let hour = 0; hour < 24; hour += 2)
      buckets.push({
        start: new Date(start.getTime() + hour * HOUR_MS),
        end: new Date(start.getTime() + (hour + 2) * HOUR_MS),
      });
  } else if (unit === "MONTH") {
    let cursor = from;
    while (cursor <= to) {
      const next = `${cursor.slice(0, 7)}-01`;
      const following = ymd(
        new Date(
          Date.UTC(Number(next.slice(0, 4)), Number(next.slice(5, 7)), 1),
        ),
      );
      const end = following > to ? addDays(to, 1) : following;
      buckets.push({ start: eatStart(cursor), end: eatStart(end) });
      cursor = end;
    }
  } else {
    const step = unit === "DAY" ? 1 : 7;
    for (let offset = 0; offset < days; offset += step) {
      const bucketEnd = Math.min(offset + step, days);
      buckets.push({
        start: eatStart(addDays(from, offset)),
        end: eatStart(addDays(from, bucketEnd)),
      });
    }
  }
  return {
    from,
    to,
    previousFrom,
    previousTo,
    start,
    endExclusive,
    previousStart: eatStart(previousFrom),
    unit,
    buckets,
  };
}

/** Submitted before the end of its period's last EAT day. */
export function isOnTime(row: { submittedAt: Date; periodEnd: Date }) {
  return row.submittedAt < eatStart(addDays(ymd(row.periodEnd), 1));
}

function reviewHours(row: {
  submittedAt: Date | null;
  reviewedAt: Date | null;
}): number | null {
  if (!row.submittedAt || !row.reviewedAt || row.reviewedAt < row.submittedAt)
    return null;
  return (row.reviewedAt.getTime() - row.submittedAt.getTime()) / HOUR_MS;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return (
    Math.round(
      (values.reduce((sum, value) => sum + value, 0) / values.length) * 10,
    ) / 10
  );
}

function rate(onTime: number, total: number): number | null {
  return total === 0 ? null : Math.round((onTime / total) * 100);
}

const AWAITING: readonly ReportStatus[] = ["SUBMITTED", "UNDER_REVIEW"];

type Submitted = SummaryRow & { submittedAt: Date };
const submittedOnly = (rows: readonly SummaryRow[]) =>
  rows.filter((row): row is Submitted => row.submittedAt !== null);

/** Which awaiting reports count toward "Awaiting review" for the caller. */
export type AwaitingFilter = (row: SummaryRow) => boolean;

const everyAwaiting: AwaitingFilter = () => true;

function stats(rows: readonly SummaryRow[], counts: AwaitingFilter) {
  const submitted = submittedOnly(rows);
  const onTime = submitted.filter(isOnTime).length;
  return {
    submitted: submitted.length,
    onTime,
    rate: rate(onTime, submitted.length),
    review: mean(
      submitted
        .map(reviewHours)
        .filter((value): value is number => value !== null),
    ),
    awaiting: rows.filter((row) => AWAITING.includes(row.status) && counts(row))
      .length,
  };
}

/**
 * Build the summary from the caller's visible rows for both ranges.
 * `awaitingFor` narrows "Awaiting review" (KPI, buckets and pipeline) to the
 * reports the caller must decide; by default every awaiting row counts.
 */
export function buildReportsSummary(
  window: SummaryWindow,
  rows: readonly SummaryRow[],
  awaitingFor: AwaitingFilter = everyAwaiting,
): ReportsSummary {
  const between = (from: Date, to: Date) => (row: SummaryRow) => {
    const at = activityAt(row);
    return at >= from && at < to;
  };
  const current = rows.filter(between(window.start, window.endExclusive));
  const previous = rows.filter(between(window.previousStart, window.start));
  const now = stats(current, awaitingFor);
  const before = stats(previous, awaitingFor);

  const buckets = window.buckets.map((bucket) => {
    const inBucket = stats(
      current.filter(between(bucket.start, bucket.end)),
      awaitingFor,
    );
    return {
      start: bucket.start.toISOString(),
      end: bucket.end.toISOString(),
      submitted: inBucket.submitted,
      onTime: inBucket.onTime,
      avgReviewHours: inBucket.review,
      awaitingReview: inBucket.awaiting,
    };
  });

  const typeCounts = new Map<ReportType, number>();
  for (const row of current)
    typeCounts.set(row.type, (typeCounts.get(row.type) ?? 0) + 1);

  const departments = new Map<string, { submitted: number; onTime: number }>();
  for (const row of submittedOnly(current)) {
    if (!row.departmentId) continue;
    const entry = departments.get(row.departmentId) ?? {
      submitted: 0,
      onTime: 0,
    };
    entry.submitted += 1;
    if (isOnTime(row)) entry.onTime += 1;
    departments.set(row.departmentId, entry);
  }

  const count = (status: ReportStatus) =>
    current.filter((row) => row.status === status).length;

  return {
    from: window.from,
    to: window.to,
    previousFrom: window.previousFrom,
    previousTo: window.previousTo,
    unit: window.unit,
    buckets,
    submitted: { current: now.submitted, previous: before.submitted },
    onTimeRate: { current: now.rate, previous: before.rate },
    avgReviewHours: { current: now.review, previous: before.review },
    awaitingReview: { current: now.awaiting, previous: before.awaiting },
    byType: [...typeCounts.entries()]
      .map(([type, total]) => ({ type, count: total }))
      .sort((a, b) => b.count - a.count),
    byDepartment: [...departments.entries()]
      .map(([departmentId, entry]) => ({
        departmentId,
        submitted: entry.submitted,
        onTime: entry.onTime,
        onTimeRate: rate(entry.onTime, entry.submitted) ?? 0,
      }))
      .sort((a, b) => b.onTimeRate - a.onTimeRate || b.submitted - a.submitted),
    pipeline: {
      draft: count("DRAFT"),
      awaitingReview: now.awaiting,
      approved: count("REVIEWED"),
      returned: count("CHANGES_REQUESTED"),
    },
    // Approved reports in the range: latest submission to the approval.
    avgApprovalHours: mean(
      current
        .filter((row) => row.status === "REVIEWED")
        .map(reviewHours)
        .filter((value): value is number => value !== null),
    ),
  };
}
