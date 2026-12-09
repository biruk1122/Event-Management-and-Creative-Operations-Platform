/**
 * Date and time labels for the task details page, always in East Africa Time
 * (the platform's business time zone), in the approved design's wording:
 * "Fri, 11 Dec 2026", "9:50", "9 Dec 2026 · 9:50".
 */
const EAT_TIME_ZONE = "Africa/Addis_Ababa";

const longDate = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: EAT_TIME_ZONE,
});
const plainDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: EAT_TIME_ZONE,
});
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: EAT_TIME_ZONE,
});

/** "Fri, 11 Dec 2026" */
export function weekdayDate(iso: string): string {
  const parts = longDate.formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")} ${part("year")}`;
}

/** "9 Dec 2026" */
export function shortDate(iso: string): string {
  return plainDate.format(new Date(iso));
}

/** "9:50" (24-hour). */
export function clockTime(iso: string): string {
  return clock.format(new Date(iso)).replace(/^0(?=\d:)/, "");
}

/** "9 Dec 2026 · 9:50" */
export function dateAndTime(iso: string): string {
  return `${shortDate(iso)} · ${clockTime(iso)}`;
}

/** True when both instants fall on the same EAT calendar day. */
export function sameEatDay(a: string, b: string): boolean {
  return shortDate(a) === shortDate(b);
}
