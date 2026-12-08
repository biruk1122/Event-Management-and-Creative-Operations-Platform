"use client";

import { useEffect, useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

import {
  NARRATIVE_FIELDS,
  STATUS_LABELS,
  TYPE_LABELS,
  periodLabel,
  statusVariant,
  type CreateReport,
  type Report,
  type ReportDetail,
  type ReportFilters,
  type ReportList,
  type ReviewOutcome,
  reportPersonName,
} from "../lib/report-presentation";
import {
  type DashboardRange,
  presetRange,
  type ReportsSummary,
  STAGE_STATUSES,
  stageOf,
  todayInAppZone,
} from "../lib/reports-dashboard";
import {
  ReportDraftForm,
  type ReportDraftFormHandle,
  type WorkspaceChoice,
} from "./report-draft-form";
import draftStyles from "./report-draft-form.module.css";
import {
  Categories,
  cx,
  Departments,
  ExportMenu,
  Kpis,
  Pipeline,
  RangeControls,
  VolumeChart,
} from "./reports-overview";
import { ReportsTable } from "./reports-table";
import pageStyles from "./reports-page.module.css";
import { ReportActionButton } from "./report-action-button";
import styles from "./reports.module.css";

export type ReportRecipientRole =
  "DEPARTMENT_MANAGER" | "ADMIN" | "SUPER_ADMIN";

const RECIPIENT_GROUPS: readonly {
  role: ReportRecipientRole;
  label: string;
  single: string;
}[] = [
  {
    role: "DEPARTMENT_MANAGER",
    label: "Department Manager",
    single: "Department Manager",
  },
  { role: "ADMIN", label: "Admin", single: "Admin" },
  { role: "SUPER_ADMIN", label: "Super Admin", single: "Super Admin" },
];

export interface ReportsWorkspaceProps {
  state: "unavailable" | "loading" | "error" | "denied" | "ready";
  audience: "employee" | "management";
  currentUserId: string;
  list?: ReportList | undefined;
  selectedId?: string | null;
  detail?: ReportDetail | null | undefined;
  detailState?: "loading" | "error" | "ready";
  filters?: ReportFilters;
  workspaces?: readonly WorkspaceChoice[];
  authorNames?: Readonly<Record<string, string>>;
  departmentNames?: Readonly<Record<string, string>>;
  canCreate?: boolean;
  canReview?: boolean;
  isSuperAdmin?: boolean;
  /** People the author may submit to (server-computed eligible set). */
  recipients?: readonly {
    id: string;
    name: string;
    role?: ReportRecipientRole;
  }[];
  recipientsLoading?: boolean;
  /** Admin only: fold reviewed manager reports into one report. */
  canConsolidate?: boolean;
  consolidatable?: readonly {
    id: string;
    title: string;
    authorName: string;
  }[];
  canAttach?: boolean;
  busy?: boolean;
  notice?: { kind: "success" | "error"; message: string } | null;
  errorMessage?: string | undefined;
  /** The Reports page summary for the active range and department. */
  summary?: ReportsSummary | undefined;
  summaryState?: "loading" | "error" | "ready";
  summaryError?: string | undefined;
  /** The page's date range; every section and the list follow it. */
  range?: DashboardRange;
  /** Departments the caller may filter by (from the summary). */
  departmentOptions?: readonly { id: string; name: string }[];
  scopeLabel?: string;
  allDepartmentsLabel?: string;
  /** May act on reports awaiting review ("Review N now"). */
  canReviewAny?: boolean;
  /**
   * "Awaiting review" counts only reports sent to the viewer (Admin, Manager,
   * Super Admin), so the pipeline's Awaiting stage also narrows to them.
   */
  awaitingIsMine?: boolean;
  /** Rendered inside another workspace's tab: no page heading level 1. */
  embedded?: boolean;
  onRetry?: () => void;
  onRetrySummary?: () => void;
  onRangeChange?: (range: DashboardRange) => void;
  onClearFilters?: () => void;
  onFiltersChange?: (filters: ReportFilters) => void;
  onPageChange?: (page: number) => void;
  onSelect?: (id: string | null) => void;
  onSaveDraft?:
    | ((
        values: CreateReport,
        reportId: string | undefined,
        files: readonly File[],
      ) => boolean | Promise<boolean>)
    | undefined;
  onSubmit?: ((id: string, reportToId?: string) => void) | undefined;
  onStartReview?: ((id: string) => void) | undefined;
  onReview?:
    ((id: string, outcome: ReviewOutcome, note: string) => void) | undefined;
  onExport?: (id: string) => void;
}

const EMPTY_FILTERS: ReportFilters = {
  type: null,
  status: null,
  periodFrom: "",
  periodTo: "",
};

function metric(label: string, value: number | null) {
  if (value === null) return null;
  return (
    <div
      key={label}
      className="bg-muted w-full shrink grow-0 basis-40 rounded-xl border p-4 @min-[36rem]:basis-48"
    >
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-primary mt-2 text-2xl font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}

function ReportDetailPanel({
  report,
  currentUserId,
  canReview,
  isSuperAdmin,
  recipients,
  recipientsLoading,
  busy,
  onEdit,
  onSubmit,
  onStartReview,
  onReview,
  onExport,
  onClose,
  authorName,
  departmentName,
  focusVersion,
}: {
  report: ReportDetail;
  currentUserId: string;
  canReview: boolean;
  isSuperAdmin: boolean;
  recipients: readonly {
    id: string;
    name: string;
    role?: ReportRecipientRole;
  }[];
  recipientsLoading: boolean;
  busy: boolean;
  onEdit?: (() => void) | undefined;
  onSubmit?: ((reportToId?: string) => void) | undefined;
  onStartReview?: (() => void) | undefined;
  onReview?: ((outcome: ReviewOutcome, note: string) => void) | undefined;
  onExport?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  authorName: string;
  departmentName: string;
  focusVersion: number;
}) {
  const [reviewNote, setReviewNote] = useState("");
  // null until the author picks; see `returnedBy` for the default.
  const [submitTo, setSubmitTo] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isAuthor = report.authorId === currentUserId;
  // A report is reviewed by the person it was submitted to (or Super Admin).
  // Reports from before recipients existed keep the Super-Admin-only rule.
  const mayReview =
    canReview &&
    !isAuthor &&
    (report.reportToId
      ? report.reportToId === currentUserId || isSuperAdmin
      : isSuperAdmin);
  // A returned report goes back to the reviewer who asked for changes,
  // while they can still receive it; the author may pick someone else.
  const returnedBy = report.reviews
    .filter((review) => review.outcome === "CHANGES_REQUESTED")
    .toSorted((a, b) =>
      b.reviewedAt.localeCompare(a.reviewedAt),
    )[0]?.reviewerId;
  const pickedRecipient =
    submitTo ??
    (returnedBy && recipients.some((person) => person.id === returnedBy)
      ? returnedBy
      : "");
  const chosenRecipient =
    // Only a lone Super Admin (an Admin's only possible recipient) is chosen
    // for the author; everyone else must pick explicitly.
    recipients.length === 1 && recipients[0]?.role === "SUPER_ADMIN"
      ? (recipients[0]?.id ?? "")
      : pickedRecipient;
  const needsRecipient = !isSuperAdmin;
  const recipientReady = !needsRecipient || chosenRecipient !== "";
  const editable =
    isAuthor &&
    (report.status === "DRAFT" || report.status === "CHANGES_REQUESTED");
  const submissionComplete = NARRATIVE_FIELDS[report.type].every(({ key }) => {
    const value = report[key];
    return typeof value === "string" && value.trim().length > 0;
  });

  useEffect(
    () => headingRef.current?.focus(),
    [report.id, report.status, focusVersion],
  );

  return (
    <section
      aria-labelledby="report-detail-title"
      className={`${styles.panel} space-y-6 p-4 sm:p-6`}
      aria-busy={busy}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-xs tracking-wide uppercase">
            {TYPE_LABELS[report.type]} · {periodLabel(report)}
          </p>
          <h2
            ref={headingRef}
            id="report-detail-title"
            tabIndex={-1}
            className="mt-2 text-2xl font-semibold tracking-tight break-words"
          >
            {report.title}
          </h2>
          <Badge variant={statusVariant(report.status)} className="mt-2">
            {STATUS_LABELS[report.status]}
          </Badge>
          <p className="text-muted-foreground mt-3 text-sm">
            {authorName} · {departmentName}
          </p>
          {report.reportTo ? (
            <p className="text-muted-foreground mt-1 text-sm">
              Submitted to {reportPersonName(report.reportTo)}
              {report.reportTo.id === currentUserId ? " (you)" : ""}
            </p>
          ) : null}
          <p className="text-muted-foreground mt-1 text-sm">
            {report.status === "DRAFT"
              ? "Save your progress, then submit when every section is complete."
              : report.status === "SUBMITTED"
                ? "Submitted for management review."
                : report.status === "UNDER_REVIEW"
                  ? "A reviewer is actively looking at this report."
                  : report.status === "CHANGES_REQUESTED"
                    ? "Read the review notes and update your draft."
                    : "Review complete. Your report and review history are available below."}
          </p>
          {report.description ? (
            <p className="mt-3 text-sm">{report.description}</p>
          ) : null}
        </div>
        {onClose ? (
          <ReportActionButton
            variant="outline"
            size="sm"
            busy={busy}
            onClick={onClose}
          >
            Close detail
          </ReportActionButton>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {editable && onEdit ? (
          <ReportActionButton variant="outline" busy={busy} onClick={onEdit}>
            Edit draft
          </ReportActionButton>
        ) : null}
        {isAuthor && report.status === "DRAFT" && onSubmit ? (
          <ReportActionButton
            busy={busy}
            disabled={!submissionComplete || !recipientReady}
            onClick={() => onSubmit(chosenRecipient || undefined)}
          >
            Submit for review
          </ReportActionButton>
        ) : null}
        {mayReview && report.status === "SUBMITTED" && onStartReview ? (
          <ReportActionButton
            variant="outline"
            busy={busy}
            onClick={onStartReview}
          >
            Start review
          </ReportActionButton>
        ) : null}
        {onExport ? (
          <ReportActionButton variant="outline" busy={busy} onClick={onExport}>
            Export JSON
          </ReportActionButton>
        ) : null}
      </div>
      {isAuthor && report.status === "DRAFT" && onSubmit && needsRecipient ? (
        <div className="space-y-1">
          {recipientsLoading ? (
            <p className="text-muted-foreground text-sm">
              Checking who receives this report…
            </p>
          ) : recipients.length === 0 ? (
            <p role="status" className="text-muted-foreground text-sm">
              No one is available to receive this report yet. Ask Super Admin to
              make sure an active Admin exists.
            </p>
          ) : recipients.length === 1 &&
            recipients[0]?.role === "SUPER_ADMIN" ? (
            <p className="text-muted-foreground text-sm">
              Will be submitted to {recipients[0]?.name}.
            </p>
          ) : (
            <>
              <Label htmlFor="report-submit-to">Submit to</Label>
              <select
                id="report-submit-to"
                value={pickedRecipient}
                onChange={(event) => setSubmitTo(event.target.value)}
                disabled={busy}
                className="border-input bg-background focus-visible:ring-ring h-9 w-full max-w-sm rounded-md border px-3 text-sm focus-visible:ring-2"
              >
                <option value="">Choose a recipient…</option>
                {RECIPIENT_GROUPS.map((group) => {
                  const people = recipients.filter(
                    (person) => person.role === group.role,
                  );
                  return people.length === 0 ? null : (
                    <optgroup key={group.role} label={group.label}>
                      {people.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name} ({group.single})
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
                {recipients
                  .filter((person) => !person.role)
                  .map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
              </select>
            </>
          )}
        </div>
      ) : null}
      {report.sources.length > 0 ? (
        <section aria-labelledby="report-sources-title" className="space-y-1">
          <h3 id="report-sources-title" className="font-medium">
            Consolidated from
          </h3>
          <ul className="text-muted-foreground list-disc pl-5 text-sm">
            {report.sources.map((source) => (
              <li key={source.id}>
                {source.title}
                {source.author ? ` · ${reportPersonName(source.author)}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {isAuthor && report.status === "DRAFT" && !submissionComplete ? (
        <p className="text-muted-foreground text-sm">
          Complete every report section before submitting. You can still save an
          incomplete draft.
        </p>
      ) : null}

      <section aria-labelledby="report-facts-title" className="space-y-2">
        <h3 id="report-facts-title" className="font-medium">
          Work facts
        </h3>
        <p className="text-muted-foreground text-xs">
          Completed tasks are for this EAT period. Open tasks and projects are
          current as of {report.facts.asOf}.
        </p>
        <dl className="flex flex-wrap justify-center gap-2">
          {metric(
            "Tasks completed in period",
            report.facts.completedTasksInPeriod,
          )}
          {metric("Tasks in progress now", report.facts.inProgressTasksNow)}
          {metric("Tasks pending now", report.facts.pendingTasksNow)}
          {metric("Tasks overdue now", report.facts.overdueTasksNow)}
          {metric("Projects total now", report.facts.totalProjectsNow)}
          {metric("Projects completed now", report.facts.completedProjectsNow)}
          {metric("Projects active now", report.facts.activeProjectsNow)}
          {metric("Event tasks total now", report.facts.eventTotalTasksNow)}
          {metric(
            "Event tasks completed now",
            report.facts.eventCompletedTasksNow,
          )}
          {metric(
            "Event tasks incomplete now",
            report.facts.eventIncompleteTasksNow,
          )}
        </dl>
        {report.facts.eventPlannedAmount !== null ||
        report.facts.eventActualApproved !== null ||
        report.facts.eventActualPending !== null ? (
          <div className="bg-muted rounded-xl border p-4 text-sm">
            <p className="text-muted-foreground text-xs">Event budget</p>
            <p className="mt-1">
              Planned:{" "}
              {report.facts.eventPlannedAmount !== null
                ? `${report.facts.eventPlannedAmount} ${report.facts.eventBudgetCurrency ?? ""}`.trim()
                : "—"}
            </p>
            <p>
              Approved: {report.facts.eventActualApproved ?? "—"} · Pending:{" "}
              {report.facts.eventActualPending ?? "—"}
            </p>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="report-narrative-title" className="space-y-3">
        <h3 id="report-narrative-title" className="font-medium">
          Report sections
        </h3>
        <dl className="flex flex-wrap justify-center gap-3">
          {NARRATIVE_FIELDS[report.type].map(({ key, label }) => (
            <div
              key={key}
              className={`${styles.narrative} w-full min-w-0 shrink grow-0 basis-80 rounded-xl p-4 @min-[48rem]:basis-96`}
            >
              <dt className="text-muted-foreground text-sm">{label}</dt>
              <dd className="mt-1 text-sm whitespace-pre-wrap">
                {report[key] || (
                  <span className="text-muted-foreground">Not provided</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="report-workspaces-title">
        <h3 id="report-workspaces-title" className="font-medium">
          Related workspaces
        </h3>
        {report.workspaceIds.length ? (
          <ul className="mt-2 list-inside list-disc text-sm">
            {report.workspaceIds.map((id) => (
              <li key={id} className="break-all">
                {id}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1 text-sm">
            No workspaces linked.
          </p>
        )}
      </section>

      <section aria-labelledby="report-reviews-title">
        <h3 id="report-reviews-title" className="font-medium">
          Review history
        </h3>
        {report.reviews.length ? (
          <ol className="mt-2 space-y-2">
            {report.reviews.map((review) => (
              <li key={review.id} className="rounded-lg border p-3 text-sm">
                <span className="font-medium">
                  {review.outcome === "REVIEWED"
                    ? "Reviewed"
                    : "Changes requested"}
                </span>
                <span className="text-muted-foreground">
                  {" "}
                  · {review.reviewedAt}
                </span>
                {review.note ? (
                  <p className="mt-1 whitespace-pre-wrap">{review.note}</p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-muted-foreground mt-1 text-sm">No reviews yet.</p>
        )}
      </section>

      {mayReview &&
      (report.status === "SUBMITTED" || report.status === "UNDER_REVIEW") &&
      onReview ? (
        <section
          aria-labelledby="review-action-title"
          className="bg-secondary/40 space-y-3 rounded-xl border p-4 sm:p-5"
        >
          <h3 id="review-action-title" className="font-medium">
            Review this report
          </h3>
          <Label htmlFor="report-review-note">Review note (optional)</Label>
          <textarea
            id="report-review-note"
            value={reviewNote}
            onChange={(event) => setReviewNote(event.target.value)}
            maxLength={5000}
            readOnly={busy}
            className="border-input bg-background focus-visible:ring-ring w-full rounded-md border p-3 text-sm focus-visible:ring-2"
          />
          <div className="flex flex-wrap gap-2">
            <ReportActionButton
              busy={busy}
              onClick={() => onReview("REVIEWED", reviewNote)}
            >
              Mark reviewed
            </ReportActionButton>
            <ReportActionButton
              variant="outline"
              busy={busy}
              onClick={() => onReview("CHANGES_REQUESTED", reviewNote)}
            >
              Request changes
            </ReportActionButton>
          </div>
        </section>
      ) : null}
    </section>
  );
}

export function ReportsWorkspace({
  state,
  audience,
  currentUserId,
  list,
  selectedId,
  detail,
  detailState = "ready",
  filters = EMPTY_FILTERS,
  workspaces = [],
  authorNames = {},
  departmentNames = {},
  canCreate = false,
  canReview = false,
  canReviewAny = false,
  awaitingIsMine = false,
  isSuperAdmin = false,
  recipients = [],
  recipientsLoading = false,
  canConsolidate = false,
  consolidatable = [],
  canAttach = false,
  busy = false,
  notice,
  errorMessage,
  summary,
  summaryState = "ready",
  summaryError,
  range,
  departmentOptions = [],
  scopeLabel = "Your reports",
  allDepartmentsLabel = "All departments",
  embedded = false,
  onRetry,
  onRetrySummary,
  onRangeChange,
  onFiltersChange,
  onClearFilters,
  onPageChange,
  onSelect,
  onSaveDraft,
  onSubmit,
  onStartReview,
  onReview,
  onExport,
}: ReportsWorkspaceProps) {
  const [editing, setEditing] = useState<ReportDetail | "new" | null>(null);
  // A save failure shows inside the modal; a notice from before it opened
  // does not.
  const [noticeAtOpen, setNoticeAtOpen] = useState(notice);
  const draftRef = useRef<ReportDraftFormHandle>(null);
  function openEditor(next: ReportDetail | "new") {
    setNoticeAtOpen(notice);
    setEditing(next);
  }
  const [focusVersion, setFocusVersion] = useState(0);
  const [today] = useState(() => todayInAppZone());
  const newReportRef = useRef<HTMLButtonElement>(null);
  const restoreNewFocus = useRef(false);
  // The New report button is disabled while the editor is open, so focus
  // returns to it only after the editor has closed.
  useEffect(() => {
    if (editing !== null || !restoreNewFocus.current) return;
    restoreNewFocus.current = false;
    newReportRef.current?.focus();
  }, [editing]);
  function closeEditor() {
    setEditing(null);
    setFocusVersion((version) => version + 1);
    if (!selectedId) restoreNewFocus.current = true;
  }
  const activeRange: DashboardRange = range ?? presetRange("30d", today);
  const change = (next: Partial<ReportFilters>) =>
    onFiltersChange?.({ ...filters, ...next });

  if (state === "denied")
    return <p role="alert">You do not have access to reports.</p>;
  if (state === "unavailable")
    return (
      <div role="status" className="rounded-xl border border-dashed p-6">
        <h2 className="font-medium">Report data is not connected yet</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          The reporting interface is being prepared. No report data or actions
          are available in this view yet.
        </p>
      </div>
    );

  const Title = embedded ? "h2" : "h1";
  const exportLabels = {
    author: (report: Report) =>
      report.author
        ? reportPersonName(report.author)
        : (authorNames[report.authorId] ?? ""),
    department: (report: Report) =>
      report.departmentId
        ? (departmentNames[report.departmentId] ?? "")
        : "No department",
  };

  return (
    <div className={cx(pageStyles.page, embedded && pageStyles.embedded)}>
      {notice ? (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border p-4 text-sm ${notice.kind === "error" ? "border-destructive/40 bg-destructive/5" : "bg-success-background text-success"}`}
        >
          {notice.message}
        </p>
      ) : null}

      <div className={pageStyles.top}>
        <div className={pageStyles.intro}>
          <div className={pageStyles.titleRow}>
            <Title className={pageStyles.title}>Reports</Title>
            <span className={pageStyles.chip}>{scopeLabel}</span>
          </div>
          <p className={pageStyles.lead}>
            How reporting is moving across teams: volume, timeliness and review
            progress.
          </p>
        </div>
        <div className={cx(pageStyles.filters, pageStyles.noPrint)}>
          <RangeControls
            range={activeRange}
            onPreset={(preset) => onRangeChange?.(presetRange(preset, today))}
            onCustom={(next) => onRangeChange?.(next)}
          />
          <div>
            <label htmlFor="reports-department" className={pageStyles.srOnly}>
              Department
            </label>
            <select
              id="reports-department"
              className={pageStyles.select}
              value={filters.departmentId ?? ""}
              disabled={departmentOptions.length === 0}
              onChange={(event) =>
                change({ departmentId: event.target.value || null })
              }
            >
              <option value="">{allDepartmentsLabel}</option>
              {departmentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </div>
          <ExportMenu filters={filters} label={exportLabels} />
        </div>
      </div>

      {summaryState === "error" ? (
        <div role="alert" className={pageStyles.notice}>
          <span>{summaryError ?? "The report summary is unavailable."}</span>
          {onRetrySummary ? (
            <button
              type="button"
              className={pageStyles.smallButton}
              onClick={onRetrySummary}
            >
              Retry summary
            </button>
          ) : null}
        </div>
      ) : summaryState === "loading" ? (
        <p role="status" className={pageStyles.srOnly}>
          Loading the reports summary…
        </p>
      ) : null}

      <Kpis summary={summary} />

      {summary ? (
        <>
          <div className={pageStyles.row}>
            <VolumeChart summary={summary} range={activeRange} />
            <Categories
              summary={summary}
              selected={filters.type}
              onSelect={(type) => change({ type })}
            />
          </div>
          {/* Super Admin only receives Admins' reports: no department panel. */}
          <div className={isSuperAdmin ? undefined : pageStyles.grid2}>
            {isSuperAdmin ? null : <Departments summary={summary} />}
            <Pipeline
              summary={summary}
              selected={stageOf(filters.statuses)}
              canReview={canReviewAny}
              onSelect={(stage) => {
                const awaitingMine = awaitingIsMine && stage === "AWAITING";
                const leavingAwaiting =
                  stageOf(filters.statuses) === "AWAITING" && !awaitingMine;
                change({
                  statuses: stage ? STAGE_STATUSES[stage] : null,
                  status: null,
                  // The table lists exactly what the tile counts.
                  ...(awaitingMine
                    ? { toMe: true }
                    : leavingAwaiting && awaitingIsMine
                      ? { toMe: false }
                      : {}),
                });
              }}
            />
          </div>
        </>
      ) : null}

      <ReportsTable
        ref={newReportRef}
        list={list}
        state={
          state === "loading"
            ? "loading"
            : state === "error"
              ? "error"
              : "ready"
        }
        errorMessage={errorMessage}
        filters={filters}
        range={activeRange}
        audience={audience}
        currentUserId={currentUserId}
        authorNames={authorNames}
        departmentNames={departmentNames}
        workspaces={workspaces}
        busy={busy}
        canCreate={canCreate && Boolean(onSaveDraft)}
        creating={editing !== null}
        onNew={() => openEditor("new")}
        onRetry={onRetry}
        onFiltersChange={change}
        onClearFilters={() => onClearFilters?.()}
        onPageChange={(page) => onPageChange?.(page)}
        onSelect={onSelect}
        onExport={onExport}
      />

      {selectedId ? (
        detailState === "loading" ? (
          <p role="status">Loading report detail…</p>
        ) : detailState === "error" || !detail ? (
          <div role="alert">
            <p>Report detail is unavailable.</p>
            <Button variant="outline" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : (
          <ReportDetailPanel
            key={detail.id}
            report={detail}
            currentUserId={currentUserId}
            canReview={canReview}
            isSuperAdmin={isSuperAdmin}
            recipients={recipients}
            recipientsLoading={recipientsLoading}
            focusVersion={focusVersion}
            authorName={
              detail.authorId === currentUserId
                ? "You"
                : detail.author
                  ? reportPersonName(detail.author)
                  : (authorNames[detail.authorId] ?? `User ${detail.authorId}`)
            }
            departmentName={
              detail.departmentId
                ? (departmentNames[detail.departmentId] ??
                  `Department ${detail.departmentId}`)
                : "No department"
            }
            busy={busy}
            onClose={() => onSelect?.(null)}
            onEdit={
              canCreate && onSaveDraft ? () => openEditor(detail) : undefined
            }
            onSubmit={
              onSubmit
                ? (reportToId) => onSubmit(detail.id, reportToId)
                : undefined
            }
            onStartReview={
              onStartReview ? () => onStartReview(detail.id) : undefined
            }
            onReview={
              onReview
                ? (outcome, note) => onReview(detail.id, outcome, note)
                : undefined
            }
            onExport={onExport ? () => onExport(detail.id) : undefined}
          />
        )
      ) : null}

      <Dialog
        open={editing !== null && Boolean(onSaveDraft)}
        onOpenChange={(open) => {
          if (!open) draftRef.current?.requestClose();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className={cx(draftStyles.root, draftStyles.dialog)}
          // Unsaved work is never lost to a stray click or Escape: the form
          // asks before it closes.
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            draftRef.current?.requestClose();
          }}
          onInteractOutside={(event) => {
            event.preventDefault();
            draftRef.current?.requestClose();
          }}
          // Focus goes back to New report, or to the saved draft's detail.
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {editing && onSaveDraft ? (
            <ReportDraftForm
              ref={draftRef}
              key={editing === "new" ? "new" : editing.id}
              initial={editing === "new" ? null : editing}
              busy={busy}
              canAttach={canAttach}
              today={today}
              titleAs={DialogTitle}
              leadAs={DialogDescription}
              error={
                notice?.kind === "error" && notice !== noticeAtOpen
                  ? notice.message
                  : null
              }
              consolidation={
                canConsolidate ? { reports: consolidatable } : undefined
              }
              onCancel={closeEditor}
              onSave={(values, files) => {
                void Promise.resolve(
                  onSaveDraft(
                    values,
                    editing === "new" ? undefined : editing.id,
                    files,
                  ),
                ).then((saved) => {
                  if (saved) closeEditor();
                });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
