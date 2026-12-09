"use client";

import {
  useId,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  CirclePlus,
  Clock3,
  Megaphone,
  SquareCheckBig,
  Star,
  Upload,
  UserPlus,
  X,
} from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
} from "../lib/task-attachments";
import {
  clearTaskDraft,
  readTaskDraft,
  writeTaskDraft,
  type TaskCreateDraft,
} from "../lib/task-create-draft";
import { formatTaskDate, personInitials } from "../lib/task-list-view";
import {
  TASK_PRIORITY_LABELS,
  TASK_TYPES,
  personName,
  taskTypeLabel,
  type Task,
  type TaskPerson,
  type TaskPriority,
  type TaskType,
} from "../lib/tasks-types";

import styles from "./create-task-dialog.module.css";

const ASSIGNABLE_ROLE_LABELS: Record<AssignablePerson["role"], string> = {
  ADMIN: "Admin",
  DEPARTMENT_MANAGER: "Department Manager",
  DEPARTMENT_MEMBER: "Department Member",
};

/** The API's own limit for a task title. */
const TITLE_MAX_LENGTH = 200;

function groupByDepartment(people: readonly AssignablePerson[]) {
  const groups = new Map<
    string,
    { departmentId: string; departmentName: string; people: AssignablePerson[] }
  >();
  for (const person of people) {
    const group = groups.get(person.departmentId) ?? {
      departmentId: person.departmentId,
      departmentName: person.departmentName,
      people: [],
    };
    group.people.push(person);
    groups.set(person.departmentId, group);
  }
  return [...groups.values()].sort((a, b) =>
    a.departmentName.localeCompare(b.departmentName),
  );
}

export interface AssignableDepartment {
  id: string;
  name: string;
}

/** A related event or campaign offered in the create dialog. */
export interface RelatedOption {
  id: string;
  name: string;
}

/** One person in the organization-wide picker, with their department. */
export interface AssignablePerson extends TaskPerson {
  departmentId: string;
  departmentName: string;
  role: "ADMIN" | "DEPARTMENT_MANAGER" | "DEPARTMENT_MEMBER";
}

export interface CreateTaskValues {
  title: string;
  description: string;
  type: TaskType;
  priority: TaskPriority;
  departmentId: string;
  assigneeId: string;
  /** Optional planned start, as a calendar date (YYYY-MM-DD). */
  startAt: string;
  /** Optional related event and campaign ("" means none). */
  relatedEventId: string;
  relatedCampaignId: string;
  dueAt: string;
  workspaceId?: string;
  parentTaskId?: string;
  /** Super Admin only: who receives this task's reports. Blank means the
   * default (the person creating the task). */
  reportToId?: string;
  /** Checkpoints authored up front; posted one at a time after creation. */
  checklistItems: string[];
}

const TASK_PRIORITIES: readonly TaskPriority[] = [
  "LOW",
  "MEDIUM",
  "HIGH",
  "URGENT",
];

interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Super Admin sees every department; Department Manager sees only their
   * own - the server re-validates this regardless of what is offered here. */
  departments: readonly AssignableDepartment[];
  /** True for a Department Manager: the field is shown but not editable. */
  departmentLocked: boolean;
  /** When set, every created task is also linked to this connected
   * workspace (e.g. a production's schedule) - silent context, not a field
   * the user picks. */
  workspaceId?: string;
  /** When set, this dialog creates a subtask of that task instead of a
   * top-level one: the department field is locked to the parent's own
   * department (the server ignores any other value here regardless), and
   * the title/copy switch to "subtask" wording. */
  parentTaskId?: string;
  /** When set, "Save as draft" keeps the unfinished form in this browser
   * under this key, and the next "New task" restores it. */
  draftKey?: string;
  loadEligibleAssignees: (
    departmentId: string,
    signal?: AbortSignal,
  ) => Promise<TaskPerson[]>;
  /** Provided to Super Admin and Admin: one organization-wide list of every
   * person they may assign to, grouped by department. Choosing a person also
   * sets the task's department, so no separate department step is needed. */
  loadAssignablePeople?: (signal?: AbortSignal) => Promise<AssignablePerson[]>;
  /** Offered when provided; a failed load simply leaves the picker empty. */
  loadRelatedEvents?: (signal?: AbortSignal) => Promise<RelatedOption[]>;
  loadRelatedCampaigns?: (signal?: AbortSignal) => Promise<RelatedOption[]>;
  /** Provided only to Super Admin: enables the "Reports to" selector. */
  loadEligibleRecipients?: (
    departmentId: string,
    signal?: AbortSignal,
  ) => Promise<TaskPerson[]>;
  onCreate: (values: CreateTaskValues) => Promise<Task>;
  onUploadAttachment: (taskId: string, file: File) => Promise<unknown>;
  onCreated: (task: Task) => void;
}

const DEFAULT_RECIPIENT = "__me__";
const NO_RELATED = "__none__";

function emptyValues(defaultDepartmentId: string): CreateTaskValues {
  return {
    title: "",
    description: "",
    type: "GENERAL",
    priority: "MEDIUM",
    departmentId: defaultDepartmentId,
    assigneeId: "",
    startAt: "",
    relatedEventId: "",
    relatedCampaignId: "",
    dueAt: "",
    checklistItems: [],
  };
}

