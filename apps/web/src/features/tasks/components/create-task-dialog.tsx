"use client";

import { useId, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { WorkDialogContent as DialogContent } from "@/components/ui/work-dialog-content";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AttachmentDropzone } from "@/components/ui/attachment-dropzone";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
} from "../lib/task-attachments";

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

const ASSIGNABLE_ROLE_LABELS: Record<AssignablePerson["role"], string> = {
  ADMIN: "Admin",
  DEPARTMENT_MANAGER: "Department Manager",
  DEPARTMENT_MEMBER: "Department Member",
};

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

export function CreateTaskDialog({
  open,
  onOpenChange,
  departments,
  departmentLocked,
  workspaceId,
  parentTaskId,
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
  const typeId = useId();
  const priorityId = useId();
  const descriptionId = useId();
  const dueAtId = useId();
  const startAtId = useId();
  const relatedEventId = useId();
  const relatedCampaignId = useId();
  const checklistId = useId();

  const defaultDepartmentId =
    departmentLocked && departments[0] ? departments[0].id : "";
  const [values, setValues] = useState<CreateTaskValues>(() =>
    emptyValues(defaultDepartmentId),
  );
  const [files, setFiles] = useState<File[]>([]);
  const [checklistDraft, setChecklistDraft] = useState("");
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof CreateTaskValues, string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [attachmentWarning, setAttachmentWarning] = useState<string | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);

  const assignablePeople = useQuery({
    queryKey: ["create-task-assignable-people"],
    queryFn: ({ signal }) => loadAssignablePeople!(signal),
    enabled: open && !!loadAssignablePeople,
    retry: false,
    staleTime: 30_000,
  });

  const assignees = useQuery({
    queryKey: ["create-task-eligible-assignees", values.departmentId],
    queryFn: ({ signal }) => loadEligibleAssignees(values.departmentId, signal),
    enabled: open && values.departmentId !== "",
    retry: false,
    staleTime: 30_000,
  });

  const relatedEvents = useQuery({
    queryKey: ["create-task-related-events"],
    queryFn: ({ signal }) => loadRelatedEvents!(signal),
    enabled: open && !!loadRelatedEvents,
    retry: false,
    staleTime: 60_000,
  });

  const relatedCampaigns = useQuery({
    queryKey: ["create-task-related-campaigns"],
    queryFn: ({ signal }) => loadRelatedCampaigns!(signal),
    enabled: open && !!loadRelatedCampaigns,
    retry: false,
    staleTime: 60_000,
  });

  const recipients = useQuery({
    queryKey: ["create-task-eligible-recipients", values.departmentId],
    queryFn: ({ signal }) =>
      loadEligibleRecipients!(values.departmentId, signal),
    enabled: open && !!loadEligibleRecipients && values.departmentId !== "",
    retry: false,
    staleTime: 30_000,
  });

  function reset() {
    setValues(emptyValues(defaultDepartmentId));
    setFiles([]);
    setChecklistDraft("");
    setFieldErrors({});
    setFormError(null);
    setAttachmentWarning(null);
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

  function close() {
    reset();
    onOpenChange(false);
  }

  function changeDepartment(nextDepartmentId: string) {
    setValues((current) => ({
      ...current,
      departmentId: nextDepartmentId,
      // The eligible-assignee list depends on the department, so a prior
      // selection from a different department must not silently survive.
      assigneeId: "",
      reportToId: "",
    }));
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

  const assigneeOptions: readonly TaskPerson[] = assignees.data ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{parentTaskId ? "New subtask" : "New task"}</DialogTitle>
          <DialogDescription>
            {parentTaskId
              ? "Break this down into a subtask for an eligible member of the same department."
              : "Create and assign a task to an eligible member of the chosen department."}
          </DialogDescription>
        </DialogHeader>

        <form
          aria-label="Create task"
          className="space-y-4"
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
        >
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

          <div className="space-y-2">
            <Label htmlFor={titleId}>
              Task name <span aria-hidden="true">*</span>
            </Label>
            <Input
              id={titleId}
              value={values.title}
              disabled={submitting}
              aria-required="true"
              aria-invalid={fieldErrors.title ? true : undefined}
              aria-describedby={
                fieldErrors.title ? `${titleId}-error` : undefined
              }
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  title: event.target.value,
                }))
              }
            />
            {fieldErrors.title ? (
              <p id={`${titleId}-error`} className="text-destructive text-sm">
                {fieldErrors.title}
              </p>
            ) : null}
          </div>

          {loadAssignablePeople ? (
            <div className="space-y-2">
              <Label htmlFor={assigneeId}>
                Assign to <span aria-hidden="true">*</span>
              </Label>
              <Select
                value={values.assigneeId}
                disabled={submitting}
                onValueChange={(value) => {
                  const person = (assignablePeople.data ?? []).find(
                    (candidate) => candidate.id === value,
                  );
                  setValues((current) => ({
                    ...current,
                    assigneeId: value,
                    departmentId: person?.departmentId ?? current.departmentId,
                    reportToId: "",
                  }));
                }}
              >
                <SelectTrigger
                  id={assigneeId}
                  aria-invalid={fieldErrors.assigneeId ? true : undefined}
                >
                  <SelectValue
                    placeholder={
                      assignablePeople.isPending
                        ? "Loading…"
                        : "Choose a person in any department…"
                    }
                  />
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
                <p className="text-destructive text-sm">
                  The list of people could not be loaded.
                </p>
              ) : null}
              {fieldErrors.assigneeId ? (
                <p className="text-destructive text-sm">
                  {fieldErrors.assigneeId}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={departmentId}>
                  Department <span aria-hidden="true">*</span>
                </Label>
                <Select
                  value={values.departmentId}
                  disabled={submitting || departmentLocked}
                  onValueChange={changeDepartment}
                >
                  <SelectTrigger
                    id={departmentId}
                    aria-invalid={fieldErrors.departmentId ? true : undefined}
                  >
                    <SelectValue placeholder="Choose a department…" />
                  </SelectTrigger>
                  <SelectContent>
                    {departments.map((department) => (
                      <SelectItem key={department.id} value={department.id}>
                        {department.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.departmentId ? (
                  <p className="text-destructive text-sm">
                    {fieldErrors.departmentId}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor={assigneeId}>
                  Assigned person <span aria-hidden="true">*</span>
                </Label>
                <Select
                  value={values.assigneeId}
                  disabled={submitting || values.departmentId === ""}
                  onValueChange={(value) =>
                    setValues((current) => ({ ...current, assigneeId: value }))
                  }
                >
                  <SelectTrigger
                    id={assigneeId}
                    aria-invalid={fieldErrors.assigneeId ? true : undefined}
                  >
                    <SelectValue
                      placeholder={
                        values.departmentId === ""
                          ? "Choose a department first…"
                          : assignees.isPending
                            ? "Loading…"
                            : "Choose a person…"
                      }
                    />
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
                  <p className="text-muted-foreground text-sm">
                    No eligible people in this department yet.
                  </p>
                ) : null}
                {assignees.isError ? (
                  <p className="text-destructive text-sm">
                    The department roster could not be loaded.
                  </p>
                ) : null}
                {fieldErrors.assigneeId ? (
                  <p className="text-destructive text-sm">
                    {fieldErrors.assigneeId}
                  </p>
                ) : null}
              </div>
            </div>
          )}

          {loadEligibleRecipients ? (
            <div className="space-y-2">
              <Label htmlFor={reportToFieldId}>Reports to</Label>
              <Select
                value={values.reportToId || DEFAULT_RECIPIENT}
                disabled={submitting || values.departmentId === ""}
                onValueChange={(value) =>
                  setValues((current) => ({
                    ...current,
                    reportToId: value === DEFAULT_RECIPIENT ? "" : value,
                  }))
                }
              >
                <SelectTrigger id={reportToFieldId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_RECIPIENT}>
                    Me (default)
                  </SelectItem>
                  {(recipients.data ?? []).map((person) => (
                    <SelectItem key={person.id} value={person.id}>
                      {personName(person)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">
                Who receives this task&apos;s progress and completion reports.
                Defaults to whoever assigns the task.
              </p>
              {recipients.isError ? (
                <p className="text-destructive text-sm">
                  The recipient list could not be loaded.
                </p>
              ) : null}
            </div>
          ) : null}

          {loadRelatedEvents || loadRelatedCampaigns ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {loadRelatedEvents ? (
                <div className="space-y-2">
                  <Label htmlFor={relatedEventId}>Related event</Label>
                  <Select
                    value={values.relatedEventId || NO_RELATED}
                    onValueChange={(value) =>
                      setValues((current) => ({
                        ...current,
                        relatedEventId: value === NO_RELATED ? "" : value,
                      }))
                    }
                    disabled={submitting}
                  >
                    <SelectTrigger id={relatedEventId} className="w-full">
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
              ) : null}
              {loadRelatedCampaigns ? (
                <div className="space-y-2">
                  <Label htmlFor={relatedCampaignId}>Related campaign</Label>
                  <Select
                    value={values.relatedCampaignId || NO_RELATED}
                    onValueChange={(value) =>
                      setValues((current) => ({
                        ...current,
                        relatedCampaignId: value === NO_RELATED ? "" : value,
                      }))
                    }
                    disabled={submitting}
                  >
                    <SelectTrigger id={relatedCampaignId} className="w-full">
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
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor={typeId}>
                Task type <span aria-hidden="true">*</span>
              </Label>
              <Select
                value={values.type}
                disabled={submitting}
                onValueChange={(value) =>
                  setValues((current) => ({
                    ...current,
                    type: value as TaskType,
                  }))
                }
              >
                <SelectTrigger id={typeId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {taskTypeLabel(type)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor={priorityId}>Priority</Label>
              <Select
                value={values.priority}
                disabled={submitting}
                onValueChange={(value) =>
                  setValues((current) => ({
                    ...current,
                    priority: value as TaskPriority,
                  }))
                }
              >
                <SelectTrigger id={priorityId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_PRIORITIES.map((priority) => (
                    <SelectItem key={priority} value={priority}>
                      {TASK_PRIORITY_LABELS[priority]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor={startAtId}>Start date</Label>
              <Input
                id={startAtId}
                type="date"
                value={values.startAt}
                disabled={submitting}
                aria-invalid={fieldErrors.startAt ? true : undefined}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    startAt: event.target.value,
                  }))
                }
              />
              {fieldErrors.startAt ? (
                <p className="text-destructive text-sm">
                  {fieldErrors.startAt}
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor={dueAtId}>
                Target date <span aria-hidden="true">*</span>
              </Label>
              <Input
                id={dueAtId}
                type="date"
                value={values.dueAt}
                disabled={submitting}
                aria-invalid={fieldErrors.dueAt ? true : undefined}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    dueAt: event.target.value,
                  }))
                }
              />
              {fieldErrors.dueAt ? (
                <p className="text-destructive text-sm">{fieldErrors.dueAt}</p>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor={descriptionId}>
              Description <span aria-hidden="true">*</span>
            </Label>
            <Textarea
              id={descriptionId}
              value={values.description}
              disabled={submitting}
              aria-invalid={fieldErrors.description ? true : undefined}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
            />
            {fieldErrors.description ? (
              <p className="text-destructive text-sm">
                {fieldErrors.description}
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label>Attachments</Label>
            <AttachmentDropzone
              inputLabel="Attachments"
              disabled={submitting}
              onFiles={addFiles}
            />
            {files.length > 0 ? (
              <ul className="divide-border mt-2 divide-y rounded-lg border">
                {files.map((file, index) => (
                  <li
                    key={`${file.name}-${index}`}
                    className="flex items-center justify-between gap-3 p-2 text-sm"
                  >
                    <span data-file-name className="min-w-0 truncate">
                      {file.name}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={submitting}
                      onClick={() => removeFile(index)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor={checklistId}>Checkpoints (optional)</Label>
            {values.checklistItems.length > 0 ? (
              <ul className="divide-border mb-2 divide-y rounded-lg border">
                {values.checklistItems.map((description, index) => (
                  <li
                    key={`${description}-${index}`}
                    className="flex items-center justify-between gap-3 p-2 text-sm"
                  >
                    <span className="min-w-0 truncate">{description}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={submitting}
                      onClick={() => removeChecklistDraftItem(index)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex items-end gap-2">
              <Input
                id={checklistId}
                value={checklistDraft}
                disabled={submitting}
                placeholder="Add a checkpoint"
                onChange={(event) => setChecklistDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addChecklistDraftItem();
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting || !checklistDraft.trim()}
                onClick={addChecklistDraftItem}
              >
                Add checkpoint
              </Button>
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting
                ? "Creating…"
                : parentTaskId
                  ? "Create subtask"
                  : "Create task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
