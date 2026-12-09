"use client";

import { useState, type FormEvent } from "react";
import { idParts, type WorkCounts } from "../lib/analytics-presentation";
import { isUuid, PAGE_SIZES, type DeliveryView } from "../lib/analytics-period";
import { RefreshIcon, SearchIcon } from "./analytics-icons";
import s from "./analytics-page.module.css";

export interface DeliveryRow extends WorkCounts {
  id: string;
}

export interface DeliveryProps {
  /** Which tabs the caller may open; at least one is always present. */
  views: DeliveryView[];
  view: DeliveryView;
  onView: (view: DeliveryView) => void;
  /** Rows to show, or null while the first load is in flight. */
  rows: DeliveryRow[] | null;
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  subjectId: string;
  onSubject: (id: string) => void;
  /** Whether the ID filter and paging apply (false for a member's own row). */
  filterable: boolean;
  names: Map<string, string>;
  /** Label for a row the caller owns, e.g. "You". */
  ownId?: string;
  error: string | null;
  refreshing: boolean;
  onRefresh: () => void;
}

const LEDE: Record<DeliveryView, string> = {
  departments:
    "Tasks created in the period, by owning department. Shown in server ID order.",
  employees:
    "Current explicit assignments. Shared tasks count once per employee, so totals are not additive.",
};

