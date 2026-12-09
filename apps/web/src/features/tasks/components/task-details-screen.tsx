"use client";

import { useQuery } from "@tanstack/react-query";
import type { Route } from "next";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ban,
  Building2,
  CalendarDays,
  ChevronsUp,
  CircleAlert,
  Equal,
  Link2,
  ListTodo,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Upload,
  UserRound,
} from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCurrentAccess } from "@/features/auth/api/access-queries";
import type { CurrentAccess } from "@/features/auth/api/access-queries";
import { listCampaigns } from "@/features/campaigns/api/campaigns-gateway";
import { listEvents } from "@/features/events/api/events-gateway";
import {
  hasInAppPrevious,
  readTrail,
} from "@/features/navigation/lib/navigation-trail";

import * as gateway from "../api/tasks-gateway";
import { taskKeys, useTaskMutations } from "../api/tasks-queries";
import {
  canActOnAssignedTask,
  canCreateSubtaskFor,
  canManageAssigneesFor,
  creatorGatedFor,
  hasGrant,
  isAssignee,
  isReadOnlyTask,
} from "../lib/task-access";
import { attachmentProblem } from "../lib/task-attachments";
import {
  clockTime,
  dateAndTime,
  sameEatDay,
  shortDate,
  weekdayDate,
} from "../lib/task-details-format";
import { avatarTone, personInitials, taskDueInfo } from "../lib/task-list-view";
import { ASSIGNEE_TRANSITION_TARGETS } from "../lib/task-transitions";
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_TYPE_LABELS,
  TASK_TYPES,
  personName,
  type ManagedFile,
  type Task,
  type TaskActivity,
  type TaskComment,
  type TaskPerson,
  type TaskPriority,
  type TaskStatus,
  type TaskType,
} from "../lib/tasks-types";

import { CreateTaskDialog } from "./create-task-dialog";
import { TaskCheckpointsCard } from "./task-checkpoints-card";
import styles from "./task-details.module.css";

const PRIORITIES = Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[];
const NO_RELATED = "__none__";

/** The design's four-step workflow; review and completion go through submit
 * and the reviewer, so the stepper only shows where the task is. */
const STEPS: ReadonlyArray<{ label: string; statuses: TaskStatus[] }> = [
  { label: "To do", statuses: ["TODO"] },
  { label: "In progress", statuses: ["IN_PROGRESS"] },
  { label: "In review", statuses: ["UNDER_REVIEW"] },
  { label: "Done", statuses: ["COMPLETED"] },
];

const REVIEW_ACTIVITY = new Set<string>([
  "SUBMITTED_FOR_REVIEW",
  "REVIEW_RECORDED",
  "REPORT_TO_CHANGED",
]);

export function TaskDetailsScreen({ taskId }: { taskId: string }) {
  const access = useCurrentAccess();

  if (access.isPending) {
    return <p role="status">Checking permissions...</p>;
  }
  if (access.isError) {
    return (
      <p role="alert" className="text-sm">
        {access.error.message}
      </p>
    );
  }
  if (access.data === null) {
    return (
      <p role="alert" className="text-sm">
        Your session expired.{" "}
        <Link href="/login?next=%2Ftasks" className="underline">
          Sign in again
        </Link>
      </p>
    );
  }
  if (!hasGrant(access.data, "task.read")) {
    return <p role="alert">You do not have access to tasks.</p>;
  }
  return <LoadedTaskDetails taskId={taskId} access={access.data} />;
}

