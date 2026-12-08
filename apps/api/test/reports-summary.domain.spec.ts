import { describe, expect, it } from "vitest";

import {
  activityAt,
  buildReportsSummary,
  isOnTime,
  summaryWindow,
  type SummaryRow,
} from "../src/reports/reports-summary.domain.js";

const at = (iso: string) => new Date(iso);
const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

describe("reports summary window", () => {
  it("uses EAT day boundaries and the equally long range before it", () => {
    const window = summaryWindow("2026-11-08", "2026-12-07")!;
    expect(window.start.toISOString()).toBe("2026-11-07T21:00:00.000Z");
    expect(window.endExclusive.toISOString()).toBe("2026-12-07T21:00:00.000Z");
    expect(window.previousFrom).toBe("2026-10-09");
    expect(window.previousTo).toBe("2026-11-07");
    expect(window.unit).toBe("WEEK");
    expect(window.buckets).toHaveLength(5);
    expect(window.buckets.at(-1)!.end).toEqual(window.endExclusive);
  });

  it("picks two-hour, daily and monthly buckets by span", () => {
    expect(summaryWindow("2026-12-07", "2026-12-07")!.buckets).toHaveLength(12);
    const week = summaryWindow("2026-12-01", "2026-12-07")!;
    expect(week.unit).toBe("DAY");
    expect(week.buckets).toHaveLength(7);
    const year = summaryWindow("2026-01-15", "2026-12-31")!;
    expect(year.unit).toBe("MONTH");
    expect(year.buckets).toHaveLength(12);
    expect(year.buckets[1]!.start.toISOString()).toBe(
      "2026-01-31T21:00:00.000Z",
    );
  });

  it("rejects inverted, malformed and over-long ranges", () => {
    expect(summaryWindow("2026-12-07", "2026-12-01")).toBeNull();
    expect(summaryWindow("2026-02-30", "2026-03-01")).toBeNull();
    expect(summaryWindow("2025-01-01", "2026-12-31")).toBeNull();
  });
});

describe("on-time rule", () => {
  it("counts a submission until the end of the period's last EAT day", () => {
    const periodEnd = date("2026-12-03");
    expect(
      isOnTime({ submittedAt: at("2026-12-03T20:59:59.000Z"), periodEnd }),
    ).toBe(true);
    expect(
      isOnTime({ submittedAt: at("2026-12-03T21:00:00.000Z"), periodEnd }),
    ).toBe(false);
  });
});

describe("activity date", () => {
  it("is the latest submission, or creation for a never-submitted draft", () => {
    const createdAt = at("2026-11-01T08:00:00.000Z");
    expect(
      activityAt({ submittedAt: at("2026-12-01T08:00:00.000Z"), createdAt }),
    ).toEqual(at("2026-12-01T08:00:00.000Z"));
    expect(activityAt({ submittedAt: null, createdAt })).toEqual(createdAt);
  });
});

