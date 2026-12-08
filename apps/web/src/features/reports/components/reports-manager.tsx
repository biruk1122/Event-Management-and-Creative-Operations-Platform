"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  accessKey,
  type CurrentAccess,
} from "@/features/auth/api/access-queries";
import { isOverseenRecord } from "@/features/auth/lib/department-oversight";
import { listDepartments } from "@/features/departments/api/departments-gateway";
import { listUsers } from "@/features/users/api/users-gateway";
import { readableKinds } from "@/features/workspaces/lib/workspace-access";
import { listWorkspaces } from "@/features/workspaces/api/workspaces-gateway";

import {
  exportReport,
  getReport,
  getReportsSummary,
  listReportRecipients,
  listReports,
  ReportsRequestError,
} from "../api/reports-gateway";
import { reportKeys, useReportsMutations } from "../api/reports-queries";
import { reportAbilities } from "../lib/reports-access";
import {
  reportPersonName,
  type CreateReport,
  type ReportFilters,
  type ReviewOutcome,
} from "../lib/report-presentation";
import {
  type DashboardRange,
  presetRange,
  todayInAppZone,
} from "../lib/reports-dashboard";
import { ReportsWorkspace } from "./reports-workspace";

const PAGE_SIZE = 10;

/** The summary opens on the last 30 EAT days; the list opens on every
 * report the caller may read, with no filters. */
function initialState(): { range: DashboardRange; filters: ReportFilters } {
  return {
    range: presetRange("30d", todayInAppZone()),
    filters: { type: null, status: null, periodFrom: "", periodTo: "" },
  };
}

function scopeOf(access: CurrentAccess) {
  const scopes = access.grants
    .filter((grant) => grant.permissionKey === "report.read")
    .map((grant) => grant.scope);
  if (scopes.includes("ORGANIZATION")) return "ORGANIZATION" as const;
  if (scopes.includes("DEPARTMENT")) return "DEPARTMENT" as const;
  return "SELF" as const;
}

type Notice = { kind: "success" | "error"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The report request failed. Try again.";
}

