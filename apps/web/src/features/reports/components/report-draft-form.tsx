"use client";

import {
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ElementType,
  type FormEvent,
  type Ref,
} from "react";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronRight,
  CircleAlert,
  Crosshair,
  Info,
  Lightbulb,
  LoaderCircle,
  Save,
  Trophy,
  TriangleAlert,
  Upload,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

import { ReportCampaignField } from "./report-campaign-field";
import styles from "./report-draft-form.module.css";
import { todayInAppZone } from "../lib/reports-dashboard";
import {
  NARRATIVE_FIELDS,
  TYPE_LABELS,
  type CreateReport,
  type ReportDetail,
  type ReportType,
} from "../lib/report-presentation";

export interface WorkspaceChoice {
  id: string;
  name: string;
}

/** Lets the modal ask the form to close: a form with unsaved changes asks
 * the person to confirm first. */
export interface ReportDraftFormHandle {
  requestClose: () => void;
}

interface ReportDraftFormProps {
  initial?: ReportDetail | null;
  busy?: boolean;
  canAttach?: boolean;
  /** Admin only: reviewed manager reports that can be folded into this one. */
  consolidation?:
    | { reports: readonly { id: string; title: string; authorName: string }[] }
    | undefined;
  /** The last save's failure, shown inside the form. */
  error?: string | null | undefined;
  /** The default start date of a new report; today in EAT otherwise. */
  today?: string;
  /** The modal's accessible title and description elements. */
  titleAs?: ElementType;
  leadAs?: ElementType;
  ref?: Ref<ReportDraftFormHandle>;
  /** Opens with this section's text box focused instead of the title. */
  focusSection?: SectionKey | undefined;
  onCancel: () => void;
  onSave: (values: CreateReport, files: readonly File[]) => void;
}

const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;
const TITLE_MAX = 200;
const RING = 213.63;

/** New reports are Daily, Weekly or Monthly. A draft of another, older type
 * keeps its own type when it is edited. */
const CREATE_TYPES: readonly ReportType[] = ["DAILY", "WEEKLY", "MONTHLY"];

const TYPE_HINTS: Record<ReportType, string> = {
  DAILY: "One day",
  WEEKLY: "Seven days",
  MONTHLY: "Whole calendar month",
  POST_EVENT: "After an event",
  CAMPAIGN_COMPLETION: "A whole campaign",
};

export type SectionKey = (typeof NARRATIVE_FIELDS)[ReportType][number]["key"];

export const SECTION_LOOK: Partial<
  Record<SectionKey, { icon: LucideIcon; tone: string; placeholder: string }>
> = {
  problemsEncountered: {
    icon: TriangleAlert,
    tone: "iconAmber",
    placeholder:
      "What slowed you down or got in the way? Note blockers, risks and anything you need help with.",
  },
  challenges: {
    icon: TriangleAlert,
    tone: "iconAmber",
    placeholder:
      "What got in the way? Note blockers, risks and anything that still needs help.",
  },
  nextDayPlan: {
    icon: ArrowRight,
    tone: "iconBlue",
    placeholder:
      "What will you focus on next? List priorities, owners and anything waiting on others.",
  },
  nextWeekPlan: {
    icon: ArrowRight,
    tone: "iconBlue",
    placeholder:
      "What will you focus on next week? List priorities, owners and anything waiting on others.",
  },
  recommendations: {
    icon: ArrowRight,
    tone: "iconBlue",
    placeholder: "What should be done differently or repeated next time?",
  },
  majorAchievements: {
    icon: Trophy,
    tone: "iconGreen",
    placeholder: "What was delivered? Name results, numbers and milestones.",
  },
  departmentActivities: {
    icon: Activity,
    tone: "iconPlum",
    placeholder: "What did the department work on during this period?",
  },
  departmentPerformance: {
    icon: ChartColumn,
    tone: "iconBlue",
    placeholder: "How did the department perform against its plans?",
  },
  employeePerformance: {
    icon: Users,
    tone: "iconPlum",
    placeholder: "Who stood out, and where does the team need support?",
  },
  lessonsLearned: {
    icon: Lightbulb,
    tone: "iconPlum",
    placeholder: "What did you learn that the next team should know?",
  },
};

type FieldName =
  "title" | "description" | "start" | "end" | "month" | "campaign";

function lastDayOfMonth(month: string): string {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, value!, 0)).toISOString().slice(0, 10);
}

