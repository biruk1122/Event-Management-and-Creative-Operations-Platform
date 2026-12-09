import type { ListTasksParams } from "../api/tasks-gateway";
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  personName,
  type Task,
  type TaskPerson,
  type TaskPriority,
  type TaskStatus,
} from "./tasks-types";

/**
 * The Tasks list page's view state, kept in the URL so the back button from a
 * task's page returns to the same filters, sort, view and page.
 */
export const TASK_LIST_SORTS = ["DUE_AT", "PRIORITY", "CREATED"] as const;
export type TaskListSort = (typeof TASK_LIST_SORTS)[number];
export const TASK_LIST_SORT_LABELS: Record<TaskListSort, string> = {
  DUE_AT: "Deadline",
  PRIORITY: "Priority",
  CREATED: "Newest first",
};

/** A real status, or the derived "Overdue" (open and past its deadline). */
export type TaskListStatusFilter = TaskStatus | "OVERDUE";

/**
 * "Everyone", one of the viewer's own relations to a task, or one person.
 * People are encoded as `user:<id>`.
 */
export type TaskListAssigneeFilter =
  "me" | "created" | "reporting" | "reviewer" | `user:${string}`;

export interface TaskListView {
  search: string;
  status: TaskListStatusFilter | null;
  priority: TaskPriority | null;
  departmentId: string | null;
  assignee: TaskListAssigneeFilter | null;
  sort: TaskListSort;
  view: "list" | "board";
  page: number;
}

export const DEFAULT_TASK_LIST_VIEW: TaskListView = {
  search: "",
  status: null,
  priority: null,
  departmentId: null,
  assignee: null,
  sort: "DUE_AT",
  view: "list",
  page: 1,
};

const PRIORITIES = Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isAssigneeFilter(value: string): value is TaskListAssigneeFilter {
  if (["me", "created", "reporting", "reviewer"].includes(value)) return true;
  return value.startsWith("user:") && UUID.test(value.slice(5));
}

/** Reads the view from URL search params; anything unknown falls back. */
export function parseTaskListView(params: URLSearchParams): TaskListView {
  const status = params.get("status");
  const priority = params.get("priority");
  const department = params.get("department");
  const assignee = params.get("assignee");
  const sort = params.get("sort");
  const page = Number(params.get("page"));
  return {
    search: params.get("q")?.slice(0, 200) ?? "",
    status:
      status === "OVERDUE" || TASK_STATUSES.includes(status as TaskStatus)
        ? (status as TaskListStatusFilter)
        : null,
    priority: PRIORITIES.includes(priority as TaskPriority)
      ? (priority as TaskPriority)
      : null,
    departmentId: department && UUID.test(department) ? department : null,
    assignee: assignee && isAssigneeFilter(assignee) ? assignee : null,
    sort: TASK_LIST_SORTS.includes(sort as TaskListSort)
      ? (sort as TaskListSort)
      : DEFAULT_TASK_LIST_VIEW.sort,
    view: params.get("view") === "board" ? "board" : "list",
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

/** Writes only the non-default parts of the view, so a clean URL stays clean. */
export function serializeTaskListView(view: TaskListView): URLSearchParams {
  const params = new URLSearchParams();
  if (view.search.trim()) params.set("q", view.search.trim());
  if (view.status) params.set("status", view.status);
  if (view.priority) params.set("priority", view.priority);
  if (view.departmentId) params.set("department", view.departmentId);
  if (view.assignee) params.set("assignee", view.assignee);
  if (view.sort !== DEFAULT_TASK_LIST_VIEW.sort) params.set("sort", view.sort);
  if (view.view !== "list") params.set("view", view.view);
  if (view.page > 1) params.set("page", String(view.page));
  return params;
}

export function hasActiveFilters(view: TaskListView): boolean {
  return Boolean(
    view.search.trim() ||
    view.status ||
    view.priority ||
    view.departmentId ||
    view.assignee,
  );
}

/** Maps the view onto the existing `GET /tasks` query. */
export function taskListParams(
  view: TaskListView,
  viewerId: string,
  pageSize: number,
): ListTasksParams {
  const { assignee } = view;
  return {
    search: view.search.trim() || null,
    status: view.status && view.status !== "OVERDUE" ? view.status : null,
    ...(view.status === "OVERDUE" ? { overdue: true } : {}),
    priority: view.priority,
    departmentId: view.departmentId,
    ...(assignee === "me" ? { assigneeId: viewerId } : {}),
    ...(assignee === "created" ? { createdById: viewerId } : {}),
    ...(assignee === "reporting" ? { reportToId: viewerId } : {}),
    ...(assignee === "reviewer" ? { reviewerUnresolved: true } : {}),
    ...(assignee?.startsWith("user:") ? { assigneeId: assignee.slice(5) } : {}),
    sort: view.sort,
    page: view.page,
    pageSize,
  };
}

const EAT_TIME_ZONE = "Africa/Addis_Ababa";
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: EAT_TIME_ZONE,
});
const shortDateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: EAT_TIME_ZONE,
});