function valuesFromDraft(
  draft: TaskCreateDraft,
  defaultDepartmentId: string,
  departmentLocked: boolean,
): CreateTaskValues {
  const { reportToId, ...rest } = draft.values;
  return {
    ...rest,
    // A locked department is the caller's, never whatever a draft holds.
    departmentId: departmentLocked
      ? defaultDepartmentId
      : draft.values.departmentId,
    ...(reportToId ? { reportToId } : {}),
  };
}

/** What counts as "the form changed": every field the user can edit. */
function snapshotOf(values: CreateTaskValues, checklistDraft: string): string {
  return JSON.stringify([
    values.title,
    values.description,
    values.type,
    values.priority,
    values.departmentId,
    values.assigneeId,
    values.startAt,
    values.relatedEventId,
    values.relatedCampaignId,
    values.dueAt,
    values.reportToId ?? "",
    values.checklistItems,
    checklistDraft,
  ]);
}

/**
 * The "New task" dialog. The form lives only while the dialog is open, so
 * closing it always starts the next one fresh (or from a saved draft).
 */
export function CreateTaskDialog(props: CreateTaskDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <CreateTaskPanel {...props} /> : null}
    </Dialog>
  );
}

function CreateTaskPanel({
  onOpenChange,
  departments,
  departmentLocked,
  workspaceId,
  parentTaskId,
  draftKey,
  loadEligibleAssignees,
  loadAssignablePeople,
  loadRelatedEvents,
  loadRelatedCampaigns,
  loadEligibleRecipients,
  onCreate,
  onUploadAttachment,
  onCreated,
}: CreateTaskDialogProps) {
  const titleId = useId();
  const departmentId = useId();
  const assigneeId = useId();
  const reportToFieldId = useId();
  const typeGroup = useId();
  const priorityGroup = useId();
  const descriptionId = useId();
  const dueAtId = useId();
  const startAtId = useId();
  const relatedEventId = useId();
  const relatedCampaignId = useId();
  const checklistId = useId();
  const filesId = useId();
  const formRef = useRef<HTMLFormElement>(null);

  const defaultDepartmentId =
    departmentLocked && departments[0] ? departments[0].id : "";
  const [restoredDraft, setRestoredDraft] = useState<TaskCreateDraft | null>(
    () => (draftKey ? readTaskDraft(draftKey) : null),
  );
  const [values, setValues] = useState<CreateTaskValues>(() =>
    restoredDraft
      ? valuesFromDraft(restoredDraft, defaultDepartmentId, departmentLocked)
      : emptyValues(defaultDepartmentId),
  );
  const [checklistDraft, setChecklistDraft] = useState(
    () => restoredDraft?.checklistDraft ?? "",
  );
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    snapshotOf(values, checklistDraft),
  );
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof CreateTaskValues, string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [attachmentWarning, setAttachmentWarning] = useState<string | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [closeBlocked, setCloseBlocked] = useState(false);

  const dirty =
    files.length > 0 || snapshotOf(values, checklistDraft) !== savedSnapshot;

  const assignablePeople = useQuery({
    queryKey: ["create-task-assignable-people"],
    queryFn: ({ signal }) => loadAssignablePeople!(signal),
    enabled: !!loadAssignablePeople,
    retry: false,
    staleTime: 30_000,
  });

  const assignees = useQuery({
    queryKey: ["create-task-eligible-assignees", values.departmentId],
    queryFn: ({ signal }) => loadEligibleAssignees(values.departmentId, signal),
    enabled: values.departmentId !== "",
    retry: false,
    staleTime: 30_000,
  });

  const relatedEvents = useQuery({
    queryKey: ["create-task-related-events"],
    queryFn: ({ signal }) => loadRelatedEvents!(signal),
    enabled: !!loadRelatedEvents,
    retry: false,
    staleTime: 60_000,
  });

  const relatedCampaigns = useQuery({
    queryKey: ["create-task-related-campaigns"],
    queryFn: ({ signal }) => loadRelatedCampaigns!(signal),
    enabled: !!loadRelatedCampaigns,
    retry: false,
    staleTime: 60_000,
  });

  const recipients = useQuery({
    queryKey: ["create-task-eligible-recipients", values.departmentId],
    queryFn: ({ signal }) =>
      loadEligibleRecipients!(values.departmentId, signal),
    enabled: !!loadEligibleRecipients && values.departmentId !== "",
    retry: false,
    staleTime: 30_000,
  });

  function update(patch: Partial<CreateTaskValues>) {
    setValues((current) => ({ ...current, ...patch }));
  }

  /** Unsaved changes keep the dialog open: shake it and say why. */
  function refuseToClose() {
    setCloseBlocked(true);
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
  }

  function close() {
    onOpenChange(false);
  }

  function addChecklistDraftItem() {
    const trimmed = checklistDraft.trim();
    if (!trimmed) return;
    setValues((current) => ({
      ...current,
      checklistItems: [...current.checklistItems, trimmed],
    }));
    setChecklistDraft("");
  }

  function removeChecklistDraftItem(index: number) {
    setValues((current) => ({
      ...current,
      checklistItems: current.checklistItems.filter((_, i) => i !== index),
    }));
  }

  function changeDepartment(nextDepartmentId: string) {
    // The eligible-assignee list depends on the department, so a prior
    // selection from a different department must not silently survive.
    update({ departmentId: nextDepartmentId, assigneeId: "", reportToId: "" });
  }

  function addFiles(selected: File[]) {
    const next: File[] = [];
    const rejected: string[] = [];
    for (const file of selected) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        rejected.push(`${file.name} (larger than 100 MB)`);
        continue;
      }
      if (
        ALLOWED_ATTACHMENT_TYPES.size > 0 &&
        file.type &&
        !ALLOWED_ATTACHMENT_TYPES.has(file.type)
      ) {
        rejected.push(`${file.name} (unsupported file type)`);
        continue;
      }
      next.push(file);
    }
    if (rejected.length > 0) {
      setAttachmentWarning(`Not added: ${rejected.join(", ")}.`);
    }
    if (next.length > 0) {
      setFiles((current) => [...current, ...next]);
    }
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, i) => i !== index));
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (submitting) return;
    addFiles(Array.from(event.dataTransfer.files));
  }

  function saveDraft() {
    if (!draftKey || submitting) return;
    const { workspaceId: _workspace, parentTaskId: _parent, ...kept } = values;
    void _workspace;
    void _parent;
    const saved = writeTaskDraft(draftKey, {
      values: { ...kept, reportToId: values.reportToId ?? "" },
      checklistDraft,
      attachmentCount: files.length,
      savedAt: new Date().toISOString(),
    });
    if (!saved) {
      setFormError(
        "This browser could not save the draft. Create the task or keep the dialog open.",
      );
      return;
    }
    close();
  }

  function discardDraft() {
    if (!draftKey) return;
    clearTaskDraft(draftKey);
    const fresh = emptyValues(defaultDepartmentId);
    setRestoredDraft(null);
    setValues(fresh);
    setChecklistDraft("");
    setSavedSnapshot(snapshotOf(fresh, ""));
    setFieldErrors({});
    setCloseBlocked(false);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);

    const localErrors: Partial<Record<keyof CreateTaskValues, string>> = {};
    if (values.title.trim() === "") localErrors.title = "Enter a task name.";
    if (values.departmentId === "")
      localErrors.departmentId = "Choose a department.";
    if (values.assigneeId === "")
      localErrors.assigneeId = "Choose who this task is assigned to.";
    if (values.description.trim() === "")
      localErrors.description = "Enter a description.";
    if (values.dueAt === "") localErrors.dueAt = "Choose a target date.";
    if (
      values.startAt !== "" &&
      values.dueAt !== "" &&
      values.startAt > values.dueAt
    )
      localErrors.startAt =
        "The start date must be on or before the target date.";
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setSubmitting(true);
    setFieldErrors({});
    setAttachmentWarning(null);
    try {
      const task = await onCreate({
        ...values,
        dueAt: new Date(`${values.dueAt}T00:00:00.000Z`).toISOString(),
        ...(values.startAt !== ""
          ? {
              startAt: new Date(
                `${values.startAt}T00:00:00.000Z`,
              ).toISOString(),
            }
          : {}),
        ...(workspaceId ? { workspaceId } : {}),
        ...(parentTaskId ? { parentTaskId } : {}),
      });
      if (files.length > 0) {
        const failed: string[] = [];
        for (const file of files) {
          try {
            await onUploadAttachment(task.id, file);
          } catch {
            failed.push(file.name);
          }
        }
        if (failed.length > 0) {
          setAttachmentWarning(
            `The task was created, but these files did not upload: ${failed.join(", ")}. Open the task to retry.`,
          );
        }
      }
      if (draftKey) clearTaskDraft(draftKey);
      onCreated(task);
      close();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : "The task could not be created. Your entries are still here; try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function onFormKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  const orgPicker = !!loadAssignablePeople;
  const assigneeOptions: readonly TaskPerson[] = assignees.data ?? [];
  const orgPerson = orgPicker
    ? (assignablePeople.data ?? []).find((p) => p.id === values.assigneeId)
    : undefined;
  const assignedPerson: TaskPerson | undefined =
    orgPerson ?? assigneeOptions.find((p) => p.id === values.assigneeId);
  const departmentName = departments.find(
    (d) => d.id === values.departmentId,
  )?.name;
  const recipient = values.reportToId
    ? (recipients.data ?? []).find((p) => p.id === values.reportToId)
    : undefined;
  const subtask = Boolean(parentTaskId);
  const hasLinks = Boolean(loadRelatedEvents || loadRelatedCampaigns);

  const readiness = [
    { label: "Task name", done: values.title.trim() !== "" },
    { label: "Assignee", done: values.assigneeId !== "" },
    { label: "Description", done: values.description.trim() !== "" },
    { label: "Target date", done: values.dueAt !== "" },
  ];

  return (
    <DialogContent
      showCloseButton={false}
      className={cn(
        styles.root,
        "flex max-h-none w-[calc(100%-1.5rem)] max-w-[1184px] flex-col gap-0 overflow-visible rounded-none border-0 bg-transparent p-0 shadow-none outline-none sm:max-w-[1184px]",
      )}
      onPointerDownOutside={(event) => {
        if (submitting || dirty) {
          event.preventDefault();
          if (dirty) refuseToClose();
        }
      }}
      onFocusOutside={(event) => {
        if (submitting || dirty) event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        if (submitting || dirty) {
          event.preventDefault();
          if (dirty) refuseToClose();
        }
      }}
    >
      <form
        ref={formRef}
        aria-label={subtask ? "Create subtask" : "Create task"}
        className={cn(styles.card, shaking && styles.shake)}
        noValidate
        onKeyDown={onFormKeyDown}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) setShaking(false);
        }}
        onSubmit={(event) => void handleSubmit(event)}
      >
        <header className={styles.header}>
          <div className={styles.headerMain}>
            <span className={styles.headerIcon} aria-hidden="true">
              <SquareCheckBig className="size-[26px]" strokeWidth={2} />
            </span>
            <div className={styles.headerText}>
              <div className={styles.titleRow}>
                <DialogTitle className={styles.title}>
                  {subtask ? "New subtask" : "New task"}
                </DialogTitle>
                <span className={styles.draftPill}>
                  {restoredDraft ? "Saved draft" : "Draft"}
                </span>
              </div>
              <DialogDescription className={styles.lede}>
                {subtask
                  ? "Break this down into a subtask for an eligible member of the same department."
                  : "Create and assign a task to an eligible member of the chosen department."}
              </DialogDescription>
            </div>
          </div>
          <div className={styles.headerAside}>
            <p className={styles.crumbs}>
              <span>Workspace</span>
              <ChevronRight aria-hidden="true" className="size-3.5" />
              <span>Tasks</span>
            </p>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close"
              disabled={submitting}
              onClick={close}
            >
              <X aria-hidden="true" className="size-[18px]" strokeWidth={2.2} />
            </button>
          </div>
        </header>

        <div className={styles.body}>
          <div className={styles.formColumn}>
            {formError || attachmentWarning || restoredDraft ? (
              <div className={styles.alerts}>
                {formError ? (
                  <Alert variant="destructive" aria-live="assertive">
                    <AlertTitle>{formError}</AlertTitle>
                  </Alert>
                ) : null}
                {attachmentWarning ? (
                  <Alert aria-live="polite">
                    <AlertTitle>{attachmentWarning}</AlertTitle>
                  </Alert>
                ) : null}
                {restoredDraft ? (
                  <Alert>
                    <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Restored your draft from{" "}
                        {formatTaskDate(restoredDraft.savedAt)}.
                        {restoredDraft.attachmentCount > 0
                          ? " Attachments aren't kept in drafts, so add them again."
                          : ""}
                      </span>
                      <button
                        type="button"
                        className={styles.browse}
                        onClick={discardDraft}
                      >
                        Discard draft
                      </button>
                    </AlertTitle>
                  </Alert>
                ) : null}
              </div>
            ) : null}

            <Section number="01" title="Task details">
              <div className={styles.field}>
                <div className={styles.fieldHead}>
                  <label htmlFor={titleId} className={styles.label}>
                    Task name{" "}
                    <span aria-hidden="true" className={styles.required}>
                      *
                    </span>
                  </label>
                  <span className={styles.counter} aria-hidden="true">
                    {values.title.length} / {TITLE_MAX_LENGTH}
                  </span>
                </div>
                <input
                  id={titleId}
                  className={styles.nameInput}
                  value={values.title}
                  maxLength={TITLE_MAX_LENGTH}
                  placeholder="e.g. Finalise stage design for the launch event"
                  disabled={submitting}
                  aria-required="true"
                  aria-invalid={fieldErrors.title ? true : undefined}
                  aria-describedby={
                    fieldErrors.title ? `${titleId}-error` : undefined
                  }
                  onChange={(event) => update({ title: event.target.value })}
                />
                <FieldError id={`${titleId}-error`} text={fieldErrors.title} />
              </div>

              <div className={styles.field}>
                <label htmlFor={descriptionId} className={styles.label}>
                  Description{" "}
                  <span aria-hidden="true" className={styles.required}>
                    *
                  </span>
                </label>
                <div
                  className={styles.textarea}
                  data-invalid={fieldErrors.description ? "" : undefined}
                >
                  <div className={styles.textareaBar} aria-hidden="true">
                    Plain text · line breaks are kept
                  </div>
                  <textarea
                    id={descriptionId}
                    rows={4}
                    value={values.description}
                    placeholder="What needs to be done, why it matters, and what “done” looks like…"
                    disabled={submitting}
                    aria-required="true"
                    aria-invalid={fieldErrors.description ? true : undefined}
                    aria-describedby={
                      fieldErrors.description
                        ? `${descriptionId}-error`
                        : undefined
                    }
                    onChange={(event) =>
                      update({ description: event.target.value })
                    }
                  />
                </div>
                <FieldError
                  id={`${descriptionId}-error`}
                  text={fieldErrors.description}
                />
              </div>
            </Section>

            <Section number="02" title="People">
              {orgPicker ? (
                <div className={styles.grid2}>
                  <div className={styles.field}>
                    <label htmlFor={assigneeId} className={styles.label}>
                      Assign to{" "}
                      <span aria-hidden="true" className={styles.required}>
                        *
                      </span>
                    </label>
                    <Select
                      value={values.assigneeId}
                      disabled={submitting}
                      onValueChange={(value) => {
                        const person = (assignablePeople.data ?? []).find(
                          (candidate) => candidate.id === value,
                        );
                        update({
                          assigneeId: value,
                          departmentId:
                            person?.departmentId ?? values.departmentId,
                          reportToId: "",
                        });
                      }}
                    >
                      <SelectTrigger
                        id={assigneeId}
                        className={cn(
                          styles.trigger,
                          !orgPerson && styles.triggerEmpty,
                        )}
                        aria-invalid={fieldErrors.assigneeId ? true : undefined}
                      >
                        <PersonBadge person={orgPerson} />
                        <span className={styles.personText}>
                          <span className={styles.personName}>
                            <SelectValue
                              placeholder={
                                assignablePeople.isPending
                                  ? "Loading…"
                                  : "Choose a person"
                              }
                            />
                          </span>
                          <span className={styles.personMeta}>
                            {orgPerson
                              ? orgPerson.departmentName
                              : "From any department"}
                          </span>
                        </span>
                      </SelectTrigger>
                      <SelectContent>
                        {groupByDepartment(assignablePeople.data ?? []).map(
                          (group) => (
                            <div key={group.departmentId} role="group">
                              <div
                                role="presentation"
                                className="text-muted-foreground px-2 py-1.5 text-xs font-semibold"
                              >
                                {group.departmentName}
                              </div>
                              {group.people.map((person) => (
                                <SelectItem key={person.id} value={person.id}>
                                  {personName(person)} (
                                  {ASSIGNABLE_ROLE_LABELS[person.role]})
                                </SelectItem>
                              ))}
                            </div>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                    {assignablePeople.isError ? (
                      <p className={styles.error}>
                        The list of people could not be loaded.
                      </p>
                    ) : null}
                    <FieldError text={fieldErrors.assigneeId} />
                  </div>
                  <ReportsToField
                    fieldId={reportToFieldId}
                    enabled={!!loadEligibleRecipients}
                    value={values.reportToId ?? ""}
                    recipient={recipient}
                    options={recipients.data ?? []}
                    failed={recipients.isError}
                    disabled={submitting || values.departmentId === ""}
                    onChange={(reportToId) => update({ reportToId })}
                  />
                </div>
              ) : (
                <>
                  <div className={styles.grid2}>
                    <div className={styles.field}>
                      <label htmlFor={departmentId} className={styles.label}>
                        Department{" "}
                        <span aria-hidden="true" className={styles.required}>
                          *
                        </span>
                      </label>
                      <Select
                        value={values.departmentId}
                        disabled={submitting || departmentLocked}
                        onValueChange={changeDepartment}
                      >
                        <SelectTrigger
                          id={departmentId}
                          className={styles.selectTrigger}
                          aria-invalid={
                            fieldErrors.departmentId ? true : undefined
                          }
                        >
                          <SelectValue placeholder="Choose a department…" />
                        </SelectTrigger>
                        <SelectContent>
                          {departments.map((department) => (
                            <SelectItem
                              key={department.id}
                              value={department.id}
                            >
                              {department.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldError text={fieldErrors.departmentId} />
                    </div>

                    <div className={styles.field}>
                      <label htmlFor={assigneeId} className={styles.label}>
                        Assigned person{" "}
                        <span aria-hidden="true" className={styles.required}>
                          *
                        </span>
                      </label>
                      <Select
                        value={values.assigneeId}
                        disabled={submitting || values.departmentId === ""}
                        onValueChange={(value) => update({ assigneeId: value })}
                      >
                        <SelectTrigger
                          id={assigneeId}
                          className={cn(
                            styles.trigger,
                            !assignedPerson && styles.triggerEmpty,
                          )}
                          aria-invalid={
                            fieldErrors.assigneeId ? true : undefined
                          }
                        >
                          <PersonBadge person={assignedPerson} />
                          <span className={styles.personText}>
                            <span className={styles.personName}>
                              <SelectValue
                                placeholder={
                                  values.departmentId === ""
                                    ? "Choose a department first…"
                                    : assignees.isPending
                                      ? "Loading…"
                                      : "Choose a person"
                                }
                              />
                            </span>
                            <span className={styles.personMeta}>
                              {departmentName
                                ? `From ${departmentName}`
                                : "From the chosen department"}
                            </span>
                          </span>
                        </SelectTrigger>
                        <SelectContent>
                          {assigneeOptions.map((person) => (
                            <SelectItem key={person.id} value={person.id}>
                              {personName(person)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {values.departmentId !== "" &&
                      !assignees.isPending &&
                      !assignees.isError &&
                      assigneeOptions.length === 0 ? (
                        <p className={styles.hint}>
                          No eligible people in this department yet.
                        </p>
                      ) : null}
                      {assignees.isError ? (
                        <p className={styles.error}>
                          The department roster could not be loaded.
                        </p>
                      ) : null}
                      <FieldError text={fieldErrors.assigneeId} />
                    </div>
                  </div>
                  <div className={styles.grid2}>
                    <ReportsToField
                      fieldId={reportToFieldId}
                      enabled={!!loadEligibleRecipients}
                      value={values.reportToId ?? ""}
                      recipient={recipient}
                      options={recipients.data ?? []}
                      failed={recipients.isError}
                      disabled={submitting || values.departmentId === ""}
                      onChange={(reportToId) => update({ reportToId })}
                    />
                  </div>
                </>
              )}
            </Section>

            <Section number="03" title="Type & priority">
              <fieldset className={styles.fieldset} disabled={submitting}>
                <legend className={styles.label}>
                  Task type{" "}
                  <span aria-hidden="true" className={styles.required}>
                    *
                  </span>
                </legend>
                <div className={styles.pills}>
                  {TASK_TYPES.map((type) => (
                    <label
                      key={type}
                      className={styles.pill}
                      data-checked={values.type === type ? "" : undefined}
                    >
                      <input
                        type="radio"
                        className="sr-only"
                        name={typeGroup}
                        value={type}
                        checked={values.type === type}
                        onChange={() => update({ type })}
                      />
                      {taskTypeLabel(type)}
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className={styles.fieldset} disabled={submitting}>
                <legend className={styles.label}>Priority</legend>
                <div className={styles.segments}>
                  {TASK_PRIORITIES.map((priority) => (
                    <label
                      key={priority}
                      className={styles.segment}
                      data-checked={
                        values.priority === priority ? "" : undefined
                      }
                    >
                      <input
                        type="radio"
                        className="sr-only"
                        name={priorityGroup}
                        value={priority}
                        checked={values.priority === priority}
                        onChange={() => update({ priority })}
                      />
                      <span
                        className={styles.dot}
                        data-priority={priority}
                        aria-hidden="true"
                      />
                      {TASK_PRIORITY_LABELS[priority]}
                    </label>
                  ))}
                </div>
              </fieldset>
            </Section>

            <Section
              number="04"
              title={hasLinks ? "Schedule & links" : "Schedule"}
            >
              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label htmlFor={startAtId} className={styles.label}>
                    Start date
                  </label>
                  <div className={styles.iconField}>
                    <CalendarDays aria-hidden="true" className="size-[18px]" />
                    <input
                      id={startAtId}
                      type="date"
                      className={styles.input}
                      value={values.startAt}
                      disabled={submitting}
                      aria-invalid={fieldErrors.startAt ? true : undefined}
                      onChange={(event) =>
                        update({ startAt: event.target.value })
                      }
                    />
                  </div>
                  <FieldError text={fieldErrors.startAt} />
                </div>
                <div className={styles.field}>
                  <label htmlFor={dueAtId} className={styles.label}>
                    Target date{" "}
                    <span aria-hidden="true" className={styles.required}>
                      *
                    </span>
                  </label>
                  <div className={styles.iconField}>
                    <Clock3 aria-hidden="true" className="size-[18px]" />
                    <input
                      id={dueAtId}
                      type="date"
                      className={styles.input}
                      value={values.dueAt}
                      disabled={submitting}
                      aria-required="true"
                      aria-invalid={fieldErrors.dueAt ? true : undefined}
                      onChange={(event) =>
                        update({ dueAt: event.target.value })
                      }
                    />
                  </div>
                  <FieldError text={fieldErrors.dueAt} />
                </div>

                {loadRelatedEvents ? (
                  <div className={styles.field}>
                    <label htmlFor={relatedEventId} className={styles.label}>
                      Related event
                    </label>
                    <div className={styles.iconField}>
                      <Star aria-hidden="true" className="size-[18px]" />
                      <Select
                        value={values.relatedEventId || NO_RELATED}
                        onValueChange={(value) =>
                          update({
                            relatedEventId: value === NO_RELATED ? "" : value,
                          })
                        }
                        disabled={submitting}
                      >
                        <SelectTrigger
                          id={relatedEventId}
                          className={styles.selectTrigger}
                        >
                          <SelectValue placeholder="None" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_RELATED}>None</SelectItem>
                          {(relatedEvents.data ?? []).map((event) => (
                            <SelectItem key={event.id} value={event.id}>
                              {event.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                ) : null}
                {loadRelatedCampaigns ? (
                  <div className={styles.field}>
                    <label htmlFor={relatedCampaignId} className={styles.label}>
                      Related campaign
                    </label>
                    <div className={styles.iconField}>
                      <Megaphone aria-hidden="true" className="size-[18px]" />
                      <Select
                        value={values.relatedCampaignId || NO_RELATED}
                        onValueChange={(value) =>
                          update({
                            relatedCampaignId:
                              value === NO_RELATED ? "" : value,
                          })
                        }
                        disabled={submitting}
                      >
                        <SelectTrigger
                          id={relatedCampaignId}
                          className={styles.selectTrigger}
                        >
                          <SelectValue placeholder="None" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_RELATED}>None</SelectItem>
                          {(relatedCampaigns.data ?? []).map((campaign) => (
                            <SelectItem key={campaign.id} value={campaign.id}>
                              {campaign.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                ) : null}
              </div>
            </Section>

            <Section number="05" title="Files & checkpoints">
              <div
                className={styles.dropzone}
                data-dragging={dragging ? "" : undefined}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (!submitting) setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
              >
                <span className={styles.dropIcon} aria-hidden="true">
                  <Upload className="size-[26px]" />
                </span>
                <div className={styles.dropText}>
                  <span className={styles.dropTitle}>
                    Drop files here or{" "}
                    <label htmlFor={filesId} className={styles.browse}>
                      browse
                    </label>
                  </span>
                  <span className={styles.dropHint}>
                    PDF, Word, Excel, PNG, JPG, WEBP, GIF or text · up to 100 MB
                    each
                  </span>
                </div>
                <div className={styles.fileTypes} aria-hidden="true">
                  <span className={styles.fileType} data-kind="pdf">
                    PDF
                  </span>
                  <span className={styles.fileType} data-kind="doc">
                    DOC
                  </span>
                  <span className={styles.fileType} data-kind="xls">
                    XLS
                  </span>
                  <span className={styles.fileType} data-kind="img">
                    IMG
                  </span>
                </div>
                <input
                  id={filesId}
                  type="file"
                  multiple
                  className="sr-only"
                  aria-label="Attachments"
                  disabled={submitting}
                  onChange={(event) => {
                    const picked = Array.from(event.target.files ?? []);
                    event.target.value = "";
                    addFiles(picked);
                  }}
                />
              </div>
              {files.length > 0 ? (
                <ul className={styles.list} aria-label="Files to attach">
                  {files.map((file, index) => (
                    <li
                      key={`${file.name}-${index}`}
                      className={styles.listItem}
                    >
                      <span data-file-name className={styles.itemText}>
                        {file.name}
                      </span>
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={`Remove ${file.name}`}
                        disabled={submitting}
                        onClick={() => removeFile(index)}
                      >
                        <X aria-hidden="true" className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}

              <div className={styles.field}>
                <div className={styles.fieldHead}>
                  <label htmlFor={checklistId} className={styles.label}>
                    Checkpoints{" "}
                    <span className={styles.optional}>(optional)</span>
                  </label>
                  <span className={styles.counter}>
                    {values.checklistItems.length} added
                  </span>
                </div>
                {values.checklistItems.length > 0 ? (
                  <ol className={styles.list} aria-label="Checkpoints">
                    {values.checklistItems.map((description, index) => (
                      <li
                        key={`${description}-${index}`}
                        className={styles.listItem}
                      >
                        <span className={styles.itemNumber} aria-hidden="true">
                          {index + 1}
                        </span>
                        <span className={styles.itemText}>{description}</span>
                        <button
                          type="button"
                          className={styles.iconButton}
                          aria-label={`Remove checkpoint ${index + 1}: ${description}`}
                          disabled={submitting}
                          onClick={() => removeChecklistDraftItem(index)}
                        >
                          <X aria-hidden="true" className="size-4" />
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <div className={styles.addRow}>
                  <div className={styles.iconField}>
                    <CirclePlus aria-hidden="true" className="size-[18px]" />
                    <input
                      id={checklistId}
                      className={styles.input}
                      value={checklistDraft}
                      disabled={submitting}
                      placeholder="Add a checkpoint and press Enter"
                      onChange={(event) =>
                        setChecklistDraft(event.target.value)
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.ctrlKey &&
                          !event.metaKey
                        ) {
                          event.preventDefault();
                          addChecklistDraftItem();
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.addButton}
                    aria-label="Add checkpoint"
                    disabled={submitting || !checklistDraft.trim()}
                    onClick={addChecklistDraftItem}
                  >
                    Add
                  </button>
                </div>
              </div>
            </Section>
          </div>

          <aside className={styles.aside} aria-label="Live preview">
            <p className={styles.liveLabel}>
              <span className={styles.liveDot} aria-hidden="true" />
              Live preview
            </p>

            <div className={cn(styles.panel, styles.previewCard)}>
              <div className={styles.previewTop}>
                <span className={styles.typeBadge}>
                  {taskTypeLabel(values.type)}
                </span>
                <span
                  className={styles.priorityBadge}
                  data-priority={values.priority}
                >
                  <span
                    className={styles.dot}
                    data-priority={values.priority}
                    aria-hidden="true"
                  />
                  {TASK_PRIORITY_LABELS[values.priority]}
                </span>
              </div>
              <p
                className={styles.previewName}
                data-empty={values.title.trim() ? undefined : ""}
              >
                {values.title.trim() || "Your task name appears here"}
              </p>
              <div className={styles.rule} />
              <dl className={styles.facts}>
                <div className={styles.fact}>
                  <dt>Assignee</dt>
                  {assignedPerson ? (
                    <dd>{personName(assignedPerson)}</dd>
                  ) : (
                    <dd data-missing="">
                      <CircleAlert aria-hidden="true" className="size-3.5" />
                      Not chosen
                    </dd>
                  )}
                </div>
                <div className={styles.fact}>
                  <dt>Reports to</dt>
                  <dd>{recipient ? personName(recipient) : "Me"}</dd>
                </div>
                <div className={styles.fact}>
                  <dt>Due</dt>
                  <dd>
                    {values.dueAt
                      ? formatTaskDate(`${values.dueAt}T00:00:00.000Z`)
                      : "No target date"}
                  </dd>
                </div>
                <div className={styles.fact}>
                  <dt>Checkpoints</dt>
                  <dd>0 / {values.checklistItems.length}</dd>
                </div>
              </dl>
              <div className={styles.track} aria-hidden="true">
                <div className={styles.trackFill} />
              </div>
            </div>

            <div className={styles.panel}>
              <p className={styles.panelTitle}>Ready to create</p>
              <ul className={styles.checklist}>
                {readiness.map((item) => (
                  <li
                    key={item.label}
                    className={styles.check}
                    data-done={item.done ? "" : undefined}
                  >
                    <span className={styles.checkBox} aria-hidden="true">
                      {item.done ? (
                        <Check className="size-3" strokeWidth={3.5} />
                      ) : null}
                    </span>
                    <span>
                      <span className="sr-only">
                        {item.done ? "Done: " : "Still needed: "}
                      </span>
                      {item.label}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className={styles.panel}>
              <p className={styles.panelTitle}>Notifications</p>
              <div>
                <p className={styles.notifyTitle}>The assignee is notified</p>
                <p className={styles.hint}>
                  Sent as soon as the task is created.
                </p>
              </div>
            </div>
          </aside>
        </div>

        <footer className={styles.footer}>
          <div>
            <p role="status" className={styles.blocked}>
              {closeBlocked && dirty
                ? draftKey
                  ? "You have unsaved changes. Create the task, save it as a draft, or cancel to discard them."
                  : "You have unsaved changes. Create the task, or cancel to discard them."
                : ""}
            </p>
            {closeBlocked && dirty ? null : (
              <p className={styles.shortcut}>
                Press <kbd>Ctrl</kbd> + <kbd>Enter</kbd> to create
              </p>
            )}
          </div>
          <div className={styles.actions}>
            {draftKey ? (
              <button
                type="button"
                className={styles.ghostButton}
                disabled={submitting}
                onClick={saveDraft}
              >
                Save as draft
              </button>
            ) : null}
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={submitting}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={styles.primaryButton}
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting
                ? "Creating…"
                : subtask
                  ? "Create subtask"
                  : "Create task"}
              <ArrowRight aria-hidden="true" className="size-[18px]" />
            </button>
          </div>
        </footer>
      </form>
    </DialogContent>
  );
}

function Section({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <span className={styles.sectionNumber} aria-hidden="true">
          {number}
        </span>
        <h3 className={styles.sectionTitle}>{title}</h3>
        <span className={styles.sectionRule} aria-hidden="true" />
      </div>
      {children}
    </section>
  );
}

function FieldError({ id, text }: { id?: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} className={styles.error}>
      {text}
    </p>
  );
}

function PersonBadge({ person }: { person: TaskPerson | undefined }) {
  return person ? (
    <span className={styles.personAvatar} aria-hidden="true">
      {personInitials(person)}
    </span>
  ) : (
    <span className={styles.personIcon} aria-hidden="true">
      <UserPlus className="size-5" />
    </span>
  );
}

/** Super Admin picks who receives the task's reports; everyone else's tasks
 * report to themselves, shown read-only. */
function ReportsToField({
  fieldId,
  enabled,
  value,
  recipient,
  options,
  failed,
  disabled,
  onChange,
}: {
  fieldId: string;
  enabled: boolean;
  value: string;
  recipient: TaskPerson | undefined;
  options: readonly TaskPerson[];
  failed: boolean;
  disabled: boolean;
  onChange: (reportToId: string) => void;
}) {
  const meCard = (
    <>
      <span className={styles.personAvatar} aria-hidden="true">
        Me
      </span>
      <span className={styles.personText}>
        <span className={styles.personName}>
          Me <span className={styles.muted}>(default)</span>
        </span>
        <span className={styles.personMeta}>
          Receives progress &amp; completion reports
        </span>
      </span>
    </>
  );
  if (!enabled) {
    return (
      <div className={styles.field}>
        <span className={styles.label} id={fieldId}>
          Reports to
        </span>
        <div
          className={cn(styles.trigger, styles.staticTrigger)}
          role="group"
          aria-labelledby={fieldId}
        >
          {meCard}
        </div>
      </div>
    );
  }
  return (
    <div className={styles.field}>
      <label htmlFor={fieldId} className={styles.label}>
        Reports to
      </label>
      <Select
        value={value || DEFAULT_RECIPIENT}
        disabled={disabled}
        onValueChange={(next) =>
          onChange(next === DEFAULT_RECIPIENT ? "" : next)
        }
      >
        <SelectTrigger id={fieldId} className={styles.trigger}>
          {recipient ? (
            <>
              <span className={styles.personAvatar} aria-hidden="true">
                {personInitials(recipient)}
              </span>
              <span className={styles.personText}>
                <span className={styles.personName}>
                  <SelectValue />
                </span>
                <span className={styles.personMeta}>
                  Receives progress &amp; completion reports
                </span>
              </span>
            </>
          ) : (
            <>
              {meCard}
              <span className="sr-only">
                <SelectValue />
              </span>
            </>
          )}
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_RECIPIENT}>Me (default)</SelectItem>
          {options.map((person) => (
            <SelectItem key={person.id} value={person.id}>
              {personName(person)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className={styles.hint}>
        Defaults to whoever assigns the task.
        {disabled ? " Choose the assignee first." : ""}
      </p>
      {failed ? (
        <p className={styles.error}>The recipient list could not be loaded.</p>
      ) : null}
    </div>
  );
}