function LoadedTaskDetails({
  taskId,
  access,
}: {
  taskId: string;
  access: CurrentAccess;
}) {
  const keys = taskKeys(access);
  const details = useQuery({
    queryKey: keys.detail(taskId),
    queryFn: ({ signal }) => gateway.getTaskCollaboration(taskId, signal),
    retry: false,
  });
  const history = useQuery({
    queryKey: [...keys.all, "review-history", taskId],
    queryFn: ({ signal }) => gateway.getTaskReviewHistory(taskId, signal),
    retry: false,
  });
  const subtasks = useQuery({
    queryKey: [...keys.all, "subtasks", taskId],
    queryFn: ({ signal }) =>
      gateway.listTasks({ parentTaskId: taskId, pageSize: 100 }, signal),
    retry: false,
  });
  const departments = useQuery({
    queryKey: [...keys.all, "assignable-departments"],
    queryFn: ({ signal }) => gateway.listAssignableDepartments(signal),
    enabled: hasGrant(access, "department.read"),
    retry: false,
    staleTime: 60_000,
  });
  const mutations = useTaskMutations(access);
  // The task list's Edit action links here with `?edit=1`; the form still
  // only opens for someone allowed to edit the task.
  const editRequested = useSearchParams().get("edit") === "1";
  const [editing, setEditing] = useState(editRequested);
  const [actionError, setActionError] = useState<string | null>(null);
  const [completionNote, setCompletionNote] = useState("");
  const [subtaskCreateOpen, setSubtaskCreateOpen] = useState(false);
  const editRef = useRef<HTMLElement>(null);

  const departmentNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const department of departments.data ?? [])
      names.set(department.id, department.name);
    if (access.department)
      names.set(access.department.id, access.department.name);
    for (const overseen of access.overseenDepartments ?? [])
      names.set(overseen.id, overseen.name);
    return names;
  }, [departments.data, access.department, access.overseenDepartments]);

  if (details.isPending) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        Loading task…
      </p>
    );
  }
  if (details.isError || !details.data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>The task could not be loaded.</AlertTitle>
        <Button variant="outline" onClick={() => void details.refetch()}>
          Try again
        </Button>
      </Alert>
    );
  }

  const { task, comments, activity, files } = details.data;
  const viewerId = access.userId;
  const assignedToViewer = isAssignee(task, viewerId);
  const readOnly = isReadOnlyTask(access, task);
  const canEdit = creatorGatedFor(access, "task.update")(task);
  const canAddSubtask = canCreateSubtaskFor(access, task);
  const canUpload = !readOnly && hasGrant(access, "task.attachment.create");
  // Status moves follow the server's lifecycle table: only the moves valid
  // from the current status, and only for people allowed to move the task.
  const statusMoves = canActOnAssignedTask(access, "task.update_status")(task)
    ? ASSIGNEE_TRANSITION_TARGETS[task.status]
    : [];
  const canStart =
    task.status === "TODO" && statusMoves.includes("IN_PROGRESS");
  const canResume =
    task.status === "BLOCKED" && statusMoves.includes("IN_PROGRESS");
  const canBlock = statusMoves.includes("BLOCKED");
  const canBackToTodo =
    task.status === "BLOCKED" && statusMoves.includes("TODO");
  const canCancel = statusMoves.includes("CANCELLED");
  const canSubmit =
    task.status === "IN_PROGRESS" &&
    canActOnAssignedTask(access, "task.submit")(task);
  const myAssignment = task.assignees.find((a) => a.id === viewerId);
  // Starting work also counts as accepting, so only a not-yet-started task
  // still offers the button.
  const canAccept =
    !!myAssignment &&
    !myAssignment.acceptedAt &&
    task.status === "TODO" &&
    canActOnAssignedTask(access, "task.update_status")(task);
  const designatedReviewer = task.reportTo?.id ?? task.createdBy?.id ?? null;
  const canReview =
    task.status === "UNDER_REVIEW" &&
    !readOnly &&
    hasGrant(access, "task.review") &&
    !assignedToViewer &&
    designatedReviewer === viewerId;

  const departmentName = task.departmentId
    ? (departmentNames.get(task.departmentId) ?? "Department")
    : task.workspaceId
      ? "Workspace"
      : "No department";
  const due = taskDueInfo(task, new Date());
  const items = task.checklistItems;
  const doneItems = items.filter((item) => item.completed).length;
  const viewer = viewerPerson(task, viewerId);

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "That change was not saved. Try again.",
      );
    }
  }

  function moveTo(status: TaskStatus) {
    void run(() => mutations.transition.mutateAsync({ id: task.id, status }));
  }

  function openEditor() {
    setEditing(true);
    requestAnimationFrame(() =>
      editRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }),
    );
  }

  return (
    <article className={styles.page}>
      <BackRow />

      <section aria-labelledby="task-title" className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroMain}>
            <div className={styles.chips}>
              <span className={styles.idChip}>{task.identifier}</span>
              <StatusChip status={task.status} />
              <span className={styles.chip} data-tone={task.priority}>
                <PriorityIcon priority={task.priority} />
                {TASK_PRIORITY_LABELS[task.priority]} priority
              </span>
              <span className={styles.chip} data-tone="type">
                {TASK_TYPE_LABELS[task.type]}
              </span>
              {task.reviewerUnresolved ? (
                <span className={styles.chip} data-tone="alert">
                  Reviewer needed
                </span>
              ) : null}
            </div>
            <h1 id="task-title" className={styles.title}>
              {task.title}
            </h1>
            <p className={styles.meta}>
              Created by{" "}
              <strong>
                {task.createdBy ? personName(task.createdBy) : "Unknown"}
              </strong>{" "}
              on {shortDate(task.createdAt)} · Last updated{" "}
              {sameEatDay(task.updatedAt, new Date().toISOString())
                ? clockTime(task.updatedAt)
                : dateAndTime(task.updatedAt)}
            </p>
            {task.parentTask ? (
              <p className={styles.meta}>
                Subtask of{" "}
                <Link href={`/tasks/${task.parentTask.id}` as Route}>
                  {task.parentTask.identifier} · {task.parentTask.title}
                </Link>
              </p>
            ) : null}
          </div>
          <div className={styles.heroActions}>
            {canEdit && !editing ? (
              <button
                type="button"
                className={styles.ghostButton}
                onClick={openEditor}
              >
                <Pencil aria-hidden="true" className="size-4" />
                Edit
              </button>
            ) : null}
            {canAccept ? (
              <button
                type="button"
                className={styles.ghostButton}
                onClick={() =>
                  void run(() => mutations.accept.mutateAsync(task.id))
                }
              >
                Accept task
              </button>
            ) : null}
            {canBlock ? (
              <button
                type="button"
                className={styles.ghostButton}
                onClick={() => moveTo("BLOCKED")}
              >
                <Ban aria-hidden="true" className="size-4" />
                Mark blocked
              </button>
            ) : null}
            {canCancel || canBackToTodo ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="More actions"
                  >
                    <MoreHorizontal
                      aria-hidden="true"
                      className="size-[18px]"
                    />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canBackToTodo ? (
                    <DropdownMenuItem onSelect={() => moveTo("TODO")}>
                      Move back to To do
                    </DropdownMenuItem>
                  ) : null}
                  {canCancel ? (
                    <DropdownMenuItem onSelect={() => moveTo("CANCELLED")}>
                      Cancel task
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {canSubmit ? (
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() =>
                  void run(async () => {
                    await mutations.submit.mutateAsync({
                      id: task.id,
                      completionNote,
                    });
                    setCompletionNote("");
                  })
                }
              >
                Submit for review
                <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            ) : canStart ? (
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => moveTo("IN_PROGRESS")}
              >
                Start task
                <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            ) : null}
          </div>
        </div>

        {actionError ? (
          <p role="alert" className={styles.error}>
            {actionError}
          </p>
        ) : null}

        {task.status === "BLOCKED" ? (
          <div role="status" className={styles.banner}>
            <span>
              <CircleAlert aria-hidden="true" className="size-[18px]" />
              This task is blocked. Add a comment so the reviewer knows what is
              holding it up.
            </span>
            {canResume ? (
              <button
                type="button"
                className={styles.bannerButton}
                onClick={() => moveTo("IN_PROGRESS")}
              >
                Unblock
              </button>
            ) : null}
          </div>
        ) : null}
        {task.status === "CANCELLED" ? (
          <div role="status" className={styles.banner} data-tone="muted">
            <span>
              <Ban aria-hidden="true" className="size-[18px]" />
              This task was cancelled.
            </span>
          </div>
        ) : null}

        {canSubmit ? (
          <div className={styles.noteField}>
            <label htmlFor="task-completion-note" className={styles.fieldLabel}>
              Final note for the reviewer <span>(optional)</span>
            </label>
            <textarea
              id="task-completion-note"
              className={styles.textarea}
              rows={3}
              value={completionNote}
              maxLength={5000}
              onChange={(event) => setCompletionNote(event.target.value)}
              placeholder="What was delivered, and anything the reviewer should know."
            />
          </div>
        ) : null}

        {task.completionNote || task.completedAt ? (
          <section aria-label="Completion" className={styles.completion}>
            {task.completedAt ? (
              <p>Completed {dateAndTime(task.completedAt)}</p>
            ) : null}
            {task.completionNote ? (
              <p>Final note: {task.completionNote}</p>
            ) : null}
          </section>
        ) : null}

        <Stepper status={task.status} />

        <div className={styles.facts}>
          <div className={styles.fact}>
            {task.assignees[0] ? (
              <Avatar person={task.assignees[0]} size="lg" />
            ) : (
              <span className={styles.factIcon} aria-hidden="true">
                <UserRound className="size-5" />
              </span>
            )}
            <span className={styles.factText}>
              <span className={styles.label}>Assignee</span>
              <span className={styles.factValue}>
                {task.assignees[0]
                  ? personName(task.assignees[0])
                  : "Nobody yet"}
              </span>
              {task.assignees.length > 1 ? (
                <span className={styles.factDetail}>
                  +{task.assignees.length - 1} more
                </span>
              ) : null}
            </span>
          </div>
          <div className={styles.fact}>
            <span className={styles.factIcon} aria-hidden="true">
              <Building2 className="size-5" />
            </span>
            <span className={styles.factText}>
              <span className={styles.label}>Department</span>
              <span className={styles.factValue}>{departmentName}</span>
            </span>
          </div>
          <div className={styles.fact}>
            <span
              className={styles.factIcon}
              data-tone={due.tone}
              aria-hidden="true"
            >
              <CalendarDays className="size-5" />
            </span>
            <span className={styles.factText}>
              <span className={styles.label}>Deadline</span>
              <span className={styles.factValue}>
                {task.dueAt ? weekdayDate(task.dueAt) : "No deadline"}
              </span>
              {due.detail ? (
                <span className={styles.factDetail} data-tone={due.tone}>
                  {due.detail}
                </span>
              ) : null}
            </span>
          </div>
          <div className={styles.fact}>
            <ProgressRing percent={task.progress} />
            <span className={styles.factText}>
              <span className={styles.label}>Progress</span>
              <span className={styles.factValue}>
                {task.progress === null
                  ? "Not tracked"
                  : `${task.progress}% complete`}
              </span>
              <span className={styles.factDetail}>
                {task.subtaskSummary
                  ? `${task.subtaskSummary.completed} of ${task.subtaskSummary.total} subtasks done`
                  : `${doneItems} of ${items.length} checkpoints`}
              </span>
            </span>
          </div>
        </div>
      </section>

      {editing && canEdit ? (
        <section
          ref={editRef}
          aria-labelledby="edit-heading"
          className={styles.card}
        >
          <h2 id="edit-heading" className={styles.cardTitle}>
            Edit task
          </h2>
          <TaskEditForm
            task={task}
            busy={mutations.update.isPending}
            onCancel={() => setEditing(false)}
            onSave={(values) =>
              run(async () => {
                await mutations.update.mutateAsync({ id: task.id, ...values });
                setEditing(false);
              })
            }
          />
        </section>
      ) : null}

      <div className={styles.columns}>
        <div className={styles.column}>
          <section
            aria-labelledby="description-heading"
            className={styles.card}
          >
            <div className={styles.cardHead}>
              <h2 id="description-heading" className={styles.cardTitle}>
                Description
              </h2>
              {canEdit && !editing ? (
                <button
                  type="button"
                  className={styles.textButton}
                  aria-label="Edit description"
                  onClick={openEditor}
                >
                  Edit
                </button>
              ) : null}
            </div>
            <p className={styles.description}>
              {task.description ?? "No description was provided for this task."}
            </p>
          </section>

          <TaskCheckpointsCard
            items={items}
            fromSubtasks={Boolean(task.subtaskSummary)}
            busy={mutations.addChecklistItem.isPending}
            actions={{
              canEditItems: canEdit || assignedToViewer,
              canToggleItems: canActOnAssignedTask(
                access,
                "task.update_progress",
              )(task),
              currentUserId: viewerId,
              canManageUnattributedItems:
                !readOnly && hasGrant(access, "task.update"),
              addItem: (description) =>
                mutations.addChecklistItem.mutateAsync({
                  id: task.id,
                  description,
                }),
              removeItem: (itemId) =>
                mutations.removeChecklistItem.mutateAsync({
                  id: task.id,
                  itemId,
                }),
              reorderItems: (orderedItemIds) =>
                mutations.reorderChecklistItems.mutateAsync({
                  id: task.id,
                  orderedItemIds,
                }),
              toggleItem: (itemId, completed) =>
                mutations.toggleChecklistItem.mutateAsync({
                  id: task.id,
                  itemId,
                  completed,
                }),
            }}
          />

          {subtasks.isPending ? null : (
            <SubtasksPanel
              subtasks={subtasks.data?.items ?? []}
              failed={subtasks.isError}
              {...(canAddSubtask
                ? { onAdd: () => setSubtaskCreateOpen(true) }
                : {})}
            />
          )}
          {canAddSubtask ? (
            <CreateTaskDialog
              open={subtaskCreateOpen}
              onOpenChange={setSubtaskCreateOpen}
              departments={
                task.departmentId
                  ? [
                      {
                        id: task.departmentId,
                        name:
                          departmentNames.get(task.departmentId) ??
                          "This task's department",
                      },
                    ]
                  : []
              }
              departmentLocked
              parentTaskId={task.id}
              loadEligibleAssignees={(departmentId, signal) =>
                gateway.listEligibleAssignees(departmentId, signal)
              }
              onCreate={(values) =>
                mutations.create.mutateAsync({
                  ...values,
                  parentTaskId: task.id,
                })
              }
              onUploadAttachment={(id, file) =>
                mutations.upload.mutateAsync({ id, file })
              }
              onCreated={() => {
                void subtasks.refetch();
                void details.refetch();
              }}
            />
          ) : null}

          {task.status === "UNDER_REVIEW" ? (
            <ReviewPanel
              task={task}
              canReview={canReview}
              busy={mutations.review.isPending}
              onReview={(outcome, note) =>
                run(() =>
                  mutations.review.mutateAsync({
                    id: task.id,
                    outcome,
                    note: note ?? "",
                  }),
                )
              }
            />
          ) : null}

          <CommentsPanel
            comments={comments}
            viewer={viewer}
            canComment={!readOnly && hasGrant(access, "task.comment.create")}
            canAttach={canUpload}
            busy={mutations.comment.isPending}
            uploading={mutations.upload.isPending}
            onAdd={(content) =>
              run(() => mutations.comment.mutateAsync({ id: task.id, content }))
            }
            onAttach={(file) =>
              run(() => mutations.upload.mutateAsync({ id: task.id, file }))
            }
          />

          <ActivityTimeline
            items={activity}
            history={history.data ?? []}
            historyLoading={history.isPending}
            historyFailed={history.isError}
          />
        </div>

        <aside className={styles.column} aria-label="Task details">
          <DetailsCard
            task={task}
            departmentName={departmentName}
            dueTone={due.tone}
            {...(canEdit ? { onLink: openEditor } : {})}
          />

          <PeopleCard
            task={task}
            canManage={canManageAssigneesFor(access)(task)}
            canChangeReviewer={access.role === "SUPER_ADMIN"}
            assigneeBusy={
              mutations.addAssignee.isPending ||
              mutations.removeAssignee.isPending
            }
            reviewerBusy={mutations.setReportTo.isPending}
            onAdd={(userId) =>
              run(() =>
                mutations.addAssignee.mutateAsync({ id: task.id, userId }),
              )
            }
            onRemove={(userId) =>
              run(() =>
                mutations.removeAssignee.mutateAsync({ id: task.id, userId }),
              )
            }
            onChangeReviewer={(reviewerId, reason) =>
              mutations.setReportTo.mutateAsync({
                id: task.id,
                reviewerId,
                reason,
              })
            }
          />

          <FilesPanel
            files={files}
            taskId={task.id}
            canUpload={canUpload}
            uploading={mutations.upload.isPending}
            onUpload={(file) =>
              run(() => mutations.upload.mutateAsync({ id: task.id, file }))
            }
          />
        </aside>
      </div>
    </article>
  );
}

