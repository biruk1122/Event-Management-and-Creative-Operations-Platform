"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  ChevronRight,
  Clock,
  Code,
  Download,
  FileText,
  LoaderCircle,
  Lock,
  Paperclip,
  Pencil,
  Plus,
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
  useCurrentAccess,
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
  type ReportDraftFormHandle,
  SECTION_LOOK,
  type SectionKey,
} from "./report-draft-form";
import draftStyles from "./report-draft-form.module.css";
import styles from "./report-draft-details.module.css";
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

const TONES: Record<string, string | undefined> = {
  iconAmber: styles.toneAmber,
  iconBlue: styles.toneBlue,
  iconGreen: styles.toneGreen,
  iconPlum: styles.tonePlum,
};

const RING = 2 * Math.PI * 16;

function cx(...names: (string | false | null | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The report request failed. Try again.";
}

function date(ymd: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${ymd}T00:00:00.000Z`).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
}

function days(start: string, end: string): number {
  return (
    Math.round(
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}

/** "Thursday, December 3, 2026", or "Dec 1 – Dec 7, 2026" for a span. */
function periodText(start: string, end: string, month: "long" | "short") {
  if (start === end)
    return date(start, {
      weekday: "long",
      month,
      day: "numeric",
      year: "numeric",
    });
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${date(start, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  })} – ${date(end, { month: "short", day: "numeric", year: "numeric" })}`;
}

function joinWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** A narrative section's text, trimmed; empty when not written. */
function sectionText(report: ReportDetail, key: SectionKey): string {
  const value = report[key];
  return typeof value === "string" ? value.trim() : "";
}

function lower(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** The draft details page: checks the session, then loads the draft. */
export function ReportDraftDetailsScreen({ reportId }: { reportId: string }) {
  const access = useCurrentAccess();
  const next = encodeURIComponent(`/reports/${reportId}`);

  if (access.isPending)
    return (
      <Frame>
        <p role="status">Checking report permissions…</p>
      </Frame>
    );
  if (access.isError)
    return (
      <Frame>
        <State title="We couldn't check your permissions" alert>
          <p className={styles.stateText}>{access.error.message}</p>
          <button
            type="button"
            className={styles.ghost}
            onClick={() => void access.refetch()}
          >
            Check permissions again
          </button>
        </State>
      </Frame>
    );
  if (access.data === null)
    return (
      <Frame>
        <State title="Your session expired" alert>
          <p className={styles.stateText}>Sign in to open this report.</p>
          <Link href={`/login?next=${next}`} className={styles.ghost}>
            Sign in
          </Link>
        </State>
      </Frame>
    );
  if (!reportAbilities(access.data).canRead)
    return (
      <Frame>
        <State title="You do not have access to reports" alert />
      </Frame>
    );
  return (
    <ReportDraftDetails
      key={reportKeys(access.data).all.join(":")}
      access={access.data}
      reportId={reportId}
    />
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className={cx(draftStyles.root, styles.page)}>
      <div className={styles.inner}>{children}</div>
    </div>
  );
}

function State({
  title,
  alert = false,
  children,
}: {
  title: string;
  alert?: boolean;
  children?: ReactNode;
}) {
  return (
    <section role={alert ? "alert" : undefined} className={styles.state}>
      <h1 className={styles.stateTitle}>{title}</h1>
      {children}
    </section>
  );
}

export function ReportDraftDetails({
  access,
  reportId,
}: {
  access: CurrentAccess;
  reportId: string;
}) {
  const router = useRouter();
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
  const leaving = useRef(false);

  const detailQuery = useQuery({
    queryKey: keys.detail(reportId),
    queryFn: ({ signal }) => getReport(reportId, signal),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const report = detailQuery.data;
  const isMyDraft =
    report?.status === "DRAFT" && report.authorId === access.userId;
  const filesQuery = useQuery({
    queryKey: keys.files(reportId),
    queryFn: ({ signal }) => listReportFiles(reportId, signal),
    enabled: isMyDraft,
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
    enabled: access.role === "ADMIN" && isMyDraft && editing !== null,
    retry: false,
  });
  const exportQuery = useQuery({
    queryKey: [...keys.all, "export", reportId],
    queryFn: () => exportReport(reportId),
    enabled: jsonOpen && isMyDraft,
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

  // Only the author's draft opens here; any other report the caller may
  // read opens on the Reports page, as before.
  useEffect(() => {
    if (!report || leaving.current) return;
    if (report.status !== "DRAFT" || report.authorId !== access.userId) {
      leaving.current = true;
      router.replace(`/reports?report=${encodeURIComponent(report.id)}`);
    }
  }, [report, access.userId, router]);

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
        <Crumbs current={unavailable ? "Report unavailable" : "Report"} />
        {unavailable ? (
          <State title="This report isn't available" alert>
            <p className={styles.stateText}>
              It may have been removed, or it belongs to someone else. Drafts
              are visible only to their author.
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

  if (!isMyDraft)
    return (
      <Frame>
        <p role="status">Opening report…</p>
      </Frame>
    );

  const draft: ReportDetail = detailQuery.data;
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
  const canEdit = abilities.canCreate;
  const files = filesQuery.data ?? [];
  const department = !draft.departmentId
    ? null
    : access.department?.id === draft.departmentId
      ? access.department.name
      : "Your department";
  const periodDays = days(draft.periodStart, draft.periodEnd);
  const reviewCount = draft.reviews.length;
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
      // Submitted reports live on the Reports page, opened on this one.
      leaving.current = true;
      router.replace(`/reports?report=${encodeURIComponent(draft.id)}`);
    } catch (error) {
      setNotice({ kind: "error", message: messageOf(error) });
    } finally {
      requestInFlight.current = false;
    }
  }

  const readiness = !complete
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
    <div className={cx(draftStyles.root, styles.page)}>
      <div className={styles.inner} aria-busy={busy}>
        <div className={styles.topBar}>
          <Crumbs current={draft.title} />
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
          <div className={styles.heroBar} />
          <div className={styles.heroBody}>
            <div className={styles.heroMain}>
              <div className={styles.chips}>
                <span className={styles.chip}>
                  <span aria-hidden="true" className={styles.dot} />
                  {STATUS_LABELS[draft.status]}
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
                  <Pencil aria-hidden="true" size={17} />
                  Continue editing
                </button>
              ) : null}
              {abilities.canSubmit && complete && choice.needsRecipient ? (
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
              {abilities.canSubmit ? (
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
              <div className={styles.readyText}>
                <span className={styles.readyHead}>{readiness.head}</span>
                <span className={styles.readySub}>{readiness.sub}</span>
              </div>
            </div>
            {!complete ? (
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
                    Required before submitting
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
                            Nothing written yet. {empty.hint}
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
                      Add supporting files from the editor.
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
                  <dd className={styles.accent}>
                    {STATUS_LABELS[draft.status]}
                  </dd>
                </div>
                <div>
                  <dt>Author</dt>
                  <dd>You</dd>
                </div>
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
                <li className={styles.step}>
                  <div aria-hidden="true" className={styles.stepRail}>
                    <span className={styles.stepDot} />
                    <span className={styles.stepLine} />
                  </div>
                  <div className={styles.stepText} aria-current="step">
                    <span className={styles.stepName}>Draft</span>
                    <span className={styles.fileSub}>
                      You&apos;re here · saved privately
                    </span>
                  </div>
                </li>
                <li className={styles.step}>
                  <div aria-hidden="true" className={styles.stepRail}>
                    <span className={styles.stepOpen} />
                    <span className={styles.stepLine} />
                  </div>
                  <div className={styles.stepText}>
                    <span className={styles.stepNameOpen}>Submitted</span>
                    <span className={styles.fileSub}>Sent to a reviewer</span>
                  </div>
                </li>
                <li className={styles.step}>
                  <div aria-hidden="true" className={styles.stepRail}>
                    <span className={styles.stepOpen} />
                  </div>
                  <div className={styles.stepText}>
                    <span className={styles.stepNameOpen}>Reviewed</span>
                    <span className={styles.fileSub}>
                      {reviewCount === 0
                        ? "No reviews yet"
                        : `${reviewCount} earlier review${reviewCount === 1 ? "" : "s"}`}
                    </span>
                  </div>
                </li>
              </ol>
            </section>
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

function Crumbs({ current }: { current: string }) {
  return (
    <nav aria-label="Breadcrumb" className={styles.crumbs}>
      <Link href="/reports">Reports</Link>
      <ChevronRight aria-hidden="true" size={14} />
      <span aria-current="page" className={styles.crumbCurrent}>
        {current}
      </span>
    </nav>
  );
}
