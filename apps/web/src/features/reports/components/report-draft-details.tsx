"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  Code,
  Download,
  FileText,
  LoaderCircle,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  X,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  accessKey,
  type CurrentAccess,
} from "@/features/auth/api/access-queries";

import {
  exportReport,
  getReport,
  listReportFiles,
  listReportRecipients,
  listReports,
  ReportsRequestError,
} from "../api/reports-gateway";
import { reportKeys, useReportsMutations } from "../api/reports-queries";
import { downloadReport } from "../lib/report-download";
import {
  NARRATIVE_FIELDS,
  reportPersonName,
  STATUS_LABELS,
  TYPE_LABELS,
  type CreateReport,
  type ReportDetail,
} from "../lib/report-presentation";
import { reportAbilities } from "../lib/reports-access";
import { todayInAppZone } from "../lib/reports-dashboard";
import {
  ReportDraftForm,
  reportDraftDialogClassName,
  type ReportDraftFormHandle,
  SECTION_LOOK,
  type SectionKey,
} from "./report-draft-form";
import draftStyles from "./report-draft-form.module.css";
import styles from "./report-draft-details.module.css";
import reviewStyles from "./report-review-details.module.css";
import {
  cx,
  date,
  days,
  fileSize,
  Frame,
  lower,
  messageOf,
  periodText,
  sectionText,
  dayText,
  submittedText,
  SECTION_TONES as TONES,
  State,
} from "./report-details-shared";
import { ReportRecipientPicker, useRecipientChoice } from "./report-recipient";

type Notice = { kind: "success" | "error"; message: string };

/** The empty-section prompt and its button, as the design words them. */
const SECTION_EMPTY: Partial<
  Record<SectionKey, { hint: string; add: string }>
> = {
  problemsEncountered: {
    hint: "Note blockers, risks or anything you need help with.",
    add: "Add problems",
  },
  nextDayPlan: {
    hint: "List priorities and anything waiting on others.",
    add: "Add plan",
  },
  nextWeekPlan: {
    hint: "List priorities and anything waiting on others.",
    add: "Add plan",
  },
  challenges: {
    hint: "Note blockers, risks or anything that still needs help.",
    add: "Add challenges",
  },
  majorAchievements: {
    hint: "Name results, numbers and milestones.",
    add: "Add achievements",
  },
  departmentActivities: {
    hint: "Describe what the department worked on.",
    add: "Add activities",
  },
  departmentPerformance: {
    hint: "Compare the department's results with its plans.",
    add: "Add performance",
  },
  employeePerformance: {
    hint: "Note who stood out and where the team needs support.",
    add: "Add performance",
  },
  lessonsLearned: {
    hint: "Share what the next team should know.",
    add: "Add lessons",
  },
  recommendations: {
    hint: "Say what to change or repeat next time.",
    add: "Add recommendations",
  },
};

const RING = 2 * Math.PI * 16;

function joinWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The author's own report, full-page: a draft to finish and submit, or a
 * submitted report to follow through review (and revise when it comes back). */
