import { describe, expect, it } from "vitest";

import {
  bucketLabels,
  categoryRows,
  chartScale,
  countDelta,
  customRangeError,
  durationDelta,
  formatDateSpan,
  formatDuration,
  formatRangeButton,
  pageWindow,
  presetRange,
  reportsCsv,
  todayInAppZone,
} from "./reports-dashboard";

describe("reports dashboard helpers", () => {
  it("takes today from the EAT calendar", () => {
    // 22:30 UTC on Dec 7 is already Dec 8 in Addis Ababa.
    expect(todayInAppZone(new Date("2026-12-07T22:30:00Z"))).toBe("2026-12-08");
  });

  it("builds preset ranges ending today", () => {
    expect(presetRange("30d", "2026-12-07")).toEqual({
      preset: "30d",
      from: "2026-11-08",
      to: "2026-12-07",
    });
    expect(presetRange("1d", "2026-12-07").from).toBe("2026-12-07");
  });

  it("validates custom ranges", () => {
    expect(customRangeError("2026-12-07", "2026-12-01")).toMatch(/on or after/);
    expect(customRangeError("2025-01-01", "2026-12-31")).toMatch(/366/);
    expect(customRangeError("", "2026-12-01")).toMatch(/Choose/);
    expect(customRangeError("2026-12-01", "2026-12-07")).toBeNull();
  });

  it("formats date spans the way the design writes them", () => {
    expect(formatDateSpan("2026-12-03", "2026-12-03")).toBe("Dec 3, 2026");
    expect(formatDateSpan("2026-11-01", "2026-11-30")).toBe("Nov 1 – 30, 2026");
    expect(formatDateSpan("2026-11-29", "2026-12-05")).toBe(
      "Nov 29 – Dec 5, 2026",
    );
    expect(
      formatRangeButton({
        preset: "30d",
        from: "2026-11-08",
        to: "2026-12-07",
      }),
    ).toBe("Nov 8 – Dec 7, 2026");
    expect(
      formatRangeButton({ preset: "1d", from: "2026-12-07", to: "2026-12-07" }),
    ).toBe("Mon, Dec 7, 2026");
  });

  it("labels buckets in EAT", () => {
    expect(
      bucketLabels(
        { start: "2026-12-07T05:00:00.000Z", end: "2026-12-07T07:00:00.000Z" },
        "HOUR2",
        12,
      ),
    ).toEqual({ tick: "8am", long: "8am – 10am EAT" });
    expect(
      bucketLabels(
        { start: "2026-11-07T21:00:00.000Z", end: "2026-11-14T21:00:00.000Z" },
        "WEEK",
        5,
      ),
    ).toEqual({ tick: "Nov 8", long: "Nov 8 – Nov 14" });
  });

  it("scales the volume axis to whole, evenly spaced ticks", () => {
    expect(chartScale([42, 51, 47, 58, 21]).ticks).toEqual([60, 45, 30, 15, 0]);
    expect(chartScale([0, 0]).ticks).toEqual([4, 3, 2, 1, 0]);
    expect(chartScale([2400]).top).toBeGreaterThanOrEqual(2400);
  });

  it("describes changes against the previous period", () => {
    expect(countDelta(219, 196)).toMatchObject({ text: "+12%", tone: "good" });
    expect(countDelta(0, 0).text).toBe("±0");
    expect(durationDelta(38.4, 50.4)).toMatchObject({
      text: "−0.5 d",
      tone: "good",
    });
    expect(formatDuration(5)).toBe("5 hours");
    expect(formatDuration(null)).toBe("—");
  });

  it("always lists daily, weekly and monthly, then other types present", () => {
    const { total, rows } = categoryRows([
      { type: "POST_EVENT", count: 1 },
      { type: "DAILY", count: 3 },
    ]);
    expect(total).toBe(4);
    expect(rows.map((row) => [row.type, row.count, row.percent])).toEqual([
      ["DAILY", 3, 75],
      ["WEEKLY", 0, 0],
      ["MONTHLY", 0, 0],
      ["POST_EVENT", 1, 25],
    ]);
  });

  it("windows page numbers around the current page", () => {
    expect(pageWindow(1, 2)).toEqual([1, 2]);
    expect(pageWindow(6, 20)).toEqual([4, 5, 6, 7, 8]);
    expect(pageWindow(20, 20)).toEqual([16, 17, 18, 19, 20]);
  });

  it("exports CSV with EAT times and formula-safe cells", () => {
    const csv = reportsCsv(
      [
        {
          id: "r",
          title: "=HYPERLINK(1)",
          type: "DAILY",
          status: "REVIEWED",
          periodStart: "2026-12-01",
          periodEnd: "2026-12-01",
          submittedAt: "2026-12-01T18:30:00.000Z",
          reviewedAt: null,
        } as never,
      ],
      {
        type: () => "Daily",
        status: () => "Approved",
        author: () => 'A "quoted" name',
        department: () => "No department",
      },
    );
    const [, row] = csv.split("\r\n");
    expect(row).toBe(
      `"'=HYPERLINK(1)","Daily","Approved","A ""quoted"" name","No department","2026-12-01","2026-12-01","2026-12-01 21:30",""`,
    );
  });
});
