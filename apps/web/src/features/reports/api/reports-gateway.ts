import type { components, operations } from "@event-platform/api-client";

import { browserApi } from "@/lib/api/browser";
import { readCsrfToken } from "@/lib/api/csrf";
import { fieldErrorsOf, isProblemDetails } from "@/lib/api/problem-details";

import type {
  CreateReport,
  Report,
  ReportDetail,
  ReportFilters,
  ReportList,
  ReviewOutcome,
} from "../lib/report-presentation";
import type { ReportsSummary } from "../lib/reports-dashboard";

type ListQuery = NonNullable<
  operations["Reports_list_v1"]["parameters"]["query"]
>;
type ReviewReport = components["schemas"]["ReviewReportDto"];

const MESSAGES: Readonly<Record<string, string>> = {
  REPORT_INVALID_PERIOD: "The dates do not match the selected report type.",
  REPORT_INVALID_SECTIONS:
    "Complete the required sections for this report type.",
  REPORT_INVALID_RANGE: "Choose a valid period range of at most 366 days.",
  REPORT_DUPLICATE: "You already have a report of this type for this period.",
  REPORT_INVALID_TRANSITION:
    "This report has changed state. Refresh and try again.",
  REPORT_CONCURRENT_CHANGE:
    "This report changed while you were editing. Refresh and try again.",
  REPORT_WORKSPACE_NOT_FOUND: "A linked workspace is no longer available.",
  REPORT_RECIPIENT_NOT_DESIGNATED:
    "No one is designated to receive this report yet. Ask Super Admin to designate your department's reporting Admin.",
  REPORT_RECIPIENT_REQUIRED: "Choose who to submit this report to.",
  REPORT_RECIPIENT_INVALID: "That person cannot receive this report.",
  REPORT_SOURCE_INVALID:
    "Consolidated reports can only include reviewed reports from Department Managers.",
  REPORT_NOT_FOUND: "This report is no longer available. Refresh the list.",
  VALIDATION_ERROR: "Check the report fields and try again.",
};

export class ReportsRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    readonly fieldErrors: Readonly<Record<string, string>>,
  ) {
    super(
      status === 401
        ? "Your session expired. Sign in again."
        : status === 403
          ? "You do not have permission to view or change this report."
          : code && MESSAGES[code]
            ? MESSAGES[code]
            : status === 404
              ? "This report is no longer available. Refresh the list."
              : "We could not complete the report request. Try again.",
    );
    this.name = "ReportsRequestError";
  }
}

function requestError(error: unknown, status: number): ReportsRequestError {
  const problem = isProblemDetails(error) ? error : null;
  return new ReportsRequestError(
    status,
    problem?.code ?? null,
    fieldErrorsOf(problem),
  );
}

function csrfHeaders() {
  const token = readCsrfToken();
  return token ? { "x-csrf-token": token } : {};
}

export interface ListReportsParams extends ReportFilters {
  page: number;
  pageSize: number;
}

export async function listReports(
  params: ListReportsParams,
  signal?: AbortSignal,
): Promise<ReportList> {
  const query: Record<string, string | number> = {
    page: Math.min(100_000, Math.max(1, Math.trunc(params.page))),
    pageSize: Math.min(100, Math.max(1, Math.trunc(params.pageSize))),
  };
  if (params.type) query.type = params.type;
  if (params.status) query.status = params.status;
  if (params.authorId) query.authorId = params.authorId;
  if (params.departmentId) query.departmentId = params.departmentId;
  if (params.workspaceId) query.workspaceId = params.workspaceId;
  if (params.toMe) query.toMe = "true";
  if (params.statuses?.length) query.statuses = params.statuses.join(",");
  if (params.q?.trim()) query.q = params.q.trim();
  if (params.from && params.to) {
    query.from = params.from;
    query.to = params.to;
  }
  if (params.periodFrom && params.periodTo) {
    query.periodFrom = params.periodFrom;
    query.periodTo = params.periodTo;
  }

  const { data, error, response } = await browserApi.GET("/api/v1/reports", {
    params: { query: query as unknown as ListQuery },
    ...(signal ? { signal } : {}),
    cache: "no-store",
  });
  if (!data) throw requestError(error, response.status);
  return data;
}

