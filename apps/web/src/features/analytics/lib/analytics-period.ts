import { utcToZonedLocal } from "@/lib/app-timezone";

/** The calendar every analytics read on this page uses (East Africa Time).
 * The overview endpoint always reads in it; the delivery tables ask for it. */
export const ANALYTICS_TIME_ZONE = "Africa/Addis_Ababa" as const;

export const PRESETS = ["1M", "3M", "6M", "12M"] as const;
export type Preset = (typeof PRESETS)[number];
const PRESET_MONTHS: Record<Preset, number> = {
  "1M": 1,
  "3M": 3,
  "6M": 6,
  "12M": 12,
};
export const DEFAULT_PRESET: Preset = "6M";
export const PAGE_SIZES = [25, 50, 100] as const;
export type DeliveryView = "departments" | "employees";

/** Whole calendar months, `YYYY-MM`: `from` inclusive, `to` inclusive. */
export interface MonthRange {
  from: string;
  to: string;
}

export interface AnalyticsView {
  preset: Preset | null;
  range: MonthRange;
  departmentId: string;
  delivery: DeliveryView;
  subjectId: string;
  pageSize: number;
  page: number;
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

const toIndex = (month: string) => {
  const [year, value] = month.split("-").map(Number);
  return year! * 12 + value! - 1;
};
const fromIndex = (index: number) =>
  `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;

/** The current month in East Africa Time. */
export function currentMonth(now: Date = new Date()): string {
  return utcToZonedLocal(now.toISOString(), ANALYTICS_TIME_ZONE).slice(0, 7);
}

/** The last `n` months, ending with (and including) the current month. */
export function presetRange(preset: Preset, now: Date = new Date()) {
  const end = toIndex(currentMonth(now));
  return {
    from: fromIndex(end - PRESET_MONTHS[preset] + 1),
    to: fromIndex(end),
  };
}

/** Every month in the range, in order. */
export function monthsIn(range: MonthRange): string[] {
  const out: string[] = [];
  for (let i = toIndex(range.from); i <= toIndex(range.to); i++)
    out.push(fromIndex(i));
  return out;
}

/** A custom range is 1 to 12 whole months, start not after end. */
export function rangeError(range: MonthRange): string | null {
  if (!MONTH.test(range.from) || !MONTH.test(range.to))
    return "Choose a start and end month.";
  const span = toIndex(range.to) - toIndex(range.from) + 1;
  if (span < 1) return "The end month must not be before the start month.";
  if (span > 12) return "Choose at most 12 months.";
  return null;
}

/** The API's `from` / `toExclusive` dates for a month range. */
export function apiPeriod(range: MonthRange) {
  return {
    from: `${range.from}-01`,
    toExclusive: `${fromIndex(toIndex(range.to) + 1)}-01`,
  };
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export const monthShort = (month: string) =>
  MONTH_NAMES[Number(month.slice(5, 7)) - 1]!;

/** "Jul 1, 2026 → Jan 1, 2027": the start and the exclusive end. */
export function rangeLabel(range: MonthRange) {
  const { from, toExclusive } = apiPeriod(range);
  const day = (date: string) =>
    `${monthShort(date.slice(0, 7))} 1, ${date.slice(0, 4)}`;
  return `${day(from)} → ${day(toExclusive)}`;
}

/** "Jul–Dec 2026", or "Nov 2026 – Feb 2027" across a year. */
export function monthsLabel(range: MonthRange) {
  const year = (month: string) => month.slice(0, 4);
  if (range.from === range.to)
    return `${monthShort(range.from)} ${year(range.from)}`;
  return year(range.from) === year(range.to)
    ? `${monthShort(range.from)}–${monthShort(range.to)} ${year(range.to)}`
    : `${monthShort(range.from)} ${year(range.from)} – ${monthShort(range.to)} ${year(range.to)}`;
}

type Params = Pick<URLSearchParams, "get">;

/** Reads the page's view from the URL; anything invalid falls back to the
 * default, so a hand-edited link never becomes a broader or broken read. */
export function readView(
  params: Params,
  canEmployees: boolean,
  now: Date = new Date(),
): AnalyticsView {
  const presetParam = params.get("period");
  const custom = {
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
  };
  let preset: Preset | null = PRESETS.includes(presetParam as Preset)
    ? (presetParam as Preset)
    : null;
  let range: MonthRange;
  if (!preset && !rangeError(custom)) range = custom;
  else {
    preset ??= DEFAULT_PRESET;
    range = presetRange(preset, now);
  }
  const department = params.get("department") ?? "";
  const subject = params.get("subject") ?? "";
  const size = Number(params.get("size"));
  const page = Number(params.get("page"));
  return {
    preset,
    range,
    departmentId: isUuid(department) ? department : "",
    delivery:
      canEmployees && params.get("view") === "employees"
        ? "employees"
        : "departments",
    subjectId: isUuid(subject) ? subject : "",
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : 25,
    page: Number.isSafeInteger(page) && page >= 1 && page <= 400 ? page : 1,
  };
}

/** The URL query for a view; defaults are left out to keep links short. */
export function viewQuery(view: AnalyticsView): string {
  const query = new URLSearchParams();
  if (view.preset) {
    if (view.preset !== DEFAULT_PRESET) query.set("period", view.preset);
  } else {
    query.set("from", view.range.from);
    query.set("to", view.range.to);
  }
  if (view.departmentId) query.set("department", view.departmentId);
  if (view.delivery === "employees") query.set("view", "employees");
  if (view.subjectId) query.set("subject", view.subjectId);
  if (view.pageSize !== 25) query.set("size", String(view.pageSize));
  if (view.page > 1) query.set("page", String(view.page));
  const text = query.toString();
  return text ? `?${text}` : "";
}