/** Per-department or per-employee delivery for the selected period. */
export function DeliveryTable(props: DeliveryProps) {
  const { view, views, rows, total, page, pageSize } = props;
  const departments = view === "departments";
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <section aria-labelledby="delivery-heading" className={s.card}>
      <div className={`${s.cardHead} ${s.cardHeadEnd}`}>
        <div className={s.cardTitleGroup}>
          <h2 id="delivery-heading" className={s.cardTitle}>
            Delivery by {departments ? "department" : "employee"}
          </h2>
          <p className={s.cardLede}>
            {props.filterable
              ? LEDE[view]
              : "Your own assigned tasks created in the period. Shared tasks count once for you."}
          </p>
        </div>
        <div className={s.segmented} role="group" aria-label="Measure">
          {views.map((option) => (
            <button
              key={option}
              type="button"
              className={`${s.segment} ${s.tab}`}
              aria-pressed={option === view}
              onClick={() => props.onView(option)}
            >
              {option === "departments" ? "Departments" : "Employees"}
            </button>
          ))}
        </div>
      </div>

      {props.filterable && (
        <DeliveryFilters
          // Remount on a new applied ID or tab, so the draft resets to it.
          key={`${view}:${props.subjectId}`}
          departments={departments}
          subjectId={props.subjectId}
          onSubject={props.onSubject}
          pageSize={pageSize}
          onPageSize={props.onPageSize}
          refreshing={props.refreshing}
          onRefresh={props.onRefresh}
        />
      )}

      {props.error ? (
        <div role="alert" className={s.errorBox}>
          <span>{props.error}</span>
          <button type="button" onClick={props.onRefresh}>
            Try again
          </button>
        </div>
      ) : (
        <div
          className={s.tableBox}
          role="region"
          aria-label={`Delivery by ${departments ? "department" : "employee"}, scrollable`}
          tabIndex={0}
        >
          <table
            className={s.deliveryTable}
            aria-busy={rows === null || props.refreshing}
          >
            <caption className={s.srOnly}>
              Delivery by {departments ? "department" : "employee"}
            </caption>
            <thead>
              <tr>
                <th scope="col" className={s.colSubject}>
                  {departments ? "DEPARTMENT" : "EMPLOYEE"}
                </th>
                <th scope="col" className={s.colRatio}>
                  COMPLETED / ELIGIBLE
                </th>
                <th scope="col" className={s.num}>
                  RATE
                </th>
                <th scope="col" className={s.num}>
                  PENDING
                </th>
                <th scope="col" className={s.num}>
                  OVERDUE
                </th>
              </tr>
            </thead>
            <tbody>
              {rows === null ? (
                [0, 1, 2].map((index) => (
                  <tr key={index}>
                    <td colSpan={5}>
                      <div className={s.skeleton} style={{ height: 38 }} />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className={s.emptyRow}>
                    <span className={s.emptyTitle}>
                      No authorized {departments ? "departments" : "employees"}{" "}
                      match
                    </span>
                    <br />
                    <span className={s.emptyText}>
                      {props.subjectId
                        ? "Check the ID or clear the filter."
                        : "Nothing in your permitted scope for this period."}
                    </span>
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <Row
                    key={row.id}
                    row={row}
                    kind={departments ? "Department" : "Employee"}
                    name={
                      row.id === props.ownId ? "You" : props.names.get(row.id)
                    }
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className={s.pager}>
        <span className={s.pagerText}>
          Page {Math.min(page, pages)} of {pages} · {total} authorized{" "}
          {total === 1 ? "subject" : "subjects"} · server ID order, no ranking
        </span>
        <div className={s.pagerButtons}>
          <button
            type="button"
            className={s.pagerButton}
            disabled={!props.filterable || page <= 1}
            onClick={() => props.onPage(page - 1)}
          >
            Previous
          </button>
          <button
            type="button"
            className={s.pagerButton}
            disabled={!props.filterable || page >= pages}
            onClick={() => props.onPage(page + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}

function DeliveryFilters(props: {
  departments: boolean;
  subjectId: string;
  onSubject: (id: string) => void;
  pageSize: number;
  onPageSize: (size: number) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const [draft, setDraft] = useState(props.subjectId);
  const [error, setError] = useState<string | null>(null);
  const apply = (event?: FormEvent) => {
    event?.preventDefault();
    const value = draft.trim();
    if (value && !isUuid(value)) {
      setError("Enter a complete ID (a UUID), or clear the field.");
      return;
    }
    setError(null);
    if (value !== props.subjectId) props.onSubject(value);
  };
  return (
    <form className={s.filters} onSubmit={apply} role="search">
      <label className={`${s.fieldLabel} ${s.idField}`}>
        {props.departments
          ? "Department ID (optional)"
          : "Subject ID (optional)"}
        <span className={s.search}>
          <SearchIcon />
          <input
            type="text"
            value={draft}
            placeholder="Paste an ID to filter"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "delivery-id-error" : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => apply()}
          />
        </span>
      </label>
      <label className={`${s.fieldLabel} ${s.sizeField}`}>
        Rows per page
        <select
          className={s.sizeSelect}
          value={props.pageSize}
          onChange={(event) => props.onPageSize(Number(event.target.value))}
        >
          {PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className={s.iconButton}
        aria-label="Refresh delivery measure"
        onClick={props.onRefresh}
        disabled={props.refreshing}
      >
        <RefreshIcon className={props.refreshing ? s.spinning : undefined} />
      </button>
      {error && (
        <p id="delivery-id-error" role="alert" className={s.fieldError}>
          {error}
        </p>
      )}
    </form>
  );
}

function Row({
  row,
  kind,
  name,
}: {
  row: DeliveryRow;
  kind: string;
  name: string | undefined;
}) {
  const { mono, short } = idParts(row.id);
  const percent = row.total ? (row.completed / row.total) * 100 : 0;
  return (
    <tr>
      <td>
        <div className={s.subject}>
          <span className={s.monoChip} aria-hidden="true">
            {mono}
          </span>
          <span className={s.subjectText}>
            <span className={s.subjectId} title={row.id}>
              {short}
            </span>
            <span className={s.subjectKind}>
              {name ? `${name} · ${kind}` : kind}
            </span>
          </span>
        </div>
      </td>
      <td>
        <div className={s.ratio}>
          <div className={s.track} aria-hidden="true">
            <div
              className={s.fill}
              style={{ width: `${percent.toFixed(1)}%` }}
            />
          </div>
          <span className={s.ratioText}>
            {row.total
              ? `${row.completed} of ${row.total} tasks`
              : "No eligible work"}
          </span>
        </div>
      </td>
      <td className={`${s.num} ${s.rate}`}>
        {row.total ? `${percent.toFixed(0)}%` : "—"}
      </td>
      <td className={s.num}>
        <span className={`${s.chip} ${row.pending ? s.chipPending : ""}`}>
          {row.pending}
        </span>
      </td>
      <td className={s.num}>
        <span className={`${s.chip} ${row.overdue ? s.chipOverdue : ""}`}>
          {row.overdue}
        </span>
      </td>
    </tr>
  );
}
