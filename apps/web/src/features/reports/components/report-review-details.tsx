"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  LoaderCircle,
  Paperclip,
  Send,
  X,
} from "lucide-react";

import {
  accessKey,
  type CurrentAccess,
} from "@/features/auth/api/access-queries";
import { getDepartment } from "@/features/departments/api/departments-gateway";

import {
  exportReport,
  getReport,
  listReportFiles,
  listReports,
  ReportsRequestError,
  type ListReportsParams,
} from "../api/reports-gateway";
import { reportKeys, useReportsMutations } from "../api/reports-queries";
import { downloadReport } from "../lib/report-download";
import {
  NARRATIVE_FIELDS,
  reportPersonName,
  TYPE_LABELS,
  type ReportDetail,
  type ReviewOutcome,
} from "../lib/report-presentation";
import { reportAbilities } from "../lib/reports-access";
import { initials } from "../lib/reports-dashboard";
import { SECTION_LOOK } from "./report-draft-form";
import detail from "./report-draft-details.module.css";
import {
  cx,
  date,
  days,
  fileSize,
  Frame,
  messageOf,
  periodText,
  dayText,
  submittedText,
  sectionText,
  SECTION_TONES,
  State,
} from "./report-details-shared";
import styles from "./report-review-details.module.css";

/** Reports waiting on the viewer, in list order: the page's previous and
 * next arrows walk this queue. */
const QUEUE: ListReportsParams = {
  type: null,
  status: null,
  periodFrom: "",
  periodTo: "",
  toMe: true,
  statuses: ["SUBMITTED", "UNDER_REVIEW"],
  page: 1,
  pageSize: 100,
};

const OPTIONS: readonly {
  outcome: ReviewOutcome;
  label: string;
  sub: string;
  tone: string | undefined;
}[] = [
  {
    outcome: "REVIEWED",
    label: "Approve",
    sub: "The report is complete and accepted",
    tone: styles.optionOk,
  },
  {
    outcome: "CHANGES_REQUESTED",
    label: "Request changes",
    sub: "Send it back to the author to revise",
    tone: styles.optionBack,
  },
];

function words(text: string): number {
  return text ? text.split(/\s+/).length : 0;
}

