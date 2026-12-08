"use client";

import type { Route } from "next";
import Link from "next/link";
import { forwardRef, useId, useState } from "react";
import { FilePlus2 } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import {
  REPORT_TYPES,
  reportPersonName,
  type Report,
  type ReportFilters,
  type ReportList,
  type ReportType,
  TYPE_LABELS,
} from "../lib/report-presentation";
import {
  CATEGORY_COLORS,
  DASHBOARD_STATUS,
  formatDateSpan,
  formatSubmitted,
  initials,
  pageWindow,
  REPORT_STAGES,
  type ReportStage,
  STAGE_STATUSES,
  stageOf,
} from "../lib/reports-dashboard";
import { cx, DownloadIcon, STAGE_LABELS, Svg } from "./reports-overview";
import styles from "./reports-page.module.css";

export interface ReportsTableProps {
  list: ReportList | undefined;
  state: "loading" | "error" | "ready";
  errorMessage?: string | undefined;
  filters: ReportFilters;
  /** The page's date range, applied to the list only when chosen. */
  range: { from: string; to: string };
  audience: "employee" | "management";
  currentUserId: string;
  /** The author's own drafts open on their details page (the Reports page
   * only; a workspace tab keeps them in place). */
  draftLinks?: boolean;
  authorNames: Readonly<Record<string, string>>;
  departmentNames: Readonly<Record<string, string>>;
  workspaces: readonly { id: string; name: string }[];
  busy: boolean;
  canCreate: boolean;
  creating: boolean;
  onNew?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onFiltersChange: (next: Partial<ReportFilters>) => void;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
  onSelect?: ((id: string) => void) | undefined;
  onExport?: ((id: string) => void) | undefined;
}

/** Every report the caller may read that matches the page's filters, one
 * server page at a time. */