describe("buildReportsSummary", () => {
  const window = summaryWindow("2026-12-01", "2026-12-07")!;
  const created = at("2026-11-20T08:00:00.000Z");
  const row = (overrides: Partial<SummaryRow>): SummaryRow => ({
    submittedAt: null,
    createdAt: created,
    periodEnd: date("2026-12-01"),
    reviewedAt: null,
    status: "DRAFT",
    type: "DAILY",
    departmentId: null,
    reportToId: null,
    ...overrides,
  });
  const rows: SummaryRow[] = [
    // On time, approved 24 h later, Marketing.
    row({
      submittedAt: at("2026-12-01T08:00:00.000Z"),
      periodEnd: date("2026-12-01"),
      reviewedAt: at("2026-12-02T08:00:00.000Z"),
      status: "REVIEWED",
      departmentId: "m",
    }),
    // Late (period ended Nov 30), awaiting review, Marketing.
    row({
      submittedAt: at("2026-12-02T08:00:00.000Z"),
      periodEnd: date("2026-11-30"),
      status: "SUBMITTED",
      departmentId: "m",
      reportToId: "me",
    }),
    // On time, returned an hour later, no department: totals only.
    row({
      submittedAt: at("2026-12-05T08:00:00.000Z"),
      periodEnd: date("2026-12-05"),
      reviewedAt: at("2026-12-05T09:00:00.000Z"),
      status: "CHANGES_REQUESTED",
      type: "MONTHLY",
    }),
    // A draft created in range: dated by its creation.
    row({ createdAt: at("2026-12-03T08:00:00.000Z"), type: "WEEKLY" }),
    // A draft created before the range: excluded.
    row({ createdAt: at("2026-11-01T08:00:00.000Z") }),
    // Previous range: approved 12 h after submission, under review count.
    row({
      submittedAt: at("2026-11-28T08:00:00.000Z"),
      periodEnd: date("2026-11-28"),
      reviewedAt: at("2026-11-28T20:00:00.000Z"),
      status: "REVIEWED",
      departmentId: "m",
    }),
    row({
      submittedAt: at("2026-11-29T08:00:00.000Z"),
      periodEnd: date("2026-11-29"),
      status: "UNDER_REVIEW",
    }),
  ];
  const summary = buildReportsSummary(window, rows);

  it("compares volume, on-time rate, review time and awaiting review", () => {
    expect(summary.submitted).toEqual({ current: 3, previous: 2 });
    expect(summary.onTimeRate).toEqual({ current: 67, previous: 100 });
    expect(summary.avgReviewHours).toEqual({ current: 12.5, previous: 12 });
    expect(summary.awaitingReview).toEqual({ current: 1, previous: 1 });
  });

  it("buckets submissions per EAT day", () => {
    expect(summary.buckets.map((bucket) => bucket.submitted)).toEqual([
      1, 1, 0, 0, 1, 0, 0,
    ]);
    expect(summary.buckets[0]!.avgReviewHours).toBe(24);
    expect(summary.buckets[2]!.avgReviewHours).toBeNull();
    expect(summary.buckets[1]!.awaitingReview).toBe(1);
  });

  it("splits the same population by category and pipeline state", () => {
    expect(summary.byType).toEqual([
      { type: "DAILY", count: 2 },
      { type: "MONTHLY", count: 1 },
      { type: "WEEKLY", count: 1 },
    ]);
    expect(summary.pipeline).toEqual({
      draft: 1,
      awaitingReview: 1,
      approved: 1,
      returned: 1,
    });
    expect(summary.avgApprovalHours).toBe(24);
  });

  it("rates departments on their own submissions only", () => {
    expect(summary.byDepartment).toEqual([
      { departmentId: "m", submitted: 2, onTime: 1, onTimeRate: 50 },
    ]);
  });

  it("counts only the awaiting reports the filter keeps", () => {
    const mine = buildReportsSummary(
      window,
      [
        ...rows,
        // Awaiting someone else's decision: shown elsewhere, not counted.
        row({
          submittedAt: at("2026-12-04T08:00:00.000Z"),
          periodEnd: date("2026-12-04"),
          status: "UNDER_REVIEW",
          reportToId: "someone-else",
        }),
      ],
      (candidate) => candidate.reportToId === "me",
    );
    expect(mine.awaitingReview).toEqual({ current: 1, previous: 0 });
    expect(mine.pipeline.awaitingReview).toBe(1);
    expect(mine.buckets[1]!.awaitingReview).toBe(1);
    expect(mine.buckets[3]!.awaitingReview).toBe(0);
    // Everything else still covers every visible report.
    expect(mine.submitted).toEqual({ current: 4, previous: 2 });
  });

  it("returns empty, null-rated results when nothing matches", () => {
    const empty = buildReportsSummary(window, []);
    expect(empty.submitted).toEqual({ current: 0, previous: 0 });
    expect(empty.onTimeRate).toEqual({ current: null, previous: null });
    expect(empty.avgApprovalHours).toBeNull();
    expect(empty.byType).toEqual([]);
  });
});