/** The reviewer's page for a submitted report. */
export function ReportReviewDetails({
  access,
  reportId,
}: {
  access: CurrentAccess;
  reportId: string;
}) {
  const client = useQueryClient();
  const keys = reportKeys(access);
  const abilities = reportAbilities(access);
  const isSuperAdmin = access.role === "SUPER_ADMIN";
  const mutations = useReportsMutations(access);
  const commentId = useId();
  const [decision, setDecision] = useState<ReviewOutcome | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [commentInvalid, setCommentInvalid] = useState(false);
  const requestInFlight = useRef(false);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const [decided, setDecided] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: keys.detail(reportId),
    queryFn: ({ signal }) => getReport(reportId, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const report = detailQuery.data;
  const forReviewer =
    !!report && report.status !== "DRAFT" && report.authorId !== access.userId;
  const filesQuery = useQuery({
    queryKey: keys.files(reportId),
    queryFn: ({ signal }) => listReportFiles(reportId, signal),
    enabled: forReviewer,
    retry: false,
  });
  const queueQuery = useQuery({
    queryKey: keys.list(QUEUE),
    queryFn: ({ signal }) => listReports(QUEUE, signal),
    enabled: forReviewer && abilities.canReview,
    retry: false,
  });
  const departmentId = report?.departmentId ?? null;
  const ownDepartment =
    departmentId && access.department?.id === departmentId
      ? access.department.name
      : null;
  const departmentQuery = useQuery({
    queryKey: ["departments", "detail", departmentId],
    queryFn: ({ signal }) => getDepartment(departmentId!, signal),
    enabled:
      forReviewer &&
      !!departmentId &&
      !ownDepartment &&
      access.grants.some((grant) => grant.permissionKey === "department.read"),
    retry: false,
    staleTime: 60_000,
  });

  useEffect(() => {
    const failure = detailQuery.error;
    if (
      failure instanceof ReportsRequestError &&
      (failure.status === 401 || failure.status === 403)
    )
      void client.invalidateQueries({ queryKey: accessKey });
  }, [client, detailQuery.error]);

  useEffect(() => {
    if (decided) doneRef.current?.focus();
  }, [decided]);

  if (detailQuery.isPending)
    return (
      <Frame className={styles.page}>
        <div role="status" aria-label="Loading report" className={detail.inner}>
          <div className={detail.skeleton} style={{ height: 44, width: 280 }} />
          <div className={detail.skeleton} style={{ height: 320 }} />
          <div className={detail.skeleton} style={{ height: 260 }} />
        </div>
      </Frame>
    );

  if (detailQuery.isError) {
    const status =
      detailQuery.error instanceof ReportsRequestError
        ? detailQuery.error.status
        : 0;
    const unavailable = status === 400 || status === 403 || status === 404;
    return (
      <Frame className={styles.page}>
        <div className={detail.topBar}>
          <Link href="/reports" className={detail.ghost}>
            <X aria-hidden="true" size={16} />
            Close
          </Link>
        </div>
        {unavailable ? (
          <State title="This report isn't available" alert>
            <p className={detail.stateText}>
              It may have been removed, or it wasn&apos;t sent to you. A report
              is visible to its author and to the person reviewing it.
            </p>
            <Link href="/reports" className={detail.ghost}>
              Back to reports
            </Link>
          </State>
        ) : (
          <State title="We couldn't load this report" alert>
            <p className={detail.stateText}>{messageOf(detailQuery.error)}</p>
            <button
              type="button"
              className={detail.ghost}
              onClick={() => void detailQuery.refetch()}
            >
              Try again
            </button>
          </State>
        )}
      </Frame>
    );
  }

  if (!forReviewer)
    return (
      <Frame className={styles.page}>
        <p role="status">Opening report…</p>
      </Frame>
    );

  const view: ReportDetail = detailQuery.data;
  const fields = NARRATIVE_FIELDS[view.type];
  const filledCount = fields.filter(({ key }) => sectionText(view, key)).length;
  const complete = filledCount === fields.length;
  const pending = view.status === "SUBMITTED" || view.status === "UNDER_REVIEW";
  // A report is reviewed by the person it was sent to, or by Super Admin;
  // the API enforces the same rule.
  const mayReview =
    abilities.canReview &&
    (view.reportToId
      ? view.reportToId === access.userId || isSuperAdmin
      : isSuperAdmin);
  const canDecide = pending && mayReview;
  const latest = view.reviews.toSorted((a, b) =>
    b.reviewedAt.localeCompare(a.reviewedAt),
  )[0];
  const approved = view.status === "REVIEWED";
  const returned = view.status === "CHANGES_REQUESTED";
  const decidedByMe = latest?.reviewerId === access.userId;
  const authorName = view.author
    ? reportPersonName(view.author)
    : "Unknown author";
  const departmentName = !departmentId
    ? "No department"
    : (ownDepartment ?? departmentQuery.data?.name ?? "Department");
  const files = filesQuery.data ?? [];
  const periodDays = days(view.periodStart, view.periodEnd);
  const busy = mutations.review.isPending;

  const queue = (queueQuery.data?.items ?? []).map((item) => item.id);
  const at = queue.indexOf(view.id);
  const previous = at > 0 ? queue[at - 1] : undefined;
  const next = at >= 0 ? queue[at + 1] : queue[0];

  const status = approved
    ? { label: "Approved", chip: styles.chipOk, bar: styles.barOk }
    : returned
      ? {
          label: "Changes requested",
          chip: styles.chipBack,
          bar: styles.barBack,
        }
      : {
          label: mayReview ? "Awaiting your review" : "Awaiting review",
          chip: styles.chipAwait,
          bar: styles.barAwait,
        };

  async function exportJson() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      downloadReport(view.id, await exportReport(view.id));
    } catch (failure) {
      setExportError(messageOf(failure));
    } finally {
      setExporting(false);
    }
  }

  async function submitDecision() {
    if (requestInFlight.current || !canDecide) return;
    if (!decision) {
      setError("Choose Approve or Request changes first.");
      return;
    }
    if (decision === "CHANGES_REQUESTED" && !comment.trim()) {
      setError("Add a comment so the author knows what to change.");
      setCommentInvalid(true);
      document.getElementById(commentId)?.focus();
      return;
    }
    requestInFlight.current = true;
    setError(null);
    try {
      await mutations.review.mutateAsync({
        id: view.id,
        outcome: decision,
        note: comment,
      });
      setDecided(true);
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      requestInFlight.current = false;
    }
  }

  return (
    <Frame className={styles.page}>
      <div className={detail.topBar}>
        <div className={styles.navButtons}>
          {previous ? (
            <Link
              href={`/reports?report=${encodeURIComponent(previous)}`}
              className={styles.iconButton}
              aria-label="Previous report"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className={styles.iconButton}
              aria-label="Previous report"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </button>
          )}
          {next ? (
            <Link
              href={`/reports?report=${encodeURIComponent(next)}`}
              className={styles.iconButton}
              aria-label="Next report"
            >
              <ChevronRight aria-hidden="true" size={16} />
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className={styles.iconButton}
              aria-label="Next report"
            >
              <ChevronRight aria-hidden="true" size={16} />
            </button>
          )}
          <button
            type="button"
            className={detail.ghost}
            aria-disabled={exporting || undefined}
            onClick={() => void exportJson()}
          >
            <Download aria-hidden="true" size={16} />
            {exporting ? "Exporting…" : "Export JSON"}
          </button>
          <Link href="/reports" className={detail.ghost}>
            <X aria-hidden="true" size={16} />
            Close
          </Link>
        </div>
      </div>
      {exportError ? (
        <p role="alert" className={detail.noticeError}>
          {exportError}
        </p>
      ) : null}

      <section aria-labelledby="review-title" className={detail.hero}>
        <div className={cx(styles.bar, status.bar)} />
        <div className={styles.heroBody}>
          <div className={detail.chips}>
            <span role="status" className={status.chip}>
              <span aria-hidden="true" className={detail.dot} />
              {status.label}
            </span>
            <span className={detail.chipPlain}>
              <Clock aria-hidden="true" size={13} />
              {TYPE_LABELS[view.type]} report
            </span>
            {complete ? (
              <span className={styles.chipOk}>
                <Check aria-hidden="true" size={13} strokeWidth={2.4} />
                All sections complete
              </span>
            ) : (
              <span className={styles.chipBack}>
                {fields.length - filledCount} of {fields.length} sections not
                provided
              </span>
            )}
          </div>
          <h1 id="review-title" className={detail.title}>
            {view.title}
          </h1>

          <div className={styles.metaGrid}>
            <div className={styles.metaCard}>
              <span aria-hidden="true" className={styles.metaAvatar}>
                {initials(authorName).toUpperCase()}
              </span>
              <div className={styles.metaText}>
                <span className={styles.metaLabel}>Submitted by</span>
                <span className={cx(styles.metaValue, styles.metaName)}>
                  {authorName}
                </span>
              </div>
            </div>
            <div className={styles.metaCard}>
              <span aria-hidden="true" className={styles.metaIcon}>
                <CalendarDays size={18} />
              </span>
              <div className={styles.metaText}>
                <span className={styles.metaLabel}>Report period</span>
                <span className={styles.metaValue}>
                  {periodText(
                    view.periodStart,
                    view.periodEnd,
                    "short",
                    "short",
                  )}
                </span>
              </div>
            </div>
            <div className={styles.metaCard}>
              <span aria-hidden="true" className={styles.metaIcon}>
                <Send size={18} />
              </span>
              <div className={styles.metaText}>
                <span className={styles.metaLabel}>Submitted</span>
                <span className={styles.metaValue}>
                  {view.submittedAt ? submittedText(view.submittedAt) : "—"}
                </span>
              </div>
            </div>
            <div className={styles.metaCard}>
              <span aria-hidden="true" className={styles.metaIcon}>
                <Building2 size={18} />
              </span>
              <div className={styles.metaText}>
                <span className={styles.metaLabel}>Department</span>
                <span className={styles.metaValue}>{departmentName}</span>
              </div>
            </div>
          </div>

          <section
            aria-labelledby="review-description"
            className={detail.description}
          >
            <span aria-hidden="true" className={detail.descIcon}>
              <FileText size={19} />
            </span>
            <div className={detail.descBody}>
              <h2 id="review-description" className={detail.overline}>
                Description
              </h2>
              {view.description?.trim() ? (
                <p className={styles.descText}>{view.description}</p>
              ) : (
                <p className={detail.descEmpty}>No description provided.</p>
              )}
            </div>
          </section>
        </div>
      </section>

      <div className={detail.columns}>
        <div className={detail.mainCol}>
          <section aria-labelledby="review-sections" className={detail.card}>
            <div className={detail.cardHead}>
              <div className={detail.stack}>
                <h2 id="review-sections" className={detail.cardTitle}>
                  Report sections
                </h2>
                <span className={detail.cardSub}>
                  What the author reported for this period
                </span>
              </div>
              <div className={detail.progress}>
                <div aria-hidden="true" className={detail.bar}>
                  <div
                    className={complete ? styles.barOkFill : detail.barFill}
                    style={{
                      width: `${(filledCount / fields.length) * 100}%`,
                    }}
                  />
                </div>
                <span
                  className={complete ? styles.progressOk : detail.progressText}
                >
                  {filledCount} of {fields.length} filled
                </span>
              </div>
            </div>
            <div className={styles.sectionList}>
              {fields.map(({ key, label }) => {
                const look = SECTION_LOOK[key];
                const Icon = look?.icon ?? FileText;
                const text = sectionText(view, key);
                const count = words(text);
                return (
                  <article
                    key={key}
                    aria-labelledby={`review-${key}`}
                    className={styles.section}
                  >
                    <div className={detail.sectionHead}>
                      <h3 id={`review-${key}`} className={detail.sectionTitle}>
                        <span
                          aria-hidden="true"
                          className={cx(
                            detail.tile,
                            SECTION_TONES[look?.tone ?? "iconPlum"],
                          )}
                        >
                          <Icon size={17} />
                        </span>
                        {label}
                      </h3>
                      <span className={styles.words}>
                        {text
                          ? `${count} word${count === 1 ? "" : "s"}`
                          : "Not provided"}
                      </span>
                    </div>
                    {text ? (
                      <p className={styles.text}>{text}</p>
                    ) : (
                      <p className={cx(styles.text, styles.textEmpty)}>
                        The author didn&apos;t write this section.
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          <section
            aria-labelledby="review-files"
            className={cx(detail.card, styles.attachments)}
          >
            <div className={detail.cardHead}>
              <h2
                id="review-files"
                className={cx(detail.cardTitle, styles.attachTitle)}
              >
                Attachments
              </h2>
              <span className={detail.cardSub}>
                {filesQuery.isPending
                  ? "Loading…"
                  : `${files.length} file${files.length === 1 ? "" : "s"}`}
              </span>
            </div>
            {filesQuery.isError ? (
              <p role="alert" className={detail.noticeError}>
                Attachments could not be loaded. Refresh to try again.
              </p>
            ) : files.length === 0 ? (
              <div className={styles.attachRow}>
                <span aria-hidden="true" className={styles.attachIcon}>
                  <Paperclip size={17} />
                </span>
                {filesQuery.isPending
                  ? "Checking attachments…"
                  : "No files attached."}
              </div>
            ) : (
              <ul className={styles.attachList}>
                {files.map((file) => (
                  <li key={file.id} className={styles.attachRow}>
                    <span aria-hidden="true" className={styles.attachIcon}>
                      <Paperclip size={17} />
                    </span>
                    <span>
                      <span className={styles.attachName}>{file.filename}</span>{" "}
                      · {fileSize(file.sizeBytes)}
                      {file.state === "pending" ? " · Processing" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside aria-label="Review" className={detail.side}>
          {canDecide ? (
            <section
              aria-labelledby="review-decision"
              className={styles.decision}
            >
              <div className={styles.decisionHead}>
                <h2 id="review-decision" className={styles.decisionTitle}>
                  Your review
                </h2>
                <span className={styles.decisionLead}>
                  Read the report, then choose a decision. The author is
                  notified right away.
                </span>
              </div>
              <fieldset className={styles.options} disabled={busy}>
                <legend className={detail.srOnly}>Decision</legend>
                {OPTIONS.map((option) => (
                  <label
                    key={option.outcome}
                    className={cx(styles.option, option.tone)}
                  >
                    <input
                      type="radio"
                      name="review-decision"
                      value={option.outcome}
                      checked={decision === option.outcome}
                      aria-labelledby={`review-${option.outcome}-label`}
                      aria-describedby={`review-${option.outcome}-sub`}
                      onChange={() => {
                        setDecision(option.outcome);
                        setError(null);
                        setCommentInvalid(false);
                      }}
                    />
                    <span aria-hidden="true" className={styles.radio} />
                    <span className={styles.optionText}>
                      <span
                        id={`review-${option.outcome}-label`}
                        className={styles.optionLabel}
                      >
                        {option.label}
                      </span>
                      <span
                        id={`review-${option.outcome}-sub`}
                        className={styles.optionSub}
                      >
                        {option.sub}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div className={styles.field}>
                <label htmlFor={commentId} className={styles.fieldLabel}>
                  Comment{" "}
                  <span className={styles.fieldHint}>
                    {decision === "CHANGES_REQUESTED"
                      ? "· required"
                      : "· optional"}
                  </span>
                </label>
                <textarea
                  id={commentId}
                  className={styles.textarea}
                  rows={4}
                  maxLength={2000}
                  value={comment}
                  readOnly={busy}
                  aria-invalid={commentInvalid || undefined}
                  placeholder={
                    decision === "CHANGES_REQUESTED"
                      ? "Tell the author what to change and why."
                      : "Add a note for the author."
                  }
                  onChange={(event) => {
                    setComment(event.target.value);
                    setError(null);
                    setCommentInvalid(false);
                  }}
                />
              </div>
              {error ? (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              ) : null}
              <button
                type="button"
                className={styles.submit}
                aria-disabled={busy || undefined}
                onClick={() => void submitDecision()}
              >
                {busy ? (
                  <LoaderCircle
                    aria-hidden="true"
                    size={16}
                    className={detail.spin}
                  />
                ) : (
                  <Send aria-hidden="true" size={16} />
                )}
                {busy
                  ? "Submitting…"
                  : decision === "REVIEWED"
                    ? "Approve report"
                    : decision === "CHANGES_REQUESTED"
                      ? "Send back for changes"
                      : "Submit decision"}
              </button>
            </section>
          ) : approved || returned ? (
            <section
              aria-labelledby="review-done"
              className={cx(
                styles.done,
                approved ? styles.doneOk : styles.doneBack,
              )}
            >
              <div className={styles.doneHead}>
                <span aria-hidden="true" className={styles.doneMark}>
                  <Check size={20} strokeWidth={2.6} />
                </span>
                <div className={detail.stack}>
                  <h2
                    ref={doneRef}
                    id="review-done"
                    tabIndex={-1}
                    className={styles.doneTitle}
                  >
                    {approved ? "Report approved" : "Changes requested"}
                  </h2>
                  <span className={styles.doneNote}>
                    {decidedByMe
                      ? approved
                        ? "The author has been notified."
                        : "The report is back with the author to revise."
                      : latest
                        ? `Decided on ${dayText(latest.reviewedAt)}.`
                        : "This report has been decided."}
                  </span>
                </div>
              </div>
              {latest?.note ? (
                <p className={styles.doneComment}>{latest.note}</p>
              ) : null}
            </section>
          ) : (
            <section aria-labelledby="review-readonly" className={detail.card}>
              <h2 id="review-readonly" className={detail.cardTitle}>
                Your review
              </h2>
              <p className={styles.readOnly}>
                {view.reportTo
                  ? `This report was sent to ${reportPersonName(view.reportTo)}. You can read it, but only they can review it.`
                  : "You can read this report, but you can't review it."}
              </p>
            </section>
          )}

          <section aria-labelledby="review-history" className={detail.card}>
            <h2 id="review-history" className={detail.cardTitle}>
              Review history
            </h2>
            <ol className={detail.steps}>
              <li className={detail.step}>
                <div aria-hidden="true" className={detail.stepRail}>
                  <span className={styles.stepDone}>
                    <Check size={12} strokeWidth={3} />
                  </span>
                  <span className={detail.stepLine} />
                </div>
                <div className={detail.stepText}>
                  <span className={detail.stepName}>Submitted for review</span>
                  <span className={detail.fileSub}>
                    By {authorName}
                    {view.submittedAt ? ` · ${dayText(view.submittedAt)}` : ""}
                  </span>
                </div>
              </li>
              <li className={detail.step}>
                <div aria-hidden="true" className={detail.stepRail}>
                  {pending ? (
                    <span className={styles.stepNow} />
                  ) : (
                    <span className={styles.stepDone}>
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                  <span className={detail.stepLine} />
                </div>
                <div
                  className={detail.stepText}
                  aria-current={pending ? "step" : undefined}
                >
                  <span className={detail.stepName}>
                    {pending
                      ? "In review"
                      : decidedByMe
                        ? "Reviewed by you"
                        : "Reviewed"}
                  </span>
                  <span className={detail.fileSub}>
                    {pending
                      ? canDecide
                        ? "Waiting on your decision"
                        : "Waiting on the reviewer's decision"
                      : latest
                        ? dayText(latest.reviewedAt)
                        : "Reviewed"}
                  </span>
                </div>
              </li>
              <li className={detail.step}>
                <div aria-hidden="true" className={detail.stepRail}>
                  {pending ? (
                    <span className={detail.stepOpen} />
                  ) : (
                    <span
                      className={cx(
                        styles.stepDone,
                        approved ? styles.stepDoneOk : styles.stepDoneBack,
                      )}
                    >
                      <Check size={12} strokeWidth={3} />
                    </span>
                  )}
                </div>
                <div className={detail.stepText}>
                  <span className={detail.stepName}>
                    {pending
                      ? "Decision"
                      : approved
                        ? "Approved"
                        : "Changes requested"}
                  </span>
                  <span className={detail.fileSub}>
                    {pending
                      ? "Approve or request changes"
                      : approved
                        ? "Report closed"
                        : "Returned to the author"}
                  </span>
                </div>
              </li>
            </ol>
          </section>

          <section aria-labelledby="review-glance" className={detail.card}>
            <h2 id="review-glance" className={detail.cardTitle}>
              At a glance
            </h2>
            <dl className={detail.facts}>
              <div>
                <dt>Type</dt>
                <dd>{TYPE_LABELS[view.type]}</dd>
              </div>
              <div>
                <dt>Period</dt>
                <dd>
                  {view.periodStart === view.periodEnd
                    ? date(view.periodStart, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })
                    : periodText(
                        view.periodStart,
                        view.periodEnd,
                        "short",
                      )}{" "}
                  · {periodDays} day{periodDays === 1 ? "" : "s"}
                </dd>
              </div>
              <div>
                <dt>Sections</dt>
                <dd>
                  {filledCount} of {fields.length} filled
                </dd>
              </div>
              <div>
                <dt>Attachments</dt>
                <dd>
                  {files.length === 0
                    ? "None"
                    : `${files.length} file${files.length === 1 ? "" : "s"}`}
                </dd>
              </div>
              <div>
                <dt>Time zone</dt>
                <dd>EAT (UTC+3)</dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </Frame>
  );
}