/** "Back to tasks" returns to the list the user came from (keeping its
 * search and filters), and copies a link to this task. */
function BackRow() {
  const router = useRouter();
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  return (
    <div className={styles.backRow}>
      <button
        type="button"
        className={styles.ghostButton}
        onClick={() => {
          const trail = readTrail(window.sessionStorage);
          if (hasInAppPrevious(trail)) router.back();
          else router.push("/tasks");
        }}
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Back to tasks
      </button>
      <div>
        <span role="status" className={styles.copied}>
          {copied === "ok"
            ? "Link copied"
            : copied === "failed"
              ? "Could not copy the link"
              : ""}
        </span>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Copy link to task"
          onClick={() => {
            const clipboard = navigator.clipboard as Clipboard | undefined;
            if (!clipboard) {
              setCopied("failed");
              return;
            }
            void clipboard
              .writeText(window.location.href)
              .then(() => setCopied("ok"))
              .catch(() => setCopied("failed"));
          }}
        >
          <Link2 aria-hidden="true" className="size-4" />
        </button>
      </div>
    </div>
  );
}

function StatusChip({ status }: { status: TaskStatus }) {
  return (
    <span className={styles.chip} data-tone={status}>
      <span className={styles.chipDot} aria-hidden="true" />
      {TASK_STATUS_LABELS[status]}
    </span>
  );
}