function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function validDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
}

function formatDate(ymd: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${ymd}T00:00:00.000Z`).toLocaleDateString("en-US", {
    ...options,
    timeZone: "UTC",
  });
}

function words(value: string): number {
  const text = value.trim();
  return text ? text.split(/\s+/).length : 0;
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

function checkLabel(label: string): string {
  const lower = label.charAt(0).toLowerCase() + label.slice(1);
  return /plan$/i.test(label) ? `Write ${lower}` : `Describe ${lower}`;
}

export function ReportDraftForm({
  initial,
  busy = false,
  canAttach = false,
  consolidation,
  error,
  today: todayProp,
  titleAs: TitleTag = "h2",
  leadAs: LeadTag = "p",
  focusSection,
  ref,
  onCancel,
  onSave,
}: ReportDraftFormProps) {
  const prefix = useId();
  const id = (name: string) => `${prefix}-${name}`;
  const titleRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [today] = useState(() => todayProp ?? todayInAppZone());

  const editing = Boolean(initial);
  const typeOptions =
    initial && !CREATE_TYPES.includes(initial.type)
      ? [...CREATE_TYPES, initial.type]
      : CREATE_TYPES;
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [type, setType] = useState<ReportType>(initial?.type ?? "DAILY");
  const [start, setStart] = useState(initial?.periodStart ?? today);
  const [end, setEnd] = useState(initial?.periodEnd ?? today);
  const [month, setMonth] = useState(
    (initial?.periodStart ?? today).slice(0, 7),
  );
  // The form no longer links workspaces; an edited draft keeps its links.
  const [workspaceIds] = useState<string[]>(
    initial?.type === "CAMPAIGN_COMPLETION"
      ? []
      : (initial?.workspaceIds ?? []),
  );
  // EVE-234: a completion report links exactly one campaign workspace.
  const [campaignWorkspaceId, setCampaignWorkspaceId] = useState<string>(
    initial?.type === "CAMPAIGN_COMPLETION"
      ? (initial.workspaceIds[0] ?? "")
      : "",
  );
  const [sourceReportIds, setSourceReportIds] = useState<string[]>(
    initial?.sources.map((source) => source.id) ?? [],
  );
  const [files, setFiles] = useState<File[]>([]);
  const [attachmentWarning, setAttachmentWarning] = useState<string | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const [sections, setSections] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.values(NARRATIVE_FIELDS)
        .flat()
        .map(({ key }) => [key, String(initial?.[key] ?? "")]),
    ),
  );
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [confirming, setConfirming] = useState(false);
  const [baseline] = useState(() => snapshot());

  const completion = type === "CAMPAIGN_COMPLETION";
  const monthly = type === "MONTHLY";
  const freeEnd = type === "POST_EVENT" || completion;
  const fields = NARRATIVE_FIELDS[type];

  const period = useMemo(() => {
    if (monthly) {
      if (!/^\d{4}-\d{2}$/.test(month)) return null;
      return { start: `${month}-01`, end: lastDayOfMonth(month) };
    }
    if (!validDate(start)) return null;
    if (type === "DAILY") return { start, end: start };
    if (type === "WEEKLY") return { start, end: addDays(start, 6) };
    return { start, end };
  }, [monthly, month, start, end, type]);

  function snapshot() {
    return JSON.stringify([
      title,
      description,
      type,
      start,
      end,
      month,
      workspaceIds,
      campaignWorkspaceId,
      sourceReportIds,
      sections,
    ]);
  }
  const dirty = files.length > 0 || snapshot() !== baseline;

  useEffect(() => {
    const section = focusSection
      ? document.getElementById(id(focusSection))
      : null;
    if (section) section.focus();
    else titleRef.current?.focus();
    // Only where the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);

  function requestClose() {
    if (busy) return;
    if (dirty) setConfirming(true);
    else onCancel();
  }
  useImperativeHandle(ref, () => ({ requestClose }));

  function validate(): Partial<Record<FieldName, string>> {
    const found: Partial<Record<FieldName, string>> = {};
    if (!title.trim()) found.title = "Give the report a title.";
    if (!description.trim())
      found.description = "Add a short description of this report.";
    if (monthly) {
      if (!period) found.month = "Choose the month this report covers.";
    } else if (!validDate(start)) {
      found.start = "Choose when this report starts.";
    }
    if (freeEnd && validDate(start)) {
      if (!validDate(end)) found.end = "Choose when this report ends.";
      else if (end < start)
        found.end = "The period can't end before it starts.";
    }
    if (completion && !campaignWorkspaceId)
      found.campaign = "Choose the campaign this report closes out.";
    return found;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const found = validate();
    setErrors(found);
    const first = (
      ["title", "description", "month", "start", "end", "campaign"] as const
    )
      .filter((name) => found[name])
      .at(0);
    if (first || !period) {
      if (first) document.getElementById(id(first))?.focus();
      return;
    }
    const filled = Object.fromEntries(
      fields
        .map(({ key }) => [key, (sections[key] ?? "").trim()] as const)
        .filter(([, value]) => value.length > 0),
    );
    onSave(
      {
        title: title.trim(),
        type,
        description: description.trim(),
        periodStart: period.start,
        periodEnd: period.end,
        workspaceIds: completion
          ? campaignWorkspaceId
            ? [campaignWorkspaceId]
            : []
          : workspaceIds,
        ...(consolidation ? { sourceReportIds } : {}),
        ...filled,
      },
      files,
    );
  }

  function clearError(name: FieldName) {
    if (!errors[name]) return;
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function changeType(next: ReportType) {
    setType(next);
    setConfirming(false);
    if (next === "MONTHLY" && validDate(start)) setMonth(start.slice(0, 7));
    if (type === "MONTHLY" && period) setStart(period.start);
    setErrors({});
  }

  function addFiles(selected: readonly File[]) {
    const next: File[] = [];
    const rejected: string[] = [];
    for (const file of selected) {
      if (file.size > MAX_ATTACHMENT_BYTES) rejected.push(file.name);
      else next.push(file);
    }
    setAttachmentWarning(
      rejected.length > 0
        ? `${rejected.join(", ")} ${rejected.length > 1 ? "are" : "is"} over 100 MB and was not added.`
        : null,
    );
    if (next.length > 0) setFiles((current) => [...current, ...next]);
  }

  // The sidebar's checklist mirrors what submission will require.
  const filledCount = fields.filter(({ key }) => sections[key]?.trim()).length;
  const checks = [
    { label: "Give it a title", done: Boolean(title.trim()) },
    { label: "Add a description", done: Boolean(description.trim()) },
    {
      label: "Set the reporting period",
      done: period !== null && (!freeEnd || (validDate(end) && end >= start)),
    },
    ...(completion
      ? [{ label: "Choose the campaign", done: Boolean(campaignWorkspaceId) }]
      : []),
    ...fields.map(({ key, label }) => ({
      label: checkLabel(label),
      done: Boolean(sections[key]?.trim()),
    })),
  ];
  const doneCount = checks.filter((check) => check.done).length;
  const percent = Math.round((doneCount / checks.length) * 100);
  const left = checks.length - doneCount;

  const days = period
    ? Math.round(
        (Date.parse(`${period.end}T00:00:00Z`) -
          Date.parse(`${period.start}T00:00:00Z`)) /
          86_400_000,
      ) + 1
    : 0;
  const periodValid = period !== null && days >= 1;
  const periodRange = !periodValid
    ? "No period selected"
    : days === 1
      ? formatDate(period.start, {
          weekday: "long",
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : `${formatDate(period.start, { month: "short", day: "numeric" })} – ${formatDate(period.end, { month: "short", day: "numeric", year: "numeric" })}`;
  const periodShort = !periodValid
    ? "—"
    : days === 1
      ? formatDate(period.start, { month: "short", day: "numeric" })
      : `${formatDate(period.start, { month: "short", day: "numeric" })} – ${formatDate(period.end, { month: "short", day: "numeric" })}`;

  const errorList = Object.values(errors);
  let step = 2;
  const nextStep = () => ++step;

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label="Report draft"
      aria-busy={busy}
      className={styles.inner}
    >
      <div className={styles.topBar}>
        <nav aria-label="Breadcrumb">
          <ol className={styles.crumbs}>
            <li>
              <button
                type="button"
                className={styles.crumbLink}
                onClick={requestClose}
              >
                Reports
              </button>
              <ChevronRight aria-hidden="true" size={14} />
            </li>
            <li className={styles.crumbHere} aria-current="page">
              {editing ? "Edit draft" : "New draft"}
            </li>
          </ol>
        </nav>
        <div className={styles.topRight}>
          {dirty ? (
            <span className={styles.unsaved}>
              <span aria-hidden="true" className={styles.unsavedDot} />
              Unsaved changes
            </span>
          ) : null}
          <span className={styles.badge}>Draft</span>
          <button
            type="button"
            className={styles.close}
            aria-label="Close"
            onClick={requestClose}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>
      </div>

      <div className={styles.heading}>
        <TitleTag className={styles.title}>
          {editing ? "Edit report draft" : "New report draft"}
        </TitleTag>
        <LeadTag className={styles.lead}>
          Capture your work in your own words. Saving a draft keeps it private —
          it isn&apos;t submitted for review until you choose to.
        </LeadTag>
      </div>

      <div className={styles.columns}>
        <div className={styles.main}>
          {error ? (
            <div role="alert" className={styles.alert}>
              <CircleAlert aria-hidden="true" size={18} />
              <span>
                <strong>The draft was not saved.</strong> {error}
              </span>
            </div>
          ) : null}
          {errorList.length > 0 ? (
            <div role="alert" className={styles.alert}>
              <CircleAlert aria-hidden="true" size={18} />
              <span>
                <strong>Check the highlighted fields.</strong>
                <ul className={styles.alertList}>
                  {errorList.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </span>
            </div>
          ) : null}

          <section aria-labelledby={id("details")} className={styles.section}>
            <SectionHead
              step={1}
              titleId={id("details")}
              title="Report details"
              sub="What this report is and the period it covers"
            />

            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <label htmlFor={id("title")} className={styles.label}>
                  Title
                </label>
                <span className={styles.counter} aria-hidden="true">
                  {title.length} / {TITLE_MAX}
                </span>
              </div>
              <input
                ref={titleRef}
                id={id("title")}
                name="title"
                className={styles.input}
                value={title}
                maxLength={TITLE_MAX}
                placeholder="e.g. Production shoot — day 3 wrap-up"
                readOnly={busy}
                aria-invalid={errors.title ? true : undefined}
                aria-describedby={errors.title ? id("title-error") : undefined}
                onChange={(event) => {
                  setTitle(event.target.value);
                  clearError("title");
                }}
              />
              <FieldError id={id("title-error")} message={errors.title} />
            </div>

            <div className={styles.field}>
              <label htmlFor={id("description")} className={styles.label}>
                Description
              </label>
              <textarea
                id={id("description")}
                name="description"
                className={styles.textarea}
                rows={3}
                maxLength={5000}
                value={description}
                readOnly={busy}
                placeholder="A quick summary of this report, independent of the sections below."
                aria-invalid={errors.description ? true : undefined}
                aria-describedby={
                  errors.description ? id("description-error") : undefined
                }
                onChange={(event) => {
                  setDescription(event.target.value);
                  clearError("description");
                }}
              />
              <FieldError
                id={id("description-error")}
                message={errors.description}
              />
            </div>

            <fieldset className={styles.typeGroup} disabled={busy}>
              <legend className={styles.label}>Report type</legend>
              <div className={styles.types}>
                {typeOptions.map((value) => (
                  <label key={value} className={styles.typeOption}>
                    <input
                      type="radio"
                      name="type"
                      value={value}
                      className={styles.typeInput}
                      checked={type === value}
                      onChange={() => changeType(value)}
                    />
                    <span aria-hidden="true" className={styles.radio} />
                    <span className={styles.typeText}>
                      <span className={styles.typeLabel}>
                        {TYPE_LABELS[value]}
                      </span>
                      <span className={styles.typeSub}>
                        {TYPE_HINTS[value]}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {completion ? (
              <ReportCampaignField
                id={id("campaign")}
                value={campaignWorkspaceId}
                disabled={busy}
                error={errors.campaign}
                classes={{
                  field: styles.field,
                  label: styles.label,
                  select: styles.select,
                  hint: styles.hint,
                  error: styles.fieldError,
                }}
                onChange={(value) => {
                  setCampaignWorkspaceId(value);
                  clearError("campaign");
                }}
              />
            ) : null}

            <div className={styles.periodGrid}>
              <div className={styles.field}>
                {monthly ? (
                  <>
                    <label htmlFor={id("month")} className={styles.label}>
                      Month (EAT)
                    </label>
                    <input
                      id={id("month")}
                      type="month"
                      className={styles.input}
                      value={month}
                      readOnly={busy}
                      placeholder="YYYY-MM"
                      aria-invalid={errors.month ? true : undefined}
                      aria-describedby={
                        errors.month ? id("month-error") : undefined
                      }
                      onChange={(event) => {
                        setMonth(event.target.value);
                        clearError("month");
                      }}
                    />
                    <FieldError id={id("month-error")} message={errors.month} />
                  </>
                ) : (
                  <>
                    <label htmlFor={id("start")} className={styles.label}>
                      Period start (EAT)
                    </label>
                    <input
                      id={id("start")}
                      name="periodStart"
                      type="date"
                      className={styles.input}
                      value={start}
                      readOnly={busy}
                      aria-invalid={errors.start ? true : undefined}
                      aria-describedby={
                        errors.start ? id("start-error") : undefined
                      }
                      onChange={(event) => {
                        setStart(event.target.value);
                        clearError("start");
                      }}
                    />
                    <FieldError id={id("start-error")} message={errors.start} />
                  </>
                )}
              </div>
              <div className={styles.field}>
                {freeEnd ? (
                  <>
                    <label htmlFor={id("end")} className={styles.label}>
                      Period end (EAT)
                    </label>
                    <input
                      id={id("end")}
                      name="periodEnd"
                      type="date"
                      className={styles.input}
                      value={end}
                      min={validDate(start) ? start : undefined}
                      readOnly={busy}
                      aria-invalid={errors.end ? true : undefined}
                      aria-describedby={
                        errors.end ? id("end-error") : undefined
                      }
                      onChange={(event) => {
                        setEnd(event.target.value);
                        clearError("end");
                      }}
                    />
                    <FieldError id={id("end-error")} message={errors.end} />
                  </>
                ) : (
                  <>
                    <span id={id("end-label")} className={styles.label}>
                      Period end (EAT)
                    </span>
                    <output
                      aria-labelledby={id("end-label")}
                      className={styles.auto}
                    >
                      <span>
                        {period
                          ? formatDate(period.end, {
                              weekday: "short",
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })
                          : "Pick a start date"}
                      </span>
                      <span className={styles.autoTag}>
                        <Crosshair aria-hidden="true" size={13} />
                        Auto
                      </span>
                    </output>
                  </>
                )}
              </div>
            </div>

            <div className={styles.periodCard}>
              <span aria-hidden="true" className={styles.periodIcon}>
                <CalendarDays size={18} />
              </span>
              <div className={styles.periodText}>
                <span className={styles.periodRange}>{periodRange}</span>
                <span className={styles.periodNote}>
                  {periodValid
                    ? `${days === 1 ? "1 day" : `${days} days`} · Ethiopian time (EAT)`
                    : "Choose when this report starts"}
                </span>
              </div>
            </div>
          </section>

          <section aria-labelledby={id("narrative")} className={styles.section}>
            <div className={styles.sectionHead}>
              <SectionHead
                step={2}
                titleId={id("narrative")}
                title="Your work narrative"
                sub="Can stay blank in a draft — complete before submitting"
              />
              <div className={styles.progress}>
                <div aria-hidden="true" className={styles.progressTrack}>
                  <div
                    className={styles.progressFill}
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
            <div className={styles.narrative}>
              {fields.map(({ key, label }) => {
                const look = SECTION_LOOK[key] ?? {
                  icon: Info,
                  tone: "iconPlum",
                  placeholder: "",
                };
                const Icon = look.icon;
                const value = sections[key] ?? "";
                const filled = value.trim().length > 0;
                return (
                  <div key={key} className={styles.card}>
                    <div className={styles.cardHead}>
                      <label htmlFor={id(key)} className={styles.cardLabel}>
                        <span
                          aria-hidden="true"
                          className={`${styles.cardIcon} ${styles[look.tone]}`}
                        >
                          <Icon size={15} />
                        </span>
                        {label}
                      </label>
                      <span
                        className={
                          filled ? styles.pillFilled : styles.pillEmpty
                        }
                      >
                        {filled ? "Filled" : "Empty"}
                      </span>
                    </div>
                    <textarea
                      id={id(key)}
                      name={key}
                      className={styles.textarea}
                      rows={6}
                      maxLength={5000}
                      value={value}
                      readOnly={busy}
                      placeholder={look.placeholder}
                      onChange={(event) =>
                        setSections((current) => ({
                          ...current,
                          [key]: event.target.value,
                        }))
                      }
                    />
                    <span className={styles.words}>{words(value)} words</span>
                  </div>
                );
              })}
            </div>
          </section>

          {consolidation ? (
            <section
              aria-labelledby={id("consolidate")}
              className={styles.section}
            >
              <SectionHead
                step={nextStep()}
                titleId={id("consolidate")}
                title="Consolidate department reports"
                sub="Fold reviewed Department Manager reports into this one"
              />
              {consolidation.reports.length === 0 ? (
                <p className={styles.note}>
                  No reviewed Department Manager reports are available to
                  consolidate yet.
                </p>
              ) : (
                <ul className={styles.choices}>
                  {consolidation.reports.map((report) => (
                    <li key={report.id}>
                      <label className={styles.choice}>
                        <input
                          type="checkbox"
                          checked={sourceReportIds.includes(report.id)}
                          disabled={busy}
                          onChange={(event) =>
                            setSourceReportIds((current) =>
                              event.target.checked
                                ? [...current, report.id]
                                : current.filter((item) => item !== report.id),
                            )
                          }
                        />
                        <span>
                          {report.title}
                          <span className={styles.choiceSub}>
                            {" "}
                            · {report.authorName}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {canAttach ? (
            <section
              aria-labelledby={id("attachments")}
              className={styles.section}
            >
              <SectionHead
                step={nextStep()}
                titleId={id("attachments")}
                title="Attachments"
                sub="Files upload when you save the draft"
              />
              <input
                ref={fileRef}
                type="file"
                multiple
                aria-label="Add attachments"
                disabled={busy}
                accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.txt"
                className={styles.hiddenInput}
                tabIndex={-1}
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  addFiles(picked);
                }}
              />
              <div
                className={`${styles.drop} ${dragging ? styles.dropActive : ""}`}
                onDragEnter={(event) => {
                  event.preventDefault();
                  if (!busy) setDragging(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!busy && !dragging) setDragging(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  setDragging(false);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  if (!busy) addFiles(Array.from(event.dataTransfer.files));
                }}
              >
                <span aria-hidden="true" className={styles.dropIcon}>
                  <Upload size={24} />
                </span>
                <div className={styles.dropText}>
                  {dragging ? (
                    <span className={styles.dropTitle}>Drop to attach</span>
                  ) : (
                    <span className={styles.dropTitle}>
                      Drag files here, or{" "}
                      <button
                        type="button"
                        className={styles.browse}
                        aria-disabled={busy || undefined}
                        onClick={() => {
                          if (!busy) fileRef.current?.click();
                        }}
                      >
                        browse
                      </button>
                    </span>
                  )}
                  <span className={styles.hint}>
                    PDF, Word, Excel, PNG, JPG, WEBP, GIF or text · up to 100 MB
                    each
                  </span>
                </div>
              </div>
              {attachmentWarning ? (
                <p role="alert" className={styles.alert}>
                  {attachmentWarning}
                </p>
              ) : null}
              {files.length > 0 ? (
                <ul className={styles.files} aria-label="Files to upload">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`} className={styles.file}>
                      <span aria-hidden="true" className={styles.fileExt}>
                        {(file.name.includes(".")
                          ? (file.name.split(".").pop() ?? "")
                          : "file"
                        )
                          .toUpperCase()
                          .slice(0, 4)}
                      </span>
                      <span className={styles.fileText}>
                        <span data-file-name className={styles.fileName}>
                          {file.name}
                        </span>
                        <span className={styles.fileMeta}>
                          {fileSize(file.size)} · Ready to upload
                        </span>
                      </span>
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={`Remove ${file.name}`}
                        disabled={busy}
                        onClick={() =>
                          setFiles((current) =>
                            current.filter((_, i) => i !== index),
                          )
                        }
                      >
                        <X aria-hidden="true" size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          <div className={styles.actions}>
            {confirming ? (
              <>
                <span role="alert" className={styles.confirmText}>
                  {editing
                    ? "Discard your changes? Everything you've changed will be lost."
                    : "Discard this draft? Everything you've entered will be cleared."}
                </span>
                <div className={styles.buttons}>
                  <button
                    ref={keepRef}
                    type="button"
                    className={styles.ghost}
                    onClick={() => setConfirming(false)}
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    className={styles.danger}
                    onClick={onCancel}
                  >
                    Discard
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className={styles.actionsNote}>
                  <Info aria-hidden="true" size={14} />
                  Saving doesn&apos;t submit for review
                </span>
                <div className={styles.buttons}>
                  <button
                    type="button"
                    className={styles.ghost}
                    aria-disabled={busy || undefined}
                    onClick={requestClose}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={styles.primary}
                    aria-disabled={busy || undefined}
                  >
                    {busy ? (
                      <LoaderCircle
                        aria-hidden="true"
                        size={16}
                        className={styles.spinner}
                      />
                    ) : (
                      <Save aria-hidden="true" size={16} />
                    )}
                    {busy ? "Saving…" : "Save draft"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <aside aria-label="Draft progress" className={styles.aside}>
          <div className={styles.panel}>
            <div className={styles.ready}>
              <svg
                role="img"
                aria-label={`${percent} percent ready`}
                width="76"
                height="76"
                viewBox="0 0 80 80"
                className={styles.ring}
              >
                <circle
                  cx="40"
                  cy="40"
                  r="34"
                  fill="none"
                  strokeWidth="8"
                  className={styles.ringTrack}
                />
                <circle
                  cx="40"
                  cy="40"
                  r="34"
                  fill="none"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={`${((RING * percent) / 100).toFixed(2)} ${RING}`}
                  transform="rotate(-90 40 40)"
                  className={styles.ringValue}
                />
                <text
                  x="40"
                  y="46"
                  textAnchor="middle"
                  fontSize="18"
                  fontWeight="600"
                  className={styles.ringText}
                >
                  {percent}%
                </text>
              </svg>
              <div className={styles.readyText}>
                <p className={styles.readyTitle}>
                  {percent === 100
                    ? "Ready to submit"
                    : percent === 0
                      ? "Just getting started"
                      : "Draft in progress"}
                </p>
                <span className={styles.readyNote}>
                  {percent === 100
                    ? "Everything reviewers need is here."
                    : `${left} step${left === 1 ? "" : "s"} left before you can submit.`}
                </span>
              </div>
            </div>
            <ul className={styles.checks}>
              {checks.map((check) => (
                <li key={check.label} className={styles.check}>
                  {check.done ? (
                    <span aria-hidden="true" className={styles.checkDone}>
                      <Check size={12} strokeWidth={3} />
                    </span>
                  ) : (
                    <span aria-hidden="true" className={styles.checkTodo} />
                  )}
                  <span
                    className={check.done ? styles.checkLabelDone : undefined}
                  >
                    {check.label}
                    <span className={styles.srOnly}>
                      {check.done ? " (done)" : " (to do)"}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <div aria-hidden="true" className={styles.divider} />
            <dl className={styles.facts}>
              <div className={styles.fact}>
                <dt>Type</dt>
                <dd>{TYPE_LABELS[type]}</dd>
              </div>
              <div className={styles.fact}>
                <dt>Period</dt>
                <dd>{periodShort}</dd>
              </div>
              <div className={styles.fact}>
                <dt>Attachments</dt>
                <dd>
                  {files.length
                    ? `${files.length} file${files.length === 1 ? "" : "s"}`
                    : "None"}
                </dd>
              </div>
              <div className={styles.fact}>
                <dt>Time zone</dt>
                <dd>EAT (UTC+3)</dd>
              </div>
            </dl>
          </div>
          <div className={styles.tip}>
            <span className={styles.tipHead}>
              <Lightbulb aria-hidden="true" size={16} />
              Writing tip
            </span>
            <p className={styles.tipText}>
              Be specific: name the task, what blocked it and what you&apos;ll
              do next. Reviewers act faster on concrete details.
            </p>
          </div>
        </aside>
      </div>
    </form>
  );
}

function SectionHead({
  step,
  titleId,
  title,
  sub,
}: {
  step: number;
  titleId: string;
  title: string;
  sub: string;
}) {
  return (
    <div className={styles.sectionTitleRow}>
      <span aria-hidden="true" className={styles.step}>
        {step}
      </span>
      <div className={styles.sectionTitles}>
        <h3 id={titleId} className={styles.sectionTitle}>
          {title}
        </h3>
        <span className={styles.sectionSub}>{sub}</span>
      </div>
    </div>
  );
}

function FieldError({
  id,
  message,
}: {
  id: string;
  message: string | undefined;
}) {
  return message ? (
    <p id={id} className={styles.fieldError}>
      {message}
    </p>
  ) : null;
}
