import { describe, expect, it } from "vitest";
import {
  apiPeriod,
  currentMonth,
  monthsIn,
  monthsLabel,
  presetRange,
  rangeError,
  rangeLabel,
  readView,
  viewQuery,
} from "./analytics-period";

const DEPT = "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e01";
const params = (query: string) => new URLSearchParams(query);
// 2026-12-31 22:30 UTC is already 2027-01-01 01:30 in East Africa Time.
const newYearEat = new Date("2026-12-31T22:30:00Z");
const december = new Date("2026-12-09T08:00:00Z");

describe("analytics periods (East Africa Time)", () => {
  it("reads the current month in EAT, not UTC", () => {
    expect(currentMonth(newYearEat)).toBe("2027-01");
    expect(currentMonth(new Date("2026-11-30T20:59:59Z"))).toBe("2026-11");
    expect(currentMonth(new Date("2026-11-30T21:00:00Z"))).toBe("2026-12");
  });
  it.each([
    ["1M", "2026-12", "2026-12"],
    ["3M", "2026-10", "2026-12"],
    ["6M", "2026-07", "2026-12"],
    ["12M", "2026-01", "2026-12"],
  ] as const)("%s ends with the current month", (preset, from, to) => {
    expect(presetRange(preset, december)).toEqual({ from, to });
  });
  it("crosses year boundaries", () => {
    expect(presetRange("3M", newYearEat)).toEqual({
      from: "2026-11",
      to: "2027-01",
    });
  });
  it("converts inclusive months to the API's exclusive dates", () => {
    expect(apiPeriod({ from: "2026-07", to: "2026-12" })).toEqual({
      from: "2026-07-01",
      toExclusive: "2027-01-01",
    });
    expect(monthsIn({ from: "2026-11", to: "2027-02" })).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });
  it("labels ranges as in the design", () => {
    expect(rangeLabel({ from: "2026-07", to: "2026-12" })).toBe(
      "Jul 1, 2026 → Jan 1, 2027",
    );
    expect(monthsLabel({ from: "2026-07", to: "2026-12" })).toBe(
      "Jul–Dec 2026",
    );
    expect(monthsLabel({ from: "2026-11", to: "2027-02" })).toBe(
      "Nov 2026 – Feb 2027",
    );
    expect(monthsLabel({ from: "2026-12", to: "2026-12" })).toBe("Dec 2026");
  });
  it("accepts 1 to 12 whole months only", () => {
    expect(rangeError({ from: "2026-01", to: "2026-12" })).toBeNull();
    expect(rangeError({ from: "2026-05", to: "2026-05" })).toBeNull();
    expect(rangeError({ from: "2025-12", to: "2026-12" })).toMatch(
      /at most 12/,
    );
    expect(rangeError({ from: "2026-06", to: "2026-05" })).toMatch(/before/);
    expect(rangeError({ from: "", to: "2026-05" })).toMatch(/Choose/);
    expect(rangeError({ from: "2026-13", to: "2026-12" })).toMatch(/Choose/);
  });
});

describe("analytics URL view", () => {
  it("defaults to six months, departments, 25 rows, page 1", () => {
    expect(readView(params(""), true, december)).toEqual({
      preset: "6M",
      range: { from: "2026-07", to: "2026-12" },
      departmentId: "",
      delivery: "departments",
      subjectId: "",
      pageSize: 25,
      page: 1,
    });
  });
  it("round-trips a custom range and filters", () => {
    const view = readView(
      params(
        `from=2026-02&to=2026-04&department=${DEPT}&view=employees&subject=${DEPT}&size=50&page=3`,
      ),
      true,
      december,
    );
    expect(view).toEqual({
      preset: null,
      range: { from: "2026-02", to: "2026-04" },
      departmentId: DEPT,
      delivery: "employees",
      subjectId: DEPT,
      pageSize: 50,
      page: 3,
    });
    expect(readView(params(viewQuery(view).slice(1)), true, december)).toEqual(
      view,
    );
  });
  it("falls back instead of widening on hand-edited values", () => {
    const view = readView(
      params(
        "from=2025-01&to=2026-12&department=all&view=employees&subject=x&size=1000&page=-2",
      ),
      false,
      december,
    );
    expect(view).toMatchObject({
      preset: "6M",
      departmentId: "",
      // No employee grant: the table never asks for employees.
      delivery: "departments",
      subjectId: "",
      pageSize: 25,
      page: 1,
    });
  });
  it("keeps default links short", () => {
    expect(viewQuery(readView(params(""), true, december))).toBe("");
    expect(
      viewQuery({
        ...readView(params(""), true, december),
        preset: "12M",
      }),
    ).toBe("?period=12M");
  });
});