function downloadReport(id: string, content: unknown) {
  const blob = new Blob([JSON.stringify(content, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `report-${id}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function ReportsManager({
  access,
  readOnly = false,
  embedded = false,
}: {
  access: CurrentAccess;
  /** Shown inside another workspace's tab rather than as the page. */
  embedded?: boolean;
  /** No create or submit controls (EVE-229 oversight); review stays. */
  readOnly?: boolean;
}) {
  const client = useQueryClient();
  const keys = reportKeys(access);
  const granted = reportAbilities(access);
  const abilities = readOnly
    ? { ...granted, canCreate: false, canSubmit: false, canAttach: false }
    : granted;
  const kinds = readableKinds(access);
  const [initial] = useState(initialState);
  const [range, setRange] = useState<DashboardRange>(initial.range);
  const [filters, setFilters] = useState<ReportFilters>(initial.filters);
  const [page, setPage] = useState(1);
  // A notification link opens the page with `?report=<id>` already selected.
  const linkedReportId = useSearchParams()?.get("report") ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(linkedReportId);
  const [notice, setNotice] = useState<Notice | null>(null);
  const requestInFlight = useRef(false);
  const [exporting, setExporting] = useState(false);
  const params = { ...filters, page, pageSize: PAGE_SIZE };

  const listQuery = useQuery({
    queryKey: keys.list(params),
    queryFn: ({ signal }) => listReports(params, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  // The summary follows the range and department. The list shows every
  // readable report unless "Only this date range" is on; type, stage,
  // search, author and workspace narrow the list only.
  const summaryParams = {
    from: range.from,
    to: range.to,
    departmentId: filters.departmentId ?? null,
  };
  const summaryQuery = useQuery({
    queryKey: [...keys.all, "summary", summaryParams],
    queryFn: ({ signal }) => getReportsSummary(summaryParams, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const detailQuery = useQuery({
    queryKey: keys.detail(selectedId ?? ""),
    queryFn: ({ signal }) => getReport(selectedId!, signal),
    enabled: selectedId !== null,
    retry: false,
    refetchOnWindowFocus: true,
  });
  // EVE-229: an overseeing manager reads the overseen department's reports
  // but reviews only the ones submitted to them, as the API enforces.
  const selectedOverseen = isOverseenRecord(
    access,
    detailQuery.data?.departmentId,
  );
  const reviewAllowed =
    abilities.canReview &&
    (!selectedOverseen || detailQuery.data?.reportToId === access.userId);

  // Enrichment is optional. The reports API, not these directory queries,
  // performs the report visibility check and supplies all report metrics.
  const usersQuery = useQuery({
    queryKey: keys.users,
    queryFn: ({ signal }) => listUsers({ page: 1, pageSize: 100 }, signal),
    enabled:
      abilities.audience === "management" &&
      access.grants.some((grant) => grant.permissionKey === "user.read"),
    retry: false,
    staleTime: 60_000,
  });
  const departmentsQuery = useQuery({
    queryKey: keys.departments,
    queryFn: ({ signal }) =>
      listDepartments({ page: 1, pageSize: 100 }, signal),
    enabled:
      abilities.audience === "management" &&
      access.grants.some((grant) => grant.permissionKey === "department.read"),
    retry: false,
    staleTime: 60_000,
  });
  const recipientsQuery = useQuery({
    queryKey: [...keys.all, "eligible-recipients"],
    queryFn: ({ signal }) => listReportRecipients(signal),
    enabled: abilities.canSubmit,
    retry: false,
    staleTime: 30_000,
  });
  const workspacesQuery = useQuery({
    queryKey: keys.workspaces,
    queryFn: async ({ signal }) => {
      const results = await Promise.allSettled(
        kinds.map((kind) =>
          listWorkspaces({ kind, page: 1, pageSize: 100 }, signal),
        ),
      );
      return {
        choices: results.flatMap((result, index) =>
          result.status === "fulfilled"
            ? result.value.items.map((workspace) => ({
                id: workspace.id,
                name: `${kinds[index]} workspace ${workspace.id.slice(0, 8)}`,
              }))
            : [],
        ),
        partial: results.some(
          (result) =>
            result.status === "rejected" ||
            result.value.total > result.value.items.length,
        ),
      };
    },
    enabled: kinds.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  const mutations = useReportsMutations(access);
  const busy =
    exporting ||
    mutations.create.isPending ||
    mutations.update.isPending ||
    mutations.submit.isPending ||
    mutations.review.isPending ||
    mutations.upload.isPending;

  useEffect(() => {
    const error = listQuery.error ?? detailQuery.error;
    if (
      error instanceof ReportsRequestError &&
      (error.status === 401 || error.status === 403)
    ) {
      void client.invalidateQueries({ queryKey: accessKey });
    }
  }, [client, listQuery.error, detailQuery.error]);

  const authorNames = useMemo(
    () =>
      Object.fromEntries(
        (usersQuery.data?.items ?? []).map((user) => [
          user.id,
          [user.firstName, user.lastName].filter(Boolean).join(" ") ||
            user.email,
        ]),
      ),
    [usersQuery.data],
  );
  // Names the caller may see: the directory (management) plus the summary's
  // own department names, which the API limits to the caller's scope.
  const departmentNames = useMemo(
    () =>
      Object.fromEntries([
        ...(summaryQuery.data?.departments ?? []).map((department) => [
          department.id,
          department.name,
        ]),
        ...(summaryQuery.data?.byDepartment ?? []).map((department) => [
          department.departmentId,
          department.name,
        ]),
        ...(departmentsQuery.data?.items ?? []).map((department) => [
          department.id,
          department.name,
        ]),
      ]),
    [departmentsQuery.data, summaryQuery.data],
  );
  const scope = scopeOf(access);
  const departmentOptions = summaryQuery.data?.departments ?? [];

  const authError =
    listQuery.error instanceof ReportsRequestError &&
    (listQuery.error.status === 401 || listQuery.error.status === 403);
  const lookupPartial =
    usersQuery.isError ||
    departmentsQuery.isError ||
    workspacesQuery.isError ||
    workspacesQuery.data?.partial;
  const displayNotice =
    notice ??
    (lookupPartial
      ? {
          kind: "error" as const,
          message:
            "Some directory or workspace choices are unavailable. Reports remain available; refresh to retry.",
        }
      : listQuery.isError && listQuery.data
        ? {
            kind: "error" as const,
            message: "Could not refresh reports. Showing the last loaded page.",
          }
        : null);

  async function saveDraft(
    values: CreateReport,
    reportId: string | undefined,
    files: readonly File[],
  ): Promise<boolean> {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    try {
      const saved = reportId
        ? await mutations.update.mutateAsync({ id: reportId, values })
        : await mutations.create.mutateAsync(values);
      let failedUploads = 0;
      for (const file of files) {
        try {
          await mutations.upload.mutateAsync({ id: saved.id, file });
        } catch {
          failedUploads += 1;
        }
      }
      setNotice(
        failedUploads > 0
          ? {
              kind: "error",
              message: `Report draft saved, but ${failedUploads} file${failedUploads === 1 ? "" : "s"} did not upload. Open the draft to retry.`,
            }
          : { kind: "success", message: "Report draft saved." },
      );
      setPage(1);
      setSelectedId(saved.id);
      return true;
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
      return false;
    } finally {
      requestInFlight.current = false;
    }
  }

  async function submit(id: string, reportToId?: string) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      await mutations.submit.mutateAsync({
        id,
        ...(reportToId ? { reportToId } : {}),
      });
      setNotice({ kind: "success", message: "Report submitted for review." });
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
    } finally {
      requestInFlight.current = false;
    }
  }

  async function startReview(id: string) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      await mutations.startReview.mutateAsync(id);
      setNotice({ kind: "success", message: "Marked as under review." });
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
    } finally {
      requestInFlight.current = false;
    }
  }

  async function review(id: string, outcome: ReviewOutcome, note: string) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      await mutations.review.mutateAsync({ id, outcome, note });
      setNotice({
        kind: "success",
        message:
          outcome === "REVIEWED" ? "Report reviewed." : "Changes requested.",
      });
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
    } finally {
      requestInFlight.current = false;
    }
  }

  async function exportSelected(id: string) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setExporting(true);
    try {
      const snapshot = await exportReport(id);
      downloadReport(id, snapshot);
      setNotice({ kind: "success", message: "Report exported." });
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
    } finally {
      requestInFlight.current = false;
      setExporting(false);
    }
  }

  return (
    <ReportsWorkspace
      state={
        authError
          ? "denied"
          : listQuery.isPending
            ? "loading"
            : listQuery.isError && !listQuery.data
              ? "error"
              : "ready"
      }
      audience={abilities.audience}
      currentUserId={access.userId}
      list={listQuery.data}
      selectedId={selectedId}
      detail={detailQuery.data}
      detailState={
        detailQuery.isPending
          ? "loading"
          : detailQuery.isError
            ? "error"
            : "ready"
      }
      filters={filters}
      authorNames={authorNames}
      departmentNames={departmentNames}
      workspaces={workspacesQuery.data?.choices ?? []}
      workspaceWarning={
        workspacesQuery.data?.partial
          ? "Only some authorized workspaces could be listed. Existing links are preserved."
          : null
      }
      canCreate={abilities.canCreate}
      canReview={reviewAllowed}
      isSuperAdmin={access.role === "SUPER_ADMIN"}
      recipients={(recipientsQuery.data ?? []).map((person) => ({
        id: person.id,
        name: reportPersonName(person),
        role: person.role,
      }))}
      recipientsLoading={recipientsQuery.isPending && abilities.canSubmit}
      canConsolidate={access.role === "ADMIN"}
      consolidatable={(listQuery.data?.items ?? [])
        .filter(
          (item) =>
            item.status === "REVIEWED" && item.authorId !== access.userId,
        )
        .map((item) => ({
          id: item.id,
          title: item.title,
          authorName: item.author
            ? reportPersonName(item.author)
            : (authorNames[item.authorId] ?? "A manager"),
        }))}
      canAttach={abilities.canAttach && !selectedOverseen}
      busy={busy}
      notice={displayNotice}
      errorMessage={
        listQuery.error instanceof Error ? listQuery.error.message : undefined
      }
      onRetry={() => {
        void listQuery.refetch();
        void summaryQuery.refetch();
        if (selectedId) void detailQuery.refetch();
        if (kinds.length > 0) void workspacesQuery.refetch();
      }}
      summary={summaryQuery.data}
      summaryState={
        summaryQuery.isError
          ? "error"
          : summaryQuery.isPending
            ? "loading"
            : "ready"
      }
      summaryError={
        summaryQuery.error instanceof Error
          ? summaryQuery.error.message
          : undefined
      }
      range={range}
      departmentOptions={departmentOptions}
      scopeLabel={
        scope === "ORGANIZATION"
          ? "All departments"
          : scope === "DEPARTMENT"
            ? access.department
              ? `${access.department.name} department`
              : "Your department"
            : "Your reports"
      }
      allDepartmentsLabel={
        scope === "ORGANIZATION"
          ? "All departments"
          : departmentOptions.length > 1
            ? "All my departments"
            : "All my reports"
      }
      canReviewAny={abilities.canReview}
      embedded={embedded}
      onRetrySummary={() => void summaryQuery.refetch()}
      onRangeChange={(next) => {
        setRange(next);
        // The list follows the range only while "Only this date range" is on.
        if (filters.from)
          setFilters({ ...filters, from: next.from, to: next.to });
        setPage(1);
        setSelectedId(null);
        setNotice(null);
      }}
      onClearFilters={() => {
        const fresh = initialState();
        setRange(fresh.range);
        setFilters(fresh.filters);
        setPage(1);
        setSelectedId(null);
        setNotice(null);
      }}
      onFiltersChange={(next) => {
        setFilters(next);
        setPage(1);
        setSelectedId(null);
        setNotice(null);
      }}
      onPageChange={(next) => {
        setPage(next);
        setSelectedId(null);
      }}
      onSelect={setSelectedId}
      onSaveDraft={abilities.canCreate ? saveDraft : undefined}
      onSubmit={
        abilities.canSubmit
          ? (id, reportToId) => {
              void submit(id, reportToId);
            }
          : undefined
      }
      onStartReview={
        reviewAllowed
          ? (id) => {
              void startReview(id);
            }
          : undefined
      }
      onReview={
        reviewAllowed
          ? (id, outcome, note) => {
              void review(id, outcome, note);
            }
          : undefined
      }
      onExport={(id) => {
        void exportSelected(id);
      }}
    />
  );
}