function PriorityIcon({ priority }: { priority: TaskPriority }) {
  const Icon =
    priority === "URGENT"
      ? ChevronsUp
      : priority === "HIGH"
        ? ArrowUp
        : priority === "LOW"
          ? ArrowDown
          : Equal;
  return <Icon aria-hidden="true" className="size-3" strokeWidth={2.6} />;
}

function Stepper({ status }: { status: TaskStatus }) {
  const current = STEPS.findIndex((step) => step.statuses.includes(status));
  return (
    <ol aria-label="Workflow" className={styles.stepper}>
      {STEPS.map((step, index) => {
        const state =
          status === "COMPLETED"
            ? "done"
            : index < current
              ? "done"
              : index === current
                ? "current"
                : "todo";
        return (
          <li
            key={step.label}
            className={styles.step}
            data-state={state}
            aria-current={state === "current" ? "step" : undefined}
          >
            <span className={styles.stepInner}>
              <span className={styles.stepDot} aria-hidden="true">
                {state === "done" ? "✓" : index + 1}
              </span>
              <span className={styles.stepLabel}>
                {step.label}
                {state === "done" ? (
                  <span className={styles.srOnly}> (done)</span>
                ) : null}
              </span>
            </span>
            {index < STEPS.length - 1 ? (
              <span className={styles.stepBar} aria-hidden="true" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function ProgressRing({ percent }: { percent: number | null }) {
  const circumference = 2 * Math.PI * 18;
  const value = percent ?? 0;
  return (
    <svg
      role="progressbar"
      aria-label="Task progress"
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent === null
        ? { "aria-valuetext": "Not tracked" }
        : { "aria-valuenow": percent })}
      width="44"
      height="44"
      viewBox="0 0 44 44"
      className={styles.ring}
    >
      <circle
        cx="22"
        cy="22"
        r="18"
        fill="none"
        strokeWidth="5"
        className={styles.ringTrack}
      />
      {value > 0 ? (
        <circle
          cx="22"
          cy="22"
          r="18"
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${((circumference * value) / 100).toFixed(1)} ${circumference.toFixed(1)}`}
          className={styles.ringFill}
        />
      ) : null}
    </svg>
  );
}

function Avatar({
  person,
  size,
  me,
}: {
  person: Pick<TaskPerson, "id" | "firstName" | "lastName" | "email">;
  size?: "sm" | "lg";
  me?: boolean;
}) {
  return (
    <span
      className={styles.avatar}
      data-size={size}
      data-tone={me ? "me" : avatarTone(person.id)}
      aria-hidden="true"
    >
      {personInitials(person)}
    </span>
  );
}

/** The viewer, when they appear on this task (to label their own avatar). */
function viewerPerson(task: Task, viewerId: string): TaskPerson | null {
  const candidates: Array<TaskPerson | null> = [
    ...task.assignees,
    task.createdBy,
    task.reportTo,
  ];
  return candidates.find((person) => person?.id === viewerId) ?? null;
}

function DetailsCard({
  task,
  departmentName,
  dueTone,
  onLink,
}: {
  task: Task;
  departmentName: string;
  dueTone: string;
  /** Present when the viewer may edit: "Link an event" opens the editor. */
  onLink?: () => void;
}) {
  const related = (value: { name: string } | null, label: string): ReactNode =>
    value ? (
      value.name
    ) : onLink ? (
      <button type="button" className={styles.linkButton} onClick={onLink}>
        {label}
      </button>
    ) : (
      "None"
    );
  return (
    <section aria-labelledby="details-heading" className={styles.card}>
      <h2 id="details-heading" className={styles.cardTitle}>
        Details
      </h2>
      <dl className={styles.dl}>
        <div className={styles.dlRow}>
          <dt>Status</dt>
          <dd>
            <StatusChip status={task.status} />
          </dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Priority</dt>
          <dd className={styles.priority} data-tone={task.priority}>
            <PriorityIcon priority={task.priority} />
            {TASK_PRIORITY_LABELS[task.priority]}
          </dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Type</dt>
          <dd>{TASK_TYPE_LABELS[task.type]}</dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Department</dt>
          <dd>{departmentName}</dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Start</dt>
          <dd>{task.startAt ? weekdayDate(task.startAt) : "Not set"}</dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Deadline</dt>
          <dd data-tone={task.dueAt ? dueTone : undefined}>
            {task.dueAt ? weekdayDate(task.dueAt) : "No deadline"}
          </dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Related event</dt>
          <dd>{related(task.relatedEvent, "Link an event")}</dd>
        </div>
        <div className={styles.dlRow}>
          <dt>Related campaign</dt>
          <dd>{related(task.relatedCampaign, "Link a campaign")}</dd>
        </div>
      </dl>
    </section>
  );
}

function TaskEditForm({
  task,
  busy,
  onCancel,
  onSave,
}: {
  task: Task;
  busy: boolean;
  onCancel: () => void;
  onSave: (values: {
    title: string;
    description: string | null;
    priority: TaskPriority;
    type: TaskType;
    startAt: string | null;
    dueAt: string | null;
    relatedEventId: string | null;
    relatedCampaignId: string | null;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [type, setType] = useState<TaskType>(task.type);
  const [startAt, setStartAt] = useState(
    task.startAt ? task.startAt.slice(0, 10) : "",
  );
  const [dueAt, setDueAt] = useState(task.dueAt ? task.dueAt.slice(0, 10) : "");
  const [relatedEventId, setRelatedEventId] = useState(
    task.relatedEvent?.id ?? "",
  );
  const [relatedCampaignId, setRelatedCampaignId] = useState(
    task.relatedCampaign?.id ?? "",
  );
  const [error, setError] = useState<string | null>(null);
  const events = useQuery({
    queryKey: ["task-edit-events"],
    queryFn: ({ signal }) =>
      listEvents({ pageSize: 100 }, signal).then((page) =>
        page.items.map((event) => ({ id: event.id, name: event.name })),
      ),
    retry: false,
    staleTime: 60_000,
  });
  const campaigns = useQuery({
    queryKey: ["task-edit-campaigns"],
    queryFn: ({ signal }) =>
      listCampaigns({ pageSize: 100 }, signal).then((page) =>
        page.items.map((campaign) => ({
          id: campaign.id,
          name: campaign.name,
        })),
      ),
    retry: false,
    staleTime: 60_000,
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (title.trim() === "") return setError("Enter a task name.");
    if (startAt !== "" && dueAt !== "" && startAt > dueAt)
      return setError("The start date must be on or before the target date.");
    setError(null);
    void onSave({
      title: title.trim(),
      description: description.trim() === "" ? null : description.trim(),
      priority,
      type,
      startAt: startAt === "" ? null : `${startAt}T00:00:00.000Z`,
      dueAt: dueAt === "" ? null : `${dueAt}T00:00:00.000Z`,
      relatedEventId: relatedEventId === "" ? null : relatedEventId,
      relatedCampaignId: relatedCampaignId === "" ? null : relatedCampaignId,
    });
  }

  return (
    <form
      aria-label="Edit task"
      className={styles.editForm}
      onSubmit={submit}
      noValidate
    >
      {error ? (
        <p role="alert" className={`${styles.error} ${styles.wide}`}>
          {error}
        </p>
      ) : null}
      <div className={`${styles.editField} ${styles.wide}`}>
        <label htmlFor="edit-task-title" className={styles.fieldLabel}>
          Task name *
        </label>
        <input
          id="edit-task-title"
          className={styles.input}
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className={`${styles.editField} ${styles.wide}`}>
        <label htmlFor="edit-task-description" className={styles.fieldLabel}>
          Description
        </label>
        <textarea
          id="edit-task-description"
          className={styles.textarea}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className={styles.editField}>
        <label htmlFor="edit-task-priority" className={styles.fieldLabel}>
          Priority
        </label>
        <Select
          value={priority}
          onValueChange={(value) => setPriority(value as TaskPriority)}
        >
          <SelectTrigger id="edit-task-priority" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRIORITIES.map((value) => (
              <SelectItem key={value} value={value}>
                {TASK_PRIORITY_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={styles.editField}>
        <label htmlFor="edit-task-type" className={styles.fieldLabel}>
          Task type
        </label>
        <Select
          value={type}
          onValueChange={(value) => setType(value as TaskType)}
        >
          <SelectTrigger id="edit-task-type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TASK_TYPES.map((value) => (
              <SelectItem key={value} value={value}>
                {TASK_TYPE_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={styles.editField}>
        <label htmlFor="edit-task-start" className={styles.fieldLabel}>
          Start date
        </label>
        <input
          id="edit-task-start"
          type="date"
          className={styles.input}
          value={startAt}
          onChange={(event) => setStartAt(event.target.value)}
        />
      </div>
      <div className={styles.editField}>
        <label htmlFor="edit-task-due" className={styles.fieldLabel}>
          Target date
        </label>
        <input
          id="edit-task-due"
          type="date"
          className={styles.input}
          value={dueAt}
          onChange={(event) => setDueAt(event.target.value)}
        />
      </div>
      <div className={styles.editField}>
        <label htmlFor="edit-task-event" className={styles.fieldLabel}>
          Related event
        </label>
        <Select
          value={relatedEventId || NO_RELATED}
          onValueChange={(value) =>
            setRelatedEventId(value === NO_RELATED ? "" : value)
          }
        >
          <SelectTrigger id="edit-task-event" className="w-full">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_RELATED}>None</SelectItem>
            {(events.data ?? []).map((event) => (
              <SelectItem key={event.id} value={event.id}>
                {event.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={styles.editField}>
        <label htmlFor="edit-task-campaign" className={styles.fieldLabel}>
          Related campaign
        </label>
        <Select
          value={relatedCampaignId || NO_RELATED}
          onValueChange={(value) =>
            setRelatedCampaignId(value === NO_RELATED ? "" : value)
          }
        >
          <SelectTrigger id="edit-task-campaign" className="w-full">
            <SelectValue placeholder="None" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_RELATED}>None</SelectItem>
            {(campaigns.data ?? []).map((campaign) => (
              <SelectItem key={campaign.id} value={campaign.id}>
                {campaign.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className={`${styles.formActions} ${styles.wide}`}>
        <button type="submit" className={styles.primaryButton} disabled={busy}>
          Save changes
        </button>
        <button type="button" className={styles.ghostButton} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ReviewPanel({
  task,
  canReview,
  busy,
  onReview,
}: {
  task: Task;
  canReview: boolean;
  busy: boolean;
  onReview: (
    outcome: "APPROVED" | "CHANGES_REQUESTED",
    note?: string,
  ) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  if (task.status !== "UNDER_REVIEW") return null;
  return (
    <section aria-labelledby="review-heading" className={styles.card}>
      <h2 id="review-heading" className={styles.cardTitle}>
        Review
      </h2>
      {!canReview ? (
        <p className={styles.muted}>
          {task.reviewerUnresolved
            ? "This task needs a reviewer before it can be approved. A Super Admin can name one."
            : `Awaiting review by ${task.reportTo ? personName(task.reportTo) : "the designated reviewer"}.`}
        </p>
      ) : (
        <>
          <label htmlFor="review-note" className={styles.fieldLabel}>
            Feedback <span>(required to request changes)</span>
          </label>
          <textarea
            id="review-note"
            className={styles.textarea}
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className={styles.reviewActions}>
            <button
              type="button"
              className={styles.primaryButton}
              disabled={busy}
              onClick={() => void onReview("APPROVED")}
            >
              Approve
            </button>
            <button
              type="button"
              className={styles.ghostButton}
              disabled={busy || note.trim() === ""}
              onClick={() => void onReview("CHANGES_REQUESTED", note.trim())}
            >
              Request changes
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function SubtasksPanel({
  subtasks,
  failed,
  onAdd,
}: {
  subtasks: readonly Task[];
  failed: boolean;
  /** Present only when the viewer may create a subtask under this task. */
  onAdd?: () => void;
}) {
  return (
    <section aria-labelledby="subtasks-heading" className={styles.card}>
      <div className={styles.cardHead}>
        <h2 id="subtasks-heading" className={styles.cardTitle}>
          Subtasks
        </h2>
        {onAdd ? (
          <button type="button" className={styles.smallButton} onClick={onAdd}>
            <Plus aria-hidden="true" className="size-3.5" strokeWidth={2.4} />
            Add subtask
          </button>
        ) : null}
      </div>
      {failed ? (
        <p role="alert" className={styles.error}>
          Subtasks could not be loaded.
        </p>
      ) : subtasks.length === 0 ? (
        <div className={styles.empty}>
          <span className={styles.emptyIcon} aria-hidden="true">
            <ListTodo className="size-[18px]" />
          </span>
          <span>
            <strong>No subtasks yet</strong>
            <span>
              Split bigger work into subtasks with their own owner and deadline.
            </span>
          </span>
        </div>
      ) : (
        <ul className={styles.subtaskList}>
          {subtasks.map((subtask) => (
            <li key={subtask.id} className={styles.subtaskRow}>
              <Link href={`/tasks/${subtask.id}` as Route}>
                <span>{subtask.identifier}</span>
                {subtask.title}
              </Link>
              <span className={styles.subtaskMeta}>
                <StatusChip status={subtask.status} />
                {subtask.progress === null
                  ? "Not tracked"
                  : `${subtask.progress}%`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CommentsPanel({
  comments,
  viewer,
  canComment,
  canAttach,
  busy,
  uploading,
  onAdd,
  onAttach,
}: {
  comments: readonly TaskComment[];
  viewer: TaskPerson | null;
  canComment: boolean;
  canAttach: boolean;
  busy: boolean;
  uploading: boolean;
  onAdd: (content: string) => Promise<void>;
  onAttach: (file: File) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [attachError, setAttachError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <section aria-labelledby="comments-heading" className={styles.card}>
      <h2 id="comments-heading" className={styles.cardTitle}>
        Comments <small>· {comments.length}</small>
      </h2>
      {comments.length > 0 ? (
        <ul className={styles.commentList}>
          {comments.map((comment) => (
            <li key={comment.id} className={styles.comment}>
              {comment.author ? (
                <Avatar person={comment.author} />
              ) : (
                <span
                  className={styles.avatar}
                  data-tone="1"
                  aria-hidden="true"
                >
                  ?
                </span>
              )}
              <div className={styles.commentBody}>
                <strong>
                  {comment.author ? personName(comment.author) : "Former user"}
                  <time dateTime={comment.createdAt}>
                    {dateAndTime(comment.createdAt)}
                  </time>
                </strong>
                <p>{comment.content}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {canComment ? (
        <form
          aria-label="Add comment"
          className={styles.composer}
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim() === "") return;
            void onAdd(draft.trim()).then(() => setDraft(""));
          }}
        >
          {viewer ? (
            <Avatar person={viewer} me />
          ) : (
            <span className={styles.avatar} data-tone="me" aria-hidden="true">
              <UserRound className="size-4" />
            </span>
          )}
          <div className={styles.composerBox}>
            <label htmlFor="comment-draft" className={styles.srOnly}>
              Add a comment
            </label>
            <textarea
              id="comment-draft"
              rows={3}
              value={draft}
              placeholder="Write a comment…"
              onChange={(event) => setDraft(event.target.value)}
            />
            <div className={styles.composerBar}>
              <div>
                {canAttach ? (
                  <>
                    <button
                      type="button"
                      className={styles.rowIcon}
                      aria-label="Attach a file to this task"
                      disabled={uploading}
                      onClick={() => fileInput.current?.click()}
                    >
                      <Paperclip aria-hidden="true" className="size-4" />
                    </button>
                    <input
                      ref={fileInput}
                      type="file"
                      className={styles.srOnly}
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        const problem = attachmentProblem(file);
                        setAttachError(problem);
                        if (!problem) void onAttach(file);
                      }}
                    />
                  </>
                ) : null}
              </div>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy}
              >
                Post comment
              </button>
            </div>
          </div>
        </form>
      ) : comments.length === 0 ? (
        <p className={styles.muted}>No comments yet.</p>
      ) : null}
      {attachError ? (
        <p role="alert" className={styles.error}>
          {attachError}
        </p>
      ) : null}
    </section>
  );
}

function FilesPanel({
  files,
  taskId,
  canUpload,
  uploading,
  onUpload,
}: {
  files: readonly ManagedFile[];
  taskId: string;
  canUpload: boolean;
  uploading: boolean;
  onUpload: (file: File) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  function queueFiles(picked: File[]) {
    const problems = picked
      .map((file) => attachmentProblem(file))
      .filter((problem): problem is string => problem !== null);
    if (problems.length > 0) {
      setError(problems.join("; "));
      return;
    }
    setError(null);
    void (async () => {
      for (const file of picked) await onUpload(file);
    })();
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    if (uploading) return;
    queueFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <section aria-labelledby="files-heading" className={styles.card}>
      <div className={styles.cardHead}>
        <h2 id="files-heading" className={styles.cardTitle}>
          Attachments
        </h2>
        <span className={styles.muted}>
          {files.length} {files.length === 1 ? "file" : "files"}
        </span>
      </div>
      {canUpload ? (
        <label
          className={styles.dropzone}
          data-dragging={dragging ? "" : undefined}
          aria-disabled={uploading}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <span className={styles.dropIcon} aria-hidden="true">
            <Upload className="size-5" />
          </span>
          <span className={styles.dropTitle} aria-hidden="true">
            Drop files or <u>browse</u>
          </span>
          <span className={styles.dropHint}>
            {uploading
              ? "Uploading…"
              : "PDF, Word, Excel, PNG, JPG, WEBP, GIF or text · up to 100 MB each"}
          </span>
          <input
            type="file"
            multiple
            className={styles.srOnly}
            aria-label="Choose files"
            disabled={uploading}
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = "";
              queueFiles(picked);
            }}
          />
        </label>
      ) : null}
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {files.length === 0 ? (
        canUpload ? null : (
          <p className={styles.muted}>No attachments.</p>
        )
      ) : (
        <ul className={styles.fileList}>
          {files.map((file) => (
            <li key={file.id} className={styles.fileRow}>
              <span>{file.filename}</span>
              <button
                type="button"
                className={styles.smallButton}
                onClick={() =>
                  void gateway
                    .getTaskFileDownloadGrant(taskId, file.id)
                    .then((grant) =>
                      window.open(grant.url, "_blank", "noopener"),
                    )
                    .catch(() =>
                      setError("The file could not be downloaded. Try again."),
                    )
                }
              >
                Download
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type ActivityTab = "all" | "updates" | "review";

function ActivityTimeline({
  items,
  history,
  historyLoading,
  historyFailed,
}: {
  items: readonly TaskActivity[];
  history: readonly TaskActivity[];
  historyLoading: boolean;
  historyFailed: boolean;
}) {
  const [tab, setTab] = useState<ActivityTab>("all");
  const source =
    tab === "review"
      ? history
      : tab === "updates"
        ? items.filter((item) => !REVIEW_ACTIVITY.has(item.type))
        : items;
  // Newest first.
  const ordered = [...source].sort((a, b) =>
    b.occurredAt.localeCompare(a.occurredAt),
  );
  const tabs: Array<[ActivityTab, string]> = [
    ["all", "All"],
    ["updates", "Updates"],
    ["review", "Review history"],
  ];
  return (
    <section aria-labelledby="activity-heading" className={styles.card}>
      <div className={styles.cardHead}>
        <h2 id="activity-heading" className={styles.cardTitle}>
          Activity
        </h2>
        <div role="group" aria-label="Filter activity" className={styles.tabs}>
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={styles.tab}
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === "review" && historyLoading ? (
        <p role="status" className={styles.muted}>
          Loading review history…
        </p>
      ) : tab === "review" && historyFailed ? (
        <p role="alert" className={styles.error}>
          Review history could not be loaded.
        </p>
      ) : ordered.length === 0 ? (
        <p className={styles.muted}>
          {tab === "review"
            ? "No submissions or reviews yet."
            : "No activity recorded yet."}
        </p>
      ) : (
        <ol className={styles.timeline}>
          {ordered.map((item, index) => (
            <li key={item.id} className={styles.timelineItem}>
              <span className={styles.rail}>
                {item.actor ? (
                  <Avatar person={item.actor} size="sm" />
                ) : (
                  <span
                    className={styles.avatar}
                    data-size="sm"
                    data-tone="1"
                    aria-hidden="true"
                  >
                    <Pencil className="size-3.5" />
                  </span>
                )}
                {index < ordered.length - 1 ? (
                  <span className={styles.railLine} aria-hidden="true" />
                ) : null}
              </span>
              <div className={styles.timelineBody}>
                <p>
                  <strong>
                    {item.actor ? personName(item.actor) : "System"}
                  </strong>{" "}
                  {activityLine(item)}
                </p>
                <time dateTime={item.occurredAt}>
                  {dateAndTime(item.occurredAt)}
                </time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** A plain sentence for one recorded activity. Unknown types stay truthful. */
export function activityLine(item: TaskActivity): string {
  const details = (item.details ?? {}) as Record<string, unknown>;
  const text = (key: string) =>
    typeof details[key] === "string" ? (details[key] as string) : "";
  switch (item.type) {
    case "CREATED":
      return "created the task";
    case "UPDATED":
      return "updated the task";
    case "ASSIGNEE_ADDED":
      return "added an assignee";
    case "ASSIGNEE_REMOVED":
      return "removed an assignee";
    case "STATUS_CHANGED":
      return `changed the status${text("from") && text("to") ? ` from ${TASK_STATUS_LABELS[text("from") as keyof typeof TASK_STATUS_LABELS] ?? text("from")} to ${TASK_STATUS_LABELS[text("to") as keyof typeof TASK_STATUS_LABELS] ?? text("to")}` : ""}`;
    case "SUBMITTED_FOR_REVIEW":
      return "submitted the work for review";
    case "REVIEW_RECORDED": {
      const outcome =
        details.outcome === "APPROVED"
          ? "approved the work"
          : "requested changes";
      const note =
        typeof details.note === "string" && details.note
          ? `: "${details.note}"`
          : "";
      return `${outcome}${note}`;
    }
    case "REPORT_TO_CHANGED": {
      const reason =
        typeof details.reason === "string" && details.reason
          ? ` (${details.reason})`
          : "";
      return `changed the reviewer${reason}`;
    }
    case "COMMENT_ADDED":
      return "commented";
    case "ATTACHMENT_ADDED":
      return "attached a file";
    case "PROGRESS_UPDATED":
      return "updated the progress";
    case "CHECKLIST_ITEM_ADDED":
      return "added a checkpoint";
    case "CHECKLIST_ITEM_UPDATED":
      return "edited a checkpoint";
    case "CHECKLIST_ITEM_COMPLETED":
      return "completed a checkpoint";
    case "CHECKLIST_ITEM_REOPENED":
      return "reopened a checkpoint";
    case "CHECKLIST_ITEM_REMOVED":
      return "removed a checkpoint";
    case "CHECKLIST_ITEM_REORDERED":
      return "reordered the checkpoints";
    case "SUBTASK_ADDED":
      return "added a subtask";
    case "SUBTASK_UPDATED":
      return "updated a subtask";
    default:
      return String(item.type).toLowerCase().replaceAll("_", " ");
  }
}

/**
 * Assignees and the reviewer. Adding or removing assignees follows the same
 * rules as before: only people allowed to manage assignees see the controls,
 * and the server enforces the department and role limits. Only Super Admin
 * may change the reviewer, with a required reason that is recorded in the
 * activity log and the audit trail.
 */
function PeopleCard({
  task,
  canManage,
  canChangeReviewer,
  assigneeBusy,
  reviewerBusy,
  onAdd,
  onRemove,
  onChangeReviewer,
}: {
  task: Task;
  canManage: boolean;
  canChangeReviewer: boolean;
  assigneeBusy: boolean;
  reviewerBusy: boolean;
  onAdd: (userId: string) => Promise<void>;
  onRemove: (userId: string) => Promise<void>;
  onChangeReviewer: (reviewerId: string, reason: string) => Promise<unknown>;
}) {
  const assignedIds = new Set(task.assignees.map((person) => person.id));
  const candidates = useQuery({
    queryKey: ["task-assignee-candidates", task.departmentId],
    // A task in a department offers that department's staff; a task that is
    // only connected to a workspace offers the directory, as the dialog did.
    queryFn: async ({ signal }) =>
      task.departmentId
        ? gateway.listEligibleAssignees(task.departmentId, signal)
        : (await gateway.listAssignableTaskUsers(signal)).map((user) => ({
            id: user.id,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
          })),
    enabled: canManage,
    retry: false,
    staleTime: 30_000,
  });
  const options = (candidates.data ?? []).filter(
    (person) => !assignedIds.has(person.id),
  );
  const reviewer = task.reportTo;
  return (
    <section aria-labelledby="people-heading" className={styles.card}>
      <h2 id="people-heading" className={styles.cardTitle}>
        People
      </h2>
      <div className={styles.group}>
        <h3 className={styles.label} id="assignees-heading">
          Assignees
        </h3>
        {task.assignees.length === 0 ? (
          <p className={styles.muted}>Nobody is assigned yet.</p>
        ) : (
          <ul className={styles.personList} aria-labelledby="assignees-heading">
            {task.assignees.map((person) => (
              <li key={person.id} className={styles.person}>
                <Avatar person={person} />
                <span className={styles.personText}>
                  <span className={styles.personName}>
                    {personName(person)}
                  </span>
                  {person.acceptedAt ? (
                    <span className={styles.personSub} data-tone="ok">
                      Accepted ·{" "}
                      {sameEatDay(person.acceptedAt, new Date().toISOString())
                        ? clockTime(person.acceptedAt)
                        : dateAndTime(person.acceptedAt)}
                    </span>
                  ) : (
                    <span className={styles.personSub}>Not accepted yet</span>
                  )}
                </span>
                {canManage ? (
                  <button
                    type="button"
                    className={`${styles.textButton} ${styles.dangerText}`}
                    disabled={assigneeBusy}
                    aria-label={`Remove ${personName(person)}`}
                    onClick={() => void onRemove(person.id)}
                  >
                    Remove
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canManage ? (
          <>
            <label htmlFor="add-assignee" className={styles.srOnly}>
              Add assignee
            </label>
            <Select
              value=""
              onValueChange={(value) => void onAdd(value)}
              disabled={assigneeBusy || options.length === 0}
            >
              <SelectTrigger
                id="add-assignee"
                aria-label="Add assignee"
                className={styles.select}
              >
                <SelectValue
                  placeholder={
                    candidates.isPending
                      ? "Loading people…"
                      : options.length === 0
                        ? "No one else can be added"
                        : "+ Add assignee"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {options.map((person) => (
                  <SelectItem key={person.id} value={person.id}>
                    {personName(person)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        ) : null}
      </div>

      <div className={styles.divider} />

      <div className={styles.group}>
        <h3 className={styles.label}>Reviewer</h3>
        <ReviewerRow
          task={task}
          reviewer={reviewer}
          canChange={canChangeReviewer}
          busy={reviewerBusy}
          onChange={onChangeReviewer}
        />
      </div>
    </section>
  );
}

function ReviewerRow({
  task,
  reviewer,
  canChange,
  busy,
  onChange,
}: {
  task: Task;
  reviewer: TaskPerson | null;
  canChange: boolean;
  busy: boolean;
  onChange: (reviewerId: string, reason: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [reviewerId, setReviewerId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const candidates = useQuery({
    queryKey: ["task-reviewer-candidates", task.departmentId],
    queryFn: ({ signal }) =>
      gateway.listEligibleRecipients(task.departmentId!, signal),
    enabled: canChange && open && task.departmentId !== null,
    retry: false,
    staleTime: 60_000,
  });
  const options = (candidates.data ?? []).filter(
    (person) => person.id !== reviewer?.id,
  );
  const subtitle = reviewer
    ? reviewer.id === task.createdBy?.id
      ? "Also created this task"
      : "Receives the submitted work"
    : task.reviewerUnresolved
      ? "Needs a Super Admin to name one"
      : "Not set (task from before reviewers)";

  async function submit() {
    setError(null);
    try {
      await onChange(reviewerId, reason.trim());
      setOpen(false);
      setReviewerId("");
      setReason("");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The reviewer was not changed. Try again.",
      );
    }
  }

  return (
    <>
      <div className={styles.person}>
        {reviewer ? (
          <Avatar person={reviewer} />
        ) : (
          <span className={styles.avatar} data-tone="4" aria-hidden="true">
            <CircleAlert className="size-4" />
          </span>
        )}
        <span className={styles.personText}>
          <span className={styles.personName}>
            {reviewer ? personName(reviewer) : "No reviewer"}
          </span>
          <span
            className={styles.personSub}
            data-tone={
              !reviewer && task.reviewerUnresolved ? "alert" : undefined
            }
          >
            {subtitle}
          </span>
        </span>
        {canChange ? (
          <button
            type="button"
            className={styles.smallButton}
            aria-expanded={open}
            aria-controls="reviewer-change"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Cancel" : "Change"}
          </button>
        ) : null}
      </div>
      {canChange && open ? (
        <div id="reviewer-change" className={styles.reviewerForm}>
          <label htmlFor="new-reviewer" className={styles.fieldLabel}>
            New reviewer
          </label>
          <Select value={reviewerId} onValueChange={setReviewerId}>
            <SelectTrigger id="new-reviewer" className={styles.select}>
              <SelectValue
                placeholder={
                  candidates.isPending ? "Loading…" : "Choose a reviewer"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {options.map((person) => (
                <SelectItem key={person.id} value={person.id}>
                  {personName(person)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label htmlFor="reviewer-reason" className={styles.fieldLabel}>
            Reason <span>(required)</span>
          </label>
          <textarea
            id="reviewer-reason"
            className={styles.textarea}
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          {error ? (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          ) : null}
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy || reviewerId === "" || reason.trim() === ""}
            onClick={() => void submit()}
          >
            Change reviewer
          </button>
        </div>
      ) : null}
    </>
  );
}
