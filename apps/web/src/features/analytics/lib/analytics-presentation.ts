import type { components } from "@event-platform/api-client";

type Schemas = components["schemas"];
export type Overview = Schemas["AnalyticsOverviewResponse"];
export type OverviewMonth = Schemas["AnalyticsOverviewMonth"];
export type WorkPage = Schemas["WorkAnalyticsPageResponse"];
export type WorkCounts = Schemas["AnalyticsWorkCounts"];
/** Kept for the shared chart kit, which the promotion workspace also uses. */
export interface Responses {
  monthly: Schemas["MonthlyAnalyticsResponse"];
}

/**
 * What the Analytics page may show, read from the caller's grants. The server
 * enforces every read again; this only decides which sections to request.
 *
 * - `overview`: KPIs and monthly activity. The server picks the scope: the
 *   organization (management grant), the caller's department (department
 *   grant) or the caller's own assigned tasks (task read only).
 * - `organization`: the overview covers every department, so it can be
 *   narrowed to one department.
 * - `departments` / `employees`: the delivery tables.
 */
export function analyticsAbilities(access: Schemas["CurrentAccessResponse"]) {
  const has = (key: string, scopes?: readonly string[]) =>
    access.grants.some(
      (grant) =>
        grant.permissionKey === key &&
        (!scopes || scopes.includes(grant.scope)),
    );
  const wide = ["ORGANIZATION", "MANAGEMENT"] as const;
  const organization = has("analytics.management.read", wide);
  const departments = has("analytics.department_performance.read", [
    ...wide,
    "DEPARTMENT",
  ]);
  return {
    overview: organization || departments || has("task.read"),
    organization,
    departments,
    employees: has("analytics.employee_performance.read", wide),
  };
}
export type AnalyticsAbilities = ReturnType<typeof analyticsAbilities>;

export const rateLabel = (value: number | null) =>
  value === null ? "No eligible work" : `${value}%`;

/** A one-decimal completion rate from exact counts ("79.3%"), or an em dash
 * when there is no eligible work. */
export function preciseRate(counts: Pick<WorkCounts, "completed" | "total">) {
  if (!counts.total) return "—";
  return `${((counts.completed / counts.total) * 100).toFixed(1)}%`;
}

/** The ID chip text and short form used in the delivery table. */
export function idParts(id: string) {
  return {
    mono: id.slice(-2).toUpperCase(),
    short: `${id.slice(0, 13)}…${id.slice(-6)}`,
  };
}

/**
 * The monthly chart's y axis: four gridlines (0 and three steps). The step is
 * the smallest "nice" value (1, 2, 2.5, 3, 4 or 5 × 10ⁿ) whose third multiple
 * covers the largest bar, so the tallest bar never leaves the plot.
 */
export function chartScale(max: number) {
  let step = 1;
  if (max > 3) {
    const raw = max / 3;
    const power = 10 ** Math.floor(Math.log10(raw));
    step =
      [1, 2, 2.5, 3, 4, 5, 10].map((n) => n * power).find((n) => n >= raw) ??
      10 * power;
    // Whole-number ticks only: counts are integers.
    step = Math.ceil(step);
  }
  return { top: step * 3, ticks: [step * 3, step * 2, step, 0] };
}