export function ReportDraftDetails({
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
  const [notice, setNotice] = useState<Notice | null>(null);
  const [editing, setEditing] = useState<SectionKey | "all" | null>(null);
  const [noticeAtOpen, setNoticeAtOpen] = useState<Notice | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [today] = useState(() => todayInAppZone());
  const draftRef = useRef<ReportDraftFormHandle>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const requestInFlight = useRef(false);

  const detailQuery = useQuery({
    queryKey: keys.detail(reportId),
    queryFn: ({ signal }) => getReport(reportId, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const report = detailQuery.data;
  const isMine = report?.authorId === access.userId;
  const isMyDraft = isMine && report?.status === "DRAFT";
  const filesQuery = useQuery({
    queryKey: keys.files(reportId),
    queryFn: ({ signal }) => listReportFiles(reportId, signal),
    enabled: isMine,
    retry: false,
  });
  // The same recipient list the Reports page offers.
  const recipientsQuery = useQuery({
    queryKey: [...keys.all, "eligible-recipients"],
    queryFn: ({ signal }) => listReportRecipients(signal),
    enabled: abilities.canSubmit && isMyDraft,
    retry: false,
    staleTime: 30_000,
  });
  // Admin only, as on the Reports page: reviewed reports to fold in.
  const consolidatableQuery = useQuery({
    queryKey: keys.list({
      type: null,
      status: "REVIEWED",
      periodFrom: "",
      periodTo: "",
      page: 1,
      pageSize: 100,
    }),
    queryFn: ({ signal }) =>
      listReports(
        {
          type: null,
          status: "REVIEWED",
          periodFrom: "",
          periodTo: "",
          page: 1,
          pageSize: 100,
        },
        signal,
      ),
    enabled: access.role === "ADMIN" && isMine && editing !== null,
    retry: false,
  });
  const exportQuery = useQuery({
    queryKey: [...keys.all, "export", reportId],
    queryFn: () => exportReport(reportId),
    enabled: jsonOpen && isMine,
    retry: false,
  });

  const recipients = (recipientsQuery.data ?? []).map((person) => ({
    id: person.id,
    name: reportPersonName(person),
    role: person.role,
  }));
  const choice = useRecipientChoice(
    report ?? { reviews: [] },
    recipients,
    isSuperAdmin,
  );
  const busy =
    mutations.update.isPending ||
    mutations.upload.isPending ||
    mutations.submit.isPending;

  useEffect(() => {
    const error = detailQuery.error;
    if (
      error instanceof ReportsRequestError &&
      (error.status === 401 || error.status === 403)
    )
      void client.invalidateQueries({ queryKey: accessKey });
  }, [client, detailQuery.error]);

  if (detailQuery.isPending)
    return (
      <Frame>
        <div role="status" aria-label="Loading report" className={styles.inner}>
          <div className={styles.skeleton} style={{ height: 44, width: 280 }} />
          <div className={styles.skeleton} style={{ height: 300 }} />
          <div className={styles.skeleton} style={{ height: 240 }} />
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
      <Frame>
        <div className={styles.topBar}>
          <Link href="/reports" className={styles.ghost}>
            <X aria-hidden="true" size={16} />
            Close
          </Link>
        </div>
        {unavailable ? (
          <State title="This report isn't available" alert>
            <p className={styles.stateText}>
              It may have been removed, or it wasn&apos;t sent to you. A draft
              is visible only to its author.
            </p>
            <Link href="/reports" className={styles.ghost}>
              Back to reports
            </Link>
          </State>
        ) : (
          <State title="We couldn't load this report" alert>
            <p className={styles.stateText}>{messageOf(detailQuery.error)}</p>
            <button
              type="button"
              className={styles.ghost}
              onClick={() => void detailQuery.refetch()}
            >
              Try again
            </button>
          </State>
        )}
      </Frame>
    );
  }

  if (!isMine)
    return (
      <Frame>
        <p role="status">Opening report…</p>
      </Frame>
    );

  const draft: ReportDetail = detailQuery.data;
  const isDraft = draft.status === "DRAFT";
  const returned = draft.status === "CHANGES_REQUESTED";
  const approved = draft.status === "REVIEWED";
  const fields = NARRATIVE_FIELDS[draft.type];
  const missing = fields.filter(({ key }) => !sectionText(draft, key));
  const filledCount = fields.length - missing.length;
  const complete = missing.length === 0;
  const canSubmitNow =
    abilities.canSubmit &&
    complete &&
    choice.ready &&
    !recipientsQuery.isPending;
  // Super Admin writes no reports, so an old draft of theirs is read-only.
  // A report sent back for changes is revised the same way: saving it turns
  // it into a draft again.
  const canEdit = abilities.canCreate && (isDraft || returned);
  const files = filesQuery.data ?? [];
  const department = !draft.departmentId
    ? null
    : access.department?.id === draft.departmentId
      ? access.department.name
      : "Your department";
  const periodDays = days(draft.periodStart, draft.periodEnd);
  const reviewCount = draft.reviews.length;
  const reviews = draft.reviews.toSorted((a, b) =>
    b.reviewedAt.localeCompare(a.reviewedAt),
  );
  const latest = reviews[0];
  const sentTo = draft.reportTo ? reportPersonName(draft.reportTo) : null;
  const reviewerName = (reviewerId: string) =>
    reviewerId === draft.reportToId && sentTo ? sentTo : "Your reviewer";
  const steps: {
    name: string;
    sub: string;
    done: boolean;
    current: boolean;
  }[] = [
    {
      name: "Draft",
      sub: isDraft ? "You're here · saved privately" : "Written by you",
      done: true,
      current: isDraft,
    },
    {
      name: "Submitted",
      sub: isDraft
        ? "Sent to a reviewer"
        : `${sentTo ? `Sent to ${sentTo}` : "Sent for review"}${
            draft.submittedAt ? ` · ${dayText(draft.submittedAt)}` : ""
          }`,
      done: !isDraft,
      current: draft.status === "SUBMITTED",
    },
    {
      name: approved ? "Approved" : returned ? "Changes requested" : "Reviewed",
      sub:
        (approved || returned) && latest
          ? `${reviewerName(latest.reviewerId)} · ${dayText(latest.reviewedAt)}`
          : draft.status === "UNDER_REVIEW"
            ? "Being reviewed now"
            : reviewCount === 0
              ? "No reviews yet"
              : `${reviewCount} earlier review${reviewCount === 1 ? "" : "s"}`,
      done: approved || returned,
      current: approved || returned || draft.status === "UNDER_REVIEW",
    },
  ];
  const status = approved
    ? { label: "Approved", chip: reviewStyles.chipOk, bar: reviewStyles.barOk }
    : returned
      ? {
          label: "Changes requested",
          chip: reviewStyles.chipBack,
          bar: reviewStyles.barBack,
        }
      : isDraft
        ? { label: STATUS_LABELS.DRAFT, chip: styles.chip, bar: "" }
        : {
            label: STATUS_LABELS[draft.status],
            chip: reviewStyles.chipAwait,
            bar: reviewStyles.barAwait,
          };
  const json = exportQuery.data
    ? JSON.stringify(exportQuery.data, null, 2)
    : "";
  const recipientName = recipients.find(
    (person) => person.id === choice.chosen,
  )?.name;

  function openEditor(section: SectionKey | "all") {
    setNoticeAtOpen(notice);
    setEditing(section);
  }

  function closeEditor() {
    setEditing(null);
    headingRef.current?.focus();
  }

  async function save(values: CreateReport, attached: readonly File[]) {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    try {
      await mutations.update.mutateAsync({ id: draft.id, values });
      let failedUploads = 0;
      for (const file of attached) {
        try {
          await mutations.upload.mutateAsync({ id: draft.id, file });
        } catch {
          failedUploads += 1;
        }
      }
      setNotice(
        failedUploads > 0
          ? {
              kind: "error",
              message: `Report draft saved, but ${failedUploads} file${failedUploads === 1 ? "" : "s"} did not upload. Open the editor to retry.`,
            }
          : { kind: "success", message: "Report draft saved." },
      );
      setJsonOpen(false);
      return true;
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
      return false;
    } finally {
      requestInFlight.current = false;
    }
  }

  async function submit() {
    if (requestInFlight.current || !canSubmitNow) return;
    requestInFlight.current = true;
    try {
      await mutations.submit.mutateAsync({
        id: draft.id,
        ...(choice.chosen ? { reportToId: choice.chosen } : {}),
      });
      // The page stays open and shows the report as submitted.
      setNotice({
        kind: "success",
        message: recipientName
          ? `Report submitted to ${recipientName}.`
          : "Report submitted for review.",
      });
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
    } finally {
      requestInFlight.current = false;
    }
  }

  const readiness = !isDraft
    ? approved
      ? {
          done: true,
          head: latest
            ? `Approved by ${reviewerName(latest.reviewerId)}`
            : "Approved",
          sub: latest?.note?.trim() || "No comment was left with the approval.",
        }
      : returned
        ? {
            done: false,
            head: latest
              ? `${reviewerName(latest.reviewerId)} asked for changes`
              : "Changes requested",
            sub:
              latest?.note?.trim() ||
              "Revise the report, then submit it again.",
          }
        : {
            done: false,
            head:
              draft.status === "UNDER_REVIEW"
                ? `${sentTo ?? "Your reviewer"} is reviewing your report`
                : sentTo
                  ? `Sent to ${sentTo}`
                  : "Submitted for review",
            sub: draft.submittedAt
              ? `Submitted ${submittedText(draft.submittedAt)}. You'll be notified when it's reviewed.`
              : "You'll be notified when it's reviewed.",
          }
    : !complete
      ? {
          done: false,
          head: `${missing.length} section${missing.length === 1 ? "" : "s"} left before you can submit`,
          sub: `Add ${joinWords(missing.map(({ label }) => lower(label)))}. Your draft is saved and private.`,
        }
      : !abilities.canSubmit
        ? {
            done: false,
            head: "Every section is filled",
            sub: "Your role can't submit reports. Your draft is saved and private.",
          }
        : recipientsQuery.isPending
          ? {
              done: false,
              head: "Every section is filled",
              sub: "Checking who receives this report…",
            }
          : !choice.ready
            ? recipients.length === 0
              ? {
                  done: false,
                  head: "No one can receive this report yet",
                  sub: "Ask Super Admin to make sure an active Admin exists. Your draft is saved and private.",
                }
              : {
                  done: false,
                  head: "Choose who receives this report",
                  sub: "Every section is filled. Pick a recipient, then submit for review.",
                }
            : {
                done: true,
                head: "Ready to submit",
                sub: recipientName
                  ? `Every section is filled. It will be sent to ${recipientName} for review.`
                  : "Every section is filled. Submit it for review when you're ready.",
              };

  return (
    <div className={cx(draftStyles.root, styles.page, reviewStyles.page)}>
      <div className={styles.inner} aria-busy={busy}>
        <div className={styles.topBar}>
          <Link href="/reports" className={styles.ghost}>
            <X aria-hidden="true" size={16} />
            Close
          </Link>
        </div>

        {notice ? (
          <p
            role={notice.kind === "error" ? "alert" : "status"}
            className={
              notice.kind === "error" ? styles.noticeError : styles.notice
            }
          >
            {notice.message}
          </p>
        ) : null}

        <section aria-labelledby="draft-title" className={styles.hero}>
          <div
            className={
              isDraft ? styles.heroBar : cx(reviewStyles.bar, status.bar)
            }
          />
          <div className={styles.heroBody}>
            <div className={styles.heroMain}>
              <div className={styles.chips}>
                <span className={status.chip}>
                  <span aria-hidden="true" className={styles.dot} />
                  {status.label}
                </span>
                <span className={styles.chipPlain}>
                  <Clock aria-hidden="true" size={13} />
                  {TYPE_LABELS[draft.type]} report
                </span>
              </div>
              <h1
                ref={headingRef}
                id="draft-title"
                tabIndex={-1}
                className={styles.title}
              >
                {draft.title}
              </h1>
              <div className={styles.meta}>
                <span className={styles.metaItem}>
                  <span aria-hidden="true" className={styles.avatar}>
                    Y
                  </span>
                  <span>
                    <strong>You</strong> · author
                  </span>
                </span>
                <span className={styles.metaItem}>
                  <CalendarDays aria-hidden="true" size={16} />
                  {periodText(draft.periodStart, draft.periodEnd, "long")}
                </span>
                <span className={styles.metaItem}>
                  <Building2 aria-hidden="true" size={16} />
                  {department ?? "No department"}
                </span>
              </div>
              <section
                aria-labelledby="draft-description"
                className={styles.description}
              >
                <span aria-hidden="true" className={styles.descIcon}>
                  <FileText size={19} />
                </span>
                <div className={styles.descBody}>
                  <h2 id="draft-description" className={styles.overline}>
                    Description
                  </h2>
                  {draft.description?.trim() ? (
                    <p className={styles.descText}>{draft.description}</p>
                  ) : (
                    <p className={styles.descEmpty}>
                      No description yet. Add one when you continue editing.
                    </p>
                  )}
                </div>
              </section>
            </div>

            <div className={styles.actions}>
              {canEdit ? (
                <button
                  type="button"
                  className={canSubmitNow ? styles.secondary : styles.primary}
                  aria-disabled={busy || undefined}
                  onClick={() => {
                    if (!busy) openEditor("all");
                  }}
                >
                  {isDraft ? (
                    <Pencil aria-hidden="true" size={17} />
                  ) : (
                    <RotateCcw aria-hidden="true" size={17} />
                  )}
                  {isDraft ? "Continue editing" : "Revise report"}
                </button>
              ) : null}
              {isDraft &&
              abilities.canSubmit &&
              complete &&
              choice.needsRecipient ? (
                <div className={styles.recipient}>
                  <ReportRecipientPicker
                    recipients={recipients}
                    loading={recipientsQuery.isPending}
                    value={choice.picked}
                    busy={busy}
                    onChange={choice.setPicked}
                    textClassName={styles.recipientText}
                    selectClassName={styles.select}
                    labelClassName={styles.recipientLabel}
                  />
                </div>
              ) : null}
              {isDraft && abilities.canSubmit ? (
                canSubmitNow ? (
                  <button
                    type="button"
                    className={styles.primary}
                    aria-disabled={busy || undefined}
                    aria-describedby="submit-why"
                    onClick={() => void submit()}
                  >
                    {mutations.submit.isPending ? (
                      <LoaderCircle
                        aria-hidden="true"
                        size={17}
                        className={styles.spin}
                      />
                    ) : (
                      <Send aria-hidden="true" size={16} />
                    )}
                    {mutations.submit.isPending
                      ? "Submitting…"
                      : "Submit for review"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    className={styles.locked}
                    aria-describedby="submit-why"
                  >
                    <Lock aria-hidden="true" size={16} />
                    Submit for review
                  </button>
                )
              ) : null}
              <button
                type="button"
                className={styles.secondary}
                aria-expanded={jsonOpen}
                aria-controls="draft-json"
                onClick={() => {
                  setJsonOpen((open) => !open);
                  setCopied(false);
                }}
              >
                <Download aria-hidden="true" size={16} />
                {jsonOpen ? "Hide JSON" : "Export JSON"}
              </button>
            </div>
          </div>

          <div
            id="submit-why"
            className={cx(styles.ready, readiness.done && styles.readyDone)}
          >
            <div className={styles.readyLead}>
              {isDraft ? (
                <svg
                  role="img"
                  aria-label={`${filledCount} of ${fields.length} sections complete`}
                  width="40"
                  height="40"
                  viewBox="0 0 40 40"
                  style={{ flex: "none" }}
                >
                  <circle
                    cx="20"
                    cy="20"
                    r="16"
                    fill="none"
                    strokeWidth="5"
                    className={styles.ringTrack}
                  />
                  {filledCount > 0 ? (
                    <circle
                      cx="20"
                      cy="20"
                      r="16"
                      fill="none"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={`${(filledCount / fields.length) * RING} ${RING}`}
                      transform="rotate(-90 20 20)"
                      className={styles.ringFill}
                    />
                  ) : null}
                  <text
                    x="20"
                    y="25"
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="600"
                    className={styles.ringNum}
                  >
                    {filledCount}/{fields.length}
                  </text>
                </svg>
              ) : (
                <span aria-hidden="true" className={styles.readyIcon}>
                  {approved ? (
                    <CheckCircle2 size={22} />
                  ) : returned ? (
                    <RotateCcw size={20} />
                  ) : draft.status === "UNDER_REVIEW" ? (
                    <Eye size={20} />
                  ) : (
                    <Send size={19} />
                  )}
                </span>
              )}
              <div className={styles.readyText}>
                <span className={styles.readyHead}>{readiness.head}</span>
                <span className={styles.readySub}>{readiness.sub}</span>
              </div>
            </div>
            {isDraft && !complete ? (
              <a href="#sections" className={styles.link}>
                Go to sections
                <ArrowRight aria-hidden="true" size={14} />
              </a>
            ) : null}
          </div>
        </section>

        {jsonOpen ? (
          <section
            id="draft-json"
            aria-label="JSON export"
            className={styles.json}
          >
            <div className={styles.jsonHead}>
              <span className={styles.jsonName}>
                <Code aria-hidden="true" size={16} />
                report-{draft.id}.json
              </span>
              <div className={styles.jsonButtons}>
                <button
                  type="button"
                  className={styles.jsonCopy}
                  disabled={!json}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(json)
                      .then(() => setCopied(true))
                      .catch(() => undefined);
                  }}
                >
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  className={styles.jsonDownload}
                  disabled={!exportQuery.data}
                  onClick={() => downloadReport(draft.id, exportQuery.data)}
                >
                  Download
                </button>
              </div>
            </div>
            {exportQuery.isError ? (
              <p role="alert" className={styles.jsonPre}>
                {messageOf(exportQuery.error)}
              </p>
            ) : exportQuery.isPending ? (
              <p role="status" className={styles.jsonPre}>
                Preparing the export…
              </p>
            ) : (
              <pre className={styles.jsonPre}>{json}</pre>
            )}
          </section>
        ) : null}

        <div className={styles.columns}>
          <div id="sections" className={styles.mainCol}>
            <section aria-labelledby="draft-sections" className={styles.card}>
              <div className={styles.cardHead}>
                <div className={styles.stack}>
                  <h2 id="draft-sections" className={styles.cardTitle}>
                    Report sections
                  </h2>
                  <span className={styles.cardSub}>
                    {isDraft ? "Required before submitting" : "As submitted"}
                  </span>
                </div>
                <div className={styles.progress}>
                  <div aria-hidden="true" className={styles.bar}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${(filledCount / fields.length) * 100}%`,
                      }}
                    />
                  </div>
                  <span className={styles.progressText}>
                    {filledCount} of {fields.length} filled
                  </span>
                </div>
              </div>
              <div className={styles.sections}>
                {fields.map(({ key, label }) => {
                  const look = SECTION_LOOK[key];
                  const Icon = look?.icon ?? FileText;
                  const text = sectionText(draft, key);
                  const empty = SECTION_EMPTY[key] ?? {
                    hint: "Add this section before you submit.",
                    add: `Add ${lower(label)}`,
                  };
                  return (
                    <article
                      key={key}
                      aria-labelledby={`section-${key}`}
                      className={styles.section}
                    >
                      <div className={styles.sectionHead}>
                        <h3
                          id={`section-${key}`}
                          className={styles.sectionTitle}
                        >
                          <span
                            aria-hidden="true"
                            className={cx(
                              styles.tile,
                              TONES[look?.tone ?? "iconPlum"],
                            )}
                          >
                            <Icon size={17} />
                          </span>
                          {label}
                        </h3>
                        <span className={text ? styles.pillDone : styles.pill}>
                          {text ? "Provided" : "Not provided"}
                        </span>
                      </div>
                      {text ? (
                        <p className={styles.filled}>{text}</p>
                      ) : (
                        <div className={styles.empty}>
                          <span className={styles.emptyText}>
                            {canEdit
                              ? `Nothing written yet. ${empty.hint}`
                              : "Nothing was written for this section."}
                          </span>
                          {canEdit ? (
                            <button
                              type="button"
                              className={styles.add}
                              aria-disabled={busy || undefined}
                              onClick={() => {
                                if (!busy) openEditor(key);
                              }}
                            >
                              <Plus
                                aria-hidden="true"
                                size={14}
                                strokeWidth={2.2}
                              />
                              {empty.add}
                            </button>
                          ) : null}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>

            <section aria-labelledby="draft-files" className={styles.card}>
              <div className={styles.cardHead}>
                <h2 id="draft-files" className={styles.cardTitle}>
                  Attachments
                </h2>
                <span className={styles.cardSub}>
                  {filesQuery.isPending
                    ? "Loading…"
                    : `${files.length} file${files.length === 1 ? "" : "s"}`}
                </span>
              </div>
              {filesQuery.isError ? (
                <p role="alert" className={styles.noticeError}>
                  Attachments could not be loaded. Refresh to try again.
                </p>
              ) : files.length === 0 ? (
                <div className={styles.fileRow}>
                  <span aria-hidden="true" className={styles.fileIcon}>
                    <Paperclip size={20} />
                  </span>
                  <div className={styles.fileText}>
                    <span className={styles.fileName}>
                      {filesQuery.isPending
                        ? "Checking attachments…"
                        : "No files attached"}
                    </span>
                    <span className={styles.fileSub}>
                      {canEdit
                        ? "Add supporting files from the editor."
                        : "None were attached."}
                    </span>
                  </div>
                </div>
              ) : (
                <ul className={styles.fileList}>
                  {files.map((file) => (
                    <li key={file.id} className={styles.fileRow}>
                      <span aria-hidden="true" className={styles.fileIcon}>
                        <Paperclip size={20} />
                      </span>
                      <div className={styles.fileText}>
                        <span className={styles.fileName}>{file.filename}</span>
                        <span className={styles.fileSub}>
                          {fileSize(file.sizeBytes)}
                          {file.state === "pending" ? " · Processing" : ""}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside aria-label="Report information" className={styles.side}>
            <section aria-labelledby="draft-summary" className={styles.card}>
              <h2 id="draft-summary" className={styles.cardTitle}>
                Summary
              </h2>
              <div className={styles.dateBox}>
                <div aria-hidden="true" className={styles.cal}>
                  <div className={styles.calMonth}>
                    {date(draft.periodStart, { month: "short" }).toUpperCase()}
                  </div>
                  <div className={styles.calDay}>
                    {Number(draft.periodStart.slice(8, 10))}
                  </div>
                </div>
                <div className={styles.fileText}>
                  <span className={styles.fileName}>
                    {periodText(draft.periodStart, draft.periodEnd, "short")}
                  </span>
                  <span className={styles.fileSub}>
                    {periodDays} day{periodDays === 1 ? "" : "s"} · Ethiopian
                    time (EAT)
                  </span>
                </div>
              </div>
              <dl className={styles.facts}>
                <div>
                  <dt>Type</dt>
                  <dd>{TYPE_LABELS[draft.type]}</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd className={styles.accent}>{status.label}</dd>
                </div>
                <div>
                  <dt>Author</dt>
                  <dd>You</dd>
                </div>
                {sentTo ? (
                  <div>
                    <dt>Sent to</dt>
                    <dd>{sentTo}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Department</dt>
                  <dd>{department ?? "None"}</dd>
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

            <section aria-labelledby="draft-progress" className={styles.card}>
              <h2 id="draft-progress" className={styles.cardTitle}>
                Review progress
              </h2>
              <ol className={styles.steps}>
                {steps.map((step, index) => (
                  <li key={step.name} className={styles.step}>
                    <div aria-hidden="true" className={styles.stepRail}>
                      <span
                        className={step.done ? styles.stepDot : styles.stepOpen}
                      />
                      {index < steps.length - 1 ? (
                        <span className={styles.stepLine} />
                      ) : null}
                    </div>
                    <div
                      className={styles.stepText}
                      aria-current={step.current ? "step" : undefined}
                    >
                      <span
                        className={
                          step.done ? styles.stepName : styles.stepNameOpen
                        }
                      >
                        {step.name}
                      </span>
                      <span className={styles.fileSub}>{step.sub}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            {reviews.length > 0 ? (
              <section aria-labelledby="draft-reviews" className={styles.card}>
                <h2 id="draft-reviews" className={styles.cardTitle}>
                  Review notes
                </h2>
                <ul className={styles.reviewList}>
                  {reviews.map((review) => (
                    <li key={review.id} className={styles.reviewItem}>
                      <span className={styles.fileName}>
                        {review.outcome === "REVIEWED"
                          ? "Approved"
                          : "Changes requested"}{" "}
                        · {reviewerName(review.reviewerId)}
                      </span>
                      <span className={styles.fileSub}>
                        {dayText(review.reviewedAt)}
                      </span>
                      {review.note?.trim() ? (
                        <p className={styles.reviewNote}>{review.note}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </aside>
        </div>
      </div>

      <Dialog
        open={editing !== null && canEdit}
        onOpenChange={(open) => {
          if (!open) draftRef.current?.requestClose();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className={reportDraftDialogClassName}
          // Unsaved work is never lost to a stray click or Escape: the form
          // stays open and shakes; it closes at once when nothing changed.
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            draftRef.current?.requestClose();
          }}
          onPointerDownOutside={(event) => {
            event.preventDefault();
            draftRef.current?.requestClose();
          }}
          onFocusOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {editing !== null ? (
            <ReportDraftForm
              ref={draftRef}
              initial={draft}
              busy={busy}
              canAttach={abilities.canAttach}
              today={today}
              titleAs={DialogTitle}
              leadAs={DialogDescription}
              focusSection={editing === "all" ? undefined : editing}
              error={
                notice?.kind === "error" && notice !== noticeAtOpen
                  ? notice.message
                  : null
              }
              consolidation={
                access.role === "ADMIN"
                  ? {
                      reports: (consolidatableQuery.data?.items ?? [])
                        .filter((item) => item.authorId !== access.userId)
                        .map((item) => ({
                          id: item.id,
                          title: item.title,
                          authorName: item.author
                            ? reportPersonName(item.author)
                            : "A manager",
                        })),
                    }
                  : undefined
              }
              onCancel={closeEditor}
              onSave={(values, attached) => {
                void save(values, attached).then((saved) => {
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
