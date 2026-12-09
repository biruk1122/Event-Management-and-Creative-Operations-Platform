import { browserApi } from "@/lib/api/browser";
import { isProblemDetails } from "@/lib/api/problem-details";
import { listAllUsers } from "@/lib/api/user-directory";
import type { Overview, WorkPage } from "../lib/analytics-presentation";
import {
  ANALYTICS_TIME_ZONE,
  apiPeriod,
  type DeliveryView,
  type MonthRange,
} from "../lib/analytics-period";

const MESSAGES: Record<string, string> = {
  VALIDATION_ERROR: "Check the analytics filters and try again.",
  ANALYTICS_INVALID_RANGE: "Choose 1 to 12 whole months.",
  ANALYTICS_INVALID_PAGE:
    "The page exceeds the paging limit. Narrow the ID filter.",
  ANALYTICS_UNAVAILABLE: "Analytics are temporarily unavailable. Try again.",
};
export class AnalyticsRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(
      status === 401
        ? "Your session expired. Sign in again."
        : status === 403
          ? "You do not have access to this view. Check your permissions."
          : code && MESSAGES[code]
            ? MESSAGES[code]
            : "The analytics request failed. Try again.",
    );
    this.name = "AnalyticsRequestError";
  }
}
function authoritative<T>(result: {
  data?: T;
  error?: unknown;
  response: Response;
}): T {
  if (!result.response.ok || result.data === undefined)
    throw new AnalyticsRequestError(
      result.response.status,
      isProblemDetails(result.error) ? result.error.code : null,
    );
  return result.data;
}
const options = (signal?: AbortSignal) => ({
  ...(signal ? { signal } : {}),
  cache: "no-store" as const,
});

/** KPIs and monthly activity, in the scope the server allows the caller. */
export async function fetchOverview(
  range: MonthRange,
  departmentId: string,
  signal?: AbortSignal,
): Promise<Overview> {
  return authoritative(
    await browserApi.GET("/api/v1/analytics/overview", {
      ...options(signal),
      params: {
        query: {
          ...apiPeriod(range),
          ...(departmentId ? { departmentId } : {}),
        },
      },
    }),
  );
}

export interface DeliveryQuery {
  view: DeliveryView;
  range: MonthRange;
  subjectId: string;
  page: number;
  pageSize: number;
}
/** One page of per-department or per-employee delivery, in EAT. */
export async function fetchDelivery(
  query: DeliveryQuery,
  signal?: AbortSignal,
): Promise<WorkPage> {
  const shared = {
    ...apiPeriod(query.range),
    timeZone: ANALYTICS_TIME_ZONE,
    page: query.page,
    pageSize: query.pageSize,
  };
  return query.view === "departments"
    ? authoritative(
        await browserApi.GET("/api/v1/analytics/departments", {
          ...options(signal),
          params: {
            query: {
              ...shared,
              ...(query.subjectId ? { departmentId: query.subjectId } : {}),
            },
          },
        }),
      )
    : authoritative(
        await browserApi.GET("/api/v1/analytics/employees", {
          ...options(signal),
          params: {
            query: {
              ...shared,
              ...(query.subjectId ? { employeeId: query.subjectId } : {}),
            },
          },
        }),
      );
}

const MAX_DEPARTMENT_PAGES = 20;
/** Department names by ID, for labels and the department filter. Only the
 * departments the caller may read come back; a failure yields no names, and
 * the page falls back to IDs. */
export async function fetchDepartmentNames(
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (let page = 1; page <= MAX_DEPARTMENT_PAGES; page++) {
    const { data } = await browserApi.GET("/api/v1/departments", {
      ...options(signal),
      // Integers on the wire; the generated type models them loosely.
      params: { query: { page, pageSize: 100 } as never },
    });
    if (!data) break;
    for (const department of data.items)
      names.set(department.id, department.name);
    if (names.size >= data.total || data.items.length === 0) break;
  }
  return names;
}

/** People's names by ID for the employee table; empty on any failure. */
export async function fetchPeopleNames(
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const { data } = await listAllUsers(signal);
  const names = new Map<string, string>();
  for (const user of data?.items ?? []) {
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
    names.set(user.id, name || user.email);
  }
  return names;
}