export const ReportsTable = forwardRef<HTMLButtonElement, ReportsTableProps>(
  function ReportsTable(
    {
      list,
      state,
      errorMessage,
      filters,
      range,
      audience,
      currentUserId,
      draftLinks = false,
      authorNames,
      departmentNames,
      workspaces,
      busy,
      canCreate,
      creating,
      onNew,
      onRetry,
      onFiltersChange,
      onClearFilters,
      onPageChange,
      onSelect,
      onExport,
    },
    newReportRef,
  ) {
    const id = useId();
    const [search, setSearch] = useState(filters.q ?? "");
    const [searchFor, setSearchFor] = useState(filters.q ?? "");
    // Clearing the filters elsewhere also clears the search box.
    if ((filters.q ?? "") !== searchFor) {
      setSearchFor(filters.q ?? "");
      setSearch(filters.q ?? "");
    }
    const stage = stageOf(filters.statuses);
    const total = list?.total ?? 0;
    const page = list?.page ?? 1;
    const pageSize = list?.pageSize ?? 1;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const first = total ? (page - 1) * pageSize + 1 : 0;
    const last = Math.min(page * pageSize, total);
    const authors = Object.entries(authorNames);

    const owner = (report: Report) =>
      report.authorId === currentUserId
        ? "You"
        : report.author
          ? reportPersonName(report.author)
          : (authorNames[report.authorId] ?? "Unknown author");
    const avatar = (report: Report) =>
      initials(
        report.author
          ? reportPersonName(report.author)
          : (authorNames[report.authorId] ?? owner(report)),
      );
    const department = (report: Report) =>
      report.departmentId
        ? (departmentNames[report.departmentId] ?? "Department")
        : "No department";

    return (
      <section aria-labelledby="all-reports" className={styles.recent}>
        <div className={styles.recentHead}>
          <div className={styles.panelTitle}>
            <h2 id="all-reports" className={styles.h2}>
              All reports
            </h2>
            <span className={styles.recentCount}>
              {list
                ? `${total} report${total === 1 ? "" : "s"}`
                : "Report list unavailable"}
            </span>
          </div>
          <div className={cx(styles.headActions, styles.noPrint)}>
            {onRetry ? (
              <button
                type="button"
                className={styles.smallButton}
                disabled={busy}
                onClick={onRetry}
              >
                Refresh reports
              </button>
            ) : null}
            {canCreate && onNew ? (
              <button
                ref={newReportRef}
                type="button"
                className={cx(styles.smallButton, styles.smallPrimary)}
                disabled={busy || creating}
                onClick={onNew}
              >
                <FilePlus2 aria-hidden="true" className="size-4" />
                New report
              </button>
            ) : null}
          </div>
        </div>

        <div
          role="region"
          aria-label="Report filters"
          className={cx(styles.filterBar, styles.noPrint)}
        >
          <form
            role="search"
            className={styles.search}
            onSubmit={(event) => {
              event.preventDefault();
              onFiltersChange({ q: search.trim() });
            }}
          >
            <div className={styles.filterField}>
              <label htmlFor={`${id}-q`}>Search titles</label>
              <input
                id={`${id}-q`}
                type="search"
                value={search}
                maxLength={100}
                placeholder="Report title"
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <button type="submit" className={styles.smallButton}>
              Search
            </button>
          </form>
          <div className={styles.filterField}>
            <label htmlFor={`${id}-type`}>Type</label>
            <select
              id={`${id}-type`}
              value={filters.type ?? ""}
              onChange={(event) =>
                onFiltersChange({
                  type: (event.target.value || null) as ReportType | null,
                })
              }
            >
              <option value="">All types</option>
              {REPORT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {TYPE_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.filterField}>
            <label htmlFor={`${id}-status`}>Status</label>
            <select
              id={`${id}-status`}
              value={stage ?? ""}
              onChange={(event) => {
                const next = (event.target.value || null) as ReportStage | null;
                onFiltersChange({
                  statuses: next ? STAGE_STATUSES[next] : null,
                  status: null,
                });
              }}
            >
              <option value="">All statuses</option>
              {REPORT_STAGES.map((value) => (
                <option key={value} value={value}>
                  {STAGE_LABELS[value]}
                </option>
              ))}
            </select>
          </div>
          {audience === "management" && authors.length > 0 ? (
            <div className={styles.filterField}>
              <label htmlFor={`${id}-author`}>Author</label>
              <select
                id={`${id}-author`}
                value={filters.authorId ?? ""}
                onChange={(event) =>
                  onFiltersChange({ authorId: event.target.value || null })
                }
              >
                <option value="">All authors</option>
                {authors.map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {workspaces.length > 0 ? (
            <div className={styles.filterField}>
              <label htmlFor={`${id}-workspace`}>Workspace</label>
              <select
                id={`${id}-workspace`}
                value={filters.workspaceId ?? ""}
                onChange={(event) =>
                  onFiltersChange({ workspaceId: event.target.value || null })
                }
              >
                <option value="">All workspaces</option>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <button
            type="button"
            aria-pressed={Boolean(filters.toMe)}
            className={cx(styles.smallButton, styles.toggle)}
            onClick={() =>
              onFiltersChange(
                filters.toMe
                  ? { toMe: false }
                  : {
                      toMe: true,
                      statuses: STAGE_STATUSES.AWAITING,
                      status: null,
                    },
              )
            }
          >
            Awaiting my review
          </button>
          <button
            type="button"
            aria-pressed={Boolean(filters.from)}
            className={cx(styles.smallButton, styles.toggle)}
            onClick={() =>
              onFiltersChange(
                filters.from
                  ? { from: "", to: "" }
                  : { from: range.from, to: range.to },
              )
            }
          >
            Only this date range
          </button>
          <button
            type="button"
            className={styles.smallButton}
            onClick={onClearFilters}
          >
            Clear filters
          </button>
        </div>

        {state === "error" || (state === "ready" && !list) ? (
          <div role="alert" className={styles.empty}>
            <p>{errorMessage ?? "The report list is unavailable."}</p>
            {onRetry ? (
              <button
                type="button"
                className={styles.smallButton}
                onClick={onRetry}
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : state === "loading" ? (
          <p role="status" className={styles.empty}>
            Loading reports…
          </p>
        ) : list && list.items.length === 0 ? (
          <div className={styles.empty}>
            <p style={{ fontWeight: 600, color: "var(--r-ink)" }}>
              No reports to show
            </p>
            <p>
              Adjust the date range or filters, or create a report if you have
              permission.
            </p>
          </div>
        ) : list ? (
          <>
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <caption className={styles.srOnly}>
                  Reports on this page
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Report</th>
                    <th scope="col">Owner</th>
                    <th scope="col">Period (EAT)</th>
                    <th scope="col">Submitted</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((report) => {
                    const status = DASHBOARD_STATUS[report.status];
                    // The author's own drafts open on their details page.
                    const draftHref =
                      draftLinks &&
                      report.status === "DRAFT" &&
                      report.authorId === currentUserId
                        ? (`/reports/${encodeURIComponent(report.id)}` as Route)
                        : null;
                    const href =
                      draftHref ??
                      `/reports?report=${encodeURIComponent(report.id)}`;
                    return (
                      <tr key={report.id}>
                        <td>
                          <div className={styles.reportCell}>
                            {draftHref ? (
                              <Link
                                href={draftHref}
                                className={styles.titleButton}
                              >
                                {report.title}
                              </Link>
                            ) : (
                              <button
                                type="button"
                                className={styles.titleButton}
                                aria-disabled={busy || undefined}
                                onClick={() => {
                                  if (!busy) onSelect?.(report.id);
                                }}
                              >
                                {report.title}
                              </button>
                            )}
                            <span className={styles.reportCat}>
                              <span
                                aria-hidden="true"
                                style={{
                                  background: CATEGORY_COLORS[report.type],
                                }}
                              />
                              {TYPE_LABELS[report.type]}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className={styles.owner}>
                            <span aria-hidden="true" className={styles.avatar}>
                              {avatar(report)}
                            </span>
                            <div className={styles.ownerText}>
                              <span className={styles.ownerName}>
                                {owner(report)}
                              </span>
                              <span className={styles.ownerDept}>
                                {department(report)}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className={styles.nowrap}>
                          {formatDateSpan(report.periodStart, report.periodEnd)}
                        </td>
                        <td className={styles.nowrap}>
                          {report.submittedAt ? (
                            formatSubmitted(report.submittedAt)
                          ) : (
                            <span className={styles.notSubmitted}>
                              Not submitted
                            </span>
                          )}
                        </td>
                        <td>
                          <span
                            className={cx(
                              styles.status,
                              status.tone === "draft"
                                ? styles.statusDraft
                                : status.tone === "review"
                                  ? styles.statusReview
                                  : status.tone === "approved"
                                    ? styles.statusApproved
                                    : styles.statusReturned,
                            )}
                          >
                            {status.label}
                          </span>
                        </td>
                        <td>
                          <div className={styles.rowActions}>
                            {onExport ? (
                              <button
                                type="button"
                                className={styles.smallButton}
                                aria-label={`Download ${report.title} as JSON`}
                                disabled={busy}
                                onClick={() => onExport(report.id)}
                              >
                                <DownloadIcon size={15} />
                                JSON
                              </button>
                            ) : null}
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  className={styles.iconButton}
                                  aria-label={`More actions for ${report.title}`}
                                >
                                  <svg
                                    aria-hidden="true"
                                    width="18"
                                    height="18"
                                    viewBox="0 0 24 24"
                                    fill="currentColor"
                                  >
                                    <circle cx="12" cy="5" r="1.6" />
                                    <circle cx="12" cy="12" r="1.6" />
                                    <circle cx="12" cy="19" r="1.6" />
                                  </svg>
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent className={styles.portal}>
                                {draftHref ? (
                                  <DropdownMenuItem asChild>
                                    <Link href={draftHref}>Open report</Link>
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    disabled={busy}
                                    onSelect={() => onSelect?.(report.id)}
                                  >
                                    Open report
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  onSelect={() =>
                                    void navigator.clipboard?.writeText(
                                      new URL(href, window.location.origin)
                                        .href,
                                    )
                                  }
                                >
                                  Copy link
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <nav aria-label="Reports pagination" className={styles.pager}>
              <span className={styles.recentCount}>
                Showing {first}–{last} of {total}{" "}
                {total === 1 ? "report" : "reports"}
              </span>
              <div className={styles.pagerButtons}>
                <button
                  type="button"
                  aria-label="Previous page"
                  className={styles.pageButton}
                  disabled={page <= 1 || busy}
                  onClick={() => onPageChange(page - 1)}
                >
                  <Svg size={16} width={2}>
                    <path d="M15 6l-6 6 6 6" />
                  </Svg>
                  Prev
                </button>
                {pageWindow(page, pages).map((number) => (
                  <button
                    key={number}
                    type="button"
                    aria-label={`Page ${number}`}
                    aria-current={number === page ? "page" : undefined}
                    className={styles.pageNumber}
                    disabled={busy}
                    onClick={() => onPageChange(number)}
                  >
                    {number}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Next page"
                  className={styles.pageButton}
                  disabled={page >= pages || busy}
                  onClick={() => onPageChange(page + 1)}
                >
                  Next
                  <Svg size={16} width={2}>
                    <path d="M9 6l6 6-6 6" />
                  </Svg>
                </button>
              </div>
            </nav>
          </>
        ) : null}
      </section>
    );
  },
);