export async function getReport(
  id: string,
  signal?: AbortSignal,
): Promise<ReportDetail> {
  const { data, error, response } = await browserApi.GET(
    "/api/v1/reports/{id}",
    {
      params: { path: { id } },
      ...(signal ? { signal } : {}),
      cache: "no-store",
    },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

export async function createReport(values: CreateReport) {
  const { data, error, response } = await browserApi.POST("/api/v1/reports", {
    body: values,
    headers: csrfHeaders(),
  });
  if (!data) throw requestError(error, response.status);
  return data;
}

export async function updateReport(id: string, values: CreateReport) {
  const { data, error, response } = await browserApi.PATCH(
    "/api/v1/reports/{id}",
    { params: { path: { id } }, body: values, headers: csrfHeaders() },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

export async function submitReport(id: string, reportToId?: string) {
  const { data, error, response } = await browserApi.POST(
    "/api/v1/reports/{id}/submit",
    {
      params: { path: { id } },
      body: reportToId ? { reportToId } : {},
      headers: csrfHeaders(),
    },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

/** Who the caller may submit a report to: their manager (members), the
 * department's designated reporting Admin (managers), or a Super Admin
 * (Admin). The server never offers or accepts anyone else. */
export async function listReportRecipients(signal?: AbortSignal) {
  const { data, error, response } = await browserApi.GET(
    "/api/v1/reports/eligible-recipients",
    { ...(signal ? { signal } : {}), cache: "no-store" },
  );
  if (!data) throw requestError(error, response.status);
  return data.items;
}

/** Marks a submitted report as actively being looked at (SUBMITTED →
 * UNDER_REVIEW) - optional; `reviewReport` may still be called directly from
 * SUBMITTED without ever passing through this state (EOM-01). */
export async function startReview(id: string) {
  const { data, error, response } = await browserApi.POST(
    "/api/v1/reports/{id}/start-review",
    { params: { path: { id } }, headers: csrfHeaders() },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

export async function reviewReport(
  id: string,
  outcome: ReviewOutcome,
  note: string,
) {
  const body: ReviewReport = {
    outcome,
    ...(note.trim() ? { note: note.trim() } : {}),
  };
  const { data, error, response } = await browserApi.POST(
    "/api/v1/reports/{id}/reviews",
    { params: { path: { id } }, body, headers: csrfHeaders() },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

export async function uploadReportFile(id: string, file: File) {
  const {
    data: intent,
    error,
    response,
  } = await browserApi.POST("/api/v1/reports/{reportId}/files/upload-intents", {
    params: { path: { reportId: id } },
    body: {
      filename: file.name,
      mediaType: file.type,
      sizeBytes: file.size,
    } as never,
    headers: csrfHeaders(),
  });
  if (!intent) throw requestError(error, response.status);
  const form = new FormData();
  Object.entries(intent.upload.fields).forEach(([key, value]) =>
    form.append(key, value),
  );
  form.append("file", file);
  const uploaded = await fetch(intent.upload.url, {
    method: "POST",
    body: form,
  });
  if (!uploaded.ok) throw new ReportsRequestError(uploaded.status, null, {});
  const finalized = await browserApi.POST(
    "/api/v1/reports/{reportId}/files/{fileId}/finalize",
    {
      params: { path: { reportId: id, fileId: intent.id } },
      headers: csrfHeaders(),
    },
  );
  if (!finalized.data)
    throw requestError(finalized.error, finalized.response.status);
  return finalized.data;
}

export async function listReportFiles(id: string, signal?: AbortSignal) {
  const { data, error, response } = await browserApi.GET(
    "/api/v1/reports/{reportId}/files",
    {
      params: { path: { reportId: id }, query: { page: 1, pageSize: 50 } },
      ...(signal ? { signal } : {}),
      cache: "no-store",
    },
  );
  if (!data) throw requestError(error, response.status);
  return data.items;
}

export async function exportReport(id: string): Promise<ReportDetail> {
  const { data, error, response } = await browserApi.GET(
    "/api/v1/reports/{id}/export",
    { params: { path: { id } }, cache: "no-store" },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

export interface ReportsSummaryParams {
  from: string;
  to: string;
  departmentId?: string | null;
}

/** The Reports dashboard summary over the reports the caller may read. */
export async function getReportsSummary(
  params: ReportsSummaryParams,
  signal?: AbortSignal,
): Promise<ReportsSummary> {
  const { data, error, response } = await browserApi.GET(
    "/api/v1/reports/summary",
    {
      params: {
        query: {
          from: params.from,
          to: params.to,
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
        },
      },
      ...(signal ? { signal } : {}),
      cache: "no-store",
    },
  );
  if (!data) throw requestError(error, response.status);
  return data;
}

/** Most reports one raw-data export reads (50 pages of 100). */
export const EXPORT_REPORT_LIMIT = 5_000;

/** Every visible report matching the filters, for the raw-data export. */
export async function listReportsForExport(
  filters: ReportFilters,
): Promise<{ items: Report[]; truncated: boolean }> {
  const items: Report[] = [];
  for (let page = 1; ; page += 1) {
    const result = await listReports({ ...filters, page, pageSize: 100 });
    items.push(...result.items);
    if (items.length >= result.total || result.items.length === 0)
      return { items, truncated: false };
    if (items.length >= EXPORT_REPORT_LIMIT) return { items, truncated: true };
  }
}