/** A date as the organization reads it: East Africa Time, e.g. "3 Dec 2026". */
export function formatTaskDate(iso: string, short = false): string {
  return (short ? shortDateFormat : dateFormat).format(new Date(iso));
}

/** Whole EAT calendar days from `now` to `iso` (negative when past). */
export function eatDayDifference(iso: string, now: Date): number {
  const day = (time: number) => Math.floor((time + EAT_OFFSET_MS) / DAY_MS);
  return day(new Date(iso).getTime()) - day(now.getTime());
}

export function isTaskOverdue(
  task: Pick<Task, "dueAt" | "status">,
  now: Date,
): boolean {
  return Boolean(
    task.dueAt &&
    new Date(task.dueAt).getTime() < now.getTime() &&
    task.status !== "COMPLETED" &&
    task.status !== "CANCELLED",
  );
}

export type TaskDueTone = "done" | "overdue" | "soon" | "normal" | "none";

export interface TaskDueInfo {
  /** "3 Dec 2026", or "No deadline". */
  text: string;
  /** "Completed", "5 days overdue", "Due today", "In 4 days", ... */
  detail: string;
  /** For the board's compact card: the overdue detail, else the short date. */
  short: string;
  tone: TaskDueTone;
  overdue: boolean;
}

function days(count: number): string {
  return `${count} ${count === 1 ? "day" : "days"}`;
}

/** The deadline column's two lines, matching the approved design's wording. */
export function taskDueInfo(
  task: Pick<Task, "dueAt" | "status">,
  now: Date,
): TaskDueInfo {
  if (!task.dueAt) {
    return {
      text: "No deadline",
      detail: task.status === "COMPLETED" ? "Completed" : "",
      short: "No deadline",
      tone: task.status === "COMPLETED" ? "done" : "none",
      overdue: false,
    };
  }
  const text = formatTaskDate(task.dueAt);
  const short = formatTaskDate(task.dueAt, true);
  if (task.status === "COMPLETED") {
    return { text, detail: "Completed", short, tone: "done", overdue: false };
  }
  if (task.status === "CANCELLED") {
    return { text, detail: "Cancelled", short, tone: "none", overdue: false };
  }
  const diff = eatDayDifference(task.dueAt, now);
  if (isTaskOverdue(task, now)) {
    const late = Math.max(1, -diff);
    const detail = diff >= 0 ? "Overdue" : `${days(late)} overdue`;
    return { text, detail, short: detail, tone: "overdue", overdue: true };
  }
  if (diff <= 0)
    return { text, detail: "Due today", short, tone: "soon", overdue: false };
  if (diff === 1)
    return {
      text,
      detail: "Due tomorrow",
      short,
      tone: "soon",
      overdue: false,
    };
  return {
    text,
    detail: `In ${days(diff)}`,
    short,
    tone: diff <= 3 ? "soon" : "normal",
    overdue: false,
  };
}

export function personInitials(
  person: Pick<TaskPerson, "firstName" | "lastName" | "email">,
): string {
  const first = person.firstName?.trim()[0];
  const last = person.lastName?.trim()[0];
  if (first || last) return `${first ?? ""}${last ?? ""}`.toUpperCase();
  return person.email.slice(0, 2).toUpperCase();
}

/** A stable avatar colour (one of five) per person, so a name always looks
 * the same across rows and pages. */
export function avatarTone(id: string): 0 | 1 | 2 | 3 | 4 {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % 5) as 0 | 1 | 2 | 3 | 4;
}

const CSV_HEADERS = [
  "ID",
  "Title",
  "Department",
  "Assignees",
  "Priority",
  "Status",
  "Start (EAT)",
  "Deadline (EAT)",
  "Progress",
  "Created by",
  "Reports to",
] as const;

function csvCell(value: string): string {
  // A leading formula character would make a spreadsheet run the cell.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The export file for the tasks matching the current filters. */
export function tasksToCsv(
  tasks: readonly Task[],
  departmentName: (id: string | null, workspaceId?: string | null) => string,
): string {
  const rows = tasks.map((task) => [
    task.identifier,
    task.title,
    departmentName(task.departmentId, task.workspaceId),
    task.assignees.map(personName).join("; "),
    TASK_PRIORITY_LABELS[task.priority],
    TASK_STATUS_LABELS[task.status],
    task.startAt ? formatTaskDate(task.startAt) : "",
    task.dueAt ? formatTaskDate(task.dueAt) : "",
    task.progress === null ? "Not tracked" : `${task.progress}%`,
    task.createdBy ? personName(task.createdBy) : "",
    task.reportTo ? personName(task.reportTo) : "",
  ]);
  return [CSV_HEADERS, ...rows]
    .map((row) => row.map((cell) => csvCell(cell)).join(","))
    .join("\r\n");
}
