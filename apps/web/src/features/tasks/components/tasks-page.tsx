"use client";

import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronsUp,
  CircleAlert,
  CircleCheck,
  Clock,
  Download,
  Equal,
  Eye,
  Layers,
  List,
  ListFilter,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SquareKanban,
  TriangleAlert,
  X,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import {
  accessKey,
  useCurrentAccess,
  type CurrentAccess,
} from "@/features/auth/api/access-queries";

import * as gateway from "../api/tasks-gateway";
import { TasksRequestError } from "../api/tasks-gateway";
import { taskKeys, useTaskMutations } from "../api/tasks-queries";
import {
  canActOnAssignedTask,
  canCreateTasks,
  canCreateTasksForAnyDepartment,
  creatorGatedFor,
  hasGrant,
} from "../lib/task-access";
import {
  TASK_LIST_SORTS,
  TASK_LIST_SORT_LABELS,
  avatarTone,
  hasActiveFilters,
  parseTaskListView,
  personInitials,
  serializeTaskListView,
  taskDueInfo,
  taskListParams,
  tasksToCsv,
  type TaskListAssigneeFilter,
  type TaskListSort,
  type TaskListStatusFilter,
  type TaskListView,
} from "../lib/task-list-view";
import { ASSIGNEE_TRANSITION_TARGETS } from "../lib/task-transitions";
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  personName,
  type Task,
  type TaskPerson,
  type TaskPriority,
  type TaskStatus,
} from "../lib/tasks-types";

import type { AssignablePerson } from "./create-task-dialog";
import { CreateTaskDialogForAccess } from "./task-create-dialog-for-access";
import { TaskStatusDialog } from "./task-status-dialog";
import styles from "./tasks-page.module.css";

const PAGE_SIZE = 20;
const SEARCH_DELAY_MS = 300;
const EXPORT_PAGE_SIZE = 100;
const EXPORT_MAX_PAGES = 50;

const PRIORITIES = Object.keys(
  TASK_PRIORITY_LABELS,
).reverse() as TaskPriority[];
const STATUS_OPTIONS: TaskStatus[] = [
  "TODO",
  "IN_PROGRESS",
  "UNDER_REVIEW",
  "BLOCKED",
  "COMPLETED",
  "CANCELLED",
];
const BOARD_STATUSES: TaskStatus[] = [
  "TODO",
  "IN_PROGRESS",
  "UNDER_REVIEW",
  "BLOCKED",
  "COMPLETED",
];
const MOBILE_CHIPS: Array<[TaskListStatusFilter | null, string]> = [
  [null, "All"],
  ["OVERDUE", "Overdue"],
  ["TODO", "To do"],
  ["IN_PROGRESS", "In progress"],
  ["UNDER_REVIEW", "Review"],
  ["BLOCKED", "Blocked"],
  ["COMPLETED", "Done"],
];
const ROLE_LABELS: Record<AssignablePerson["role"], string> = {
  ADMIN: "Admin",
  DEPARTMENT_MANAGER: "Department Manager",
  DEPARTMENT_MEMBER: "Employee",
};

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

/** The Tasks page (approved "Lela — Task Management" design): checks access,
 * then shows the role-scoped task list. */
export function TasksPage() {
  const access = useCurrentAccess();
  if (access.isPending) {
    return (
      <p role="status" className={styles.page}>
        Checking permissions…
      </p>
    );
  }
  if (access.isError) {
    return (
      <div role="alert" className={styles.page}>
        <p>{access.error.message}</p>
        <Button variant="outline" onClick={() => void access.refetch()}>
          Check permissions again
        </Button>
      </div>
    );
  }
  if (access.data === null) {
    return (
      <div role="alert" className={styles.page}>
        <p>Your session expired.</p>
        <Link href="/login?next=%2Ftasks" className="underline">
          Sign in again
        </Link>
      </div>
    );
  }
  // Any task.read grant, SELF included: a Department Member reads their own.
  if (!hasGrant(access.data, "task.read")) {
    return (
      <p role="alert" className={styles.page}>
        You do not have access to tasks.
      </p>
    );
  }
  return <LoadedTasksPage access={access.data} />;
}

function useTaskListView() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view = useMemo(
    () => parseTaskListView(new URLSearchParams(params.toString())),
    [params],
  );
  const setView = useCallback(
    (patch: Partial<TaskListView>) => {
      // Any change other than paging goes back to the first page.
      const next = { ...view, page: 1, ...patch };
      const query = serializeTaskListView(next).toString();
      router.replace((query ? `${pathname}?${query}` : pathname) as Route, {
        scroll: false,
      });
    },
    [view, router, pathname],
  );
  return [view, setView] as const;
}

function LoadedTasksPage({ access }: { access: CurrentAccess }) {
  const [view, setView] = useTaskListView();
  const client = useQueryClient();
  const keys = taskKeys(access);
  const mutations = useTaskMutations(access);
  const organizationWide = canCreateTasksForAnyDepartment(access);
  const canCreate = canCreateTasks(access);
  const ownDepartment = access.department ?? null;

  const params = taskListParams(view, access.userId, PAGE_SIZE);
  const list = useQuery({
    queryKey: keys.list({ ...params }),
    queryFn: ({ signal }) => gateway.listTasks(params, signal),
    placeholderData: keepPreviousData,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const summary = useQuery({
    queryKey: [...keys.all, "summary", view.departmentId ?? "all"],
    queryFn: ({ signal }) =>
      gateway.getTaskSummary({ departmentId: view.departmentId }, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const departments = useQuery({
    queryKey: [...keys.all, "assignable-departments"],
    queryFn: ({ signal }) => gateway.listAssignableDepartments(signal),
    enabled: hasGrant(access, "department.read"),
    retry: false,
    staleTime: 60_000,
  });
  const people = useQuery({
    queryKey: [...keys.all, "filter-people", ownDepartment?.id ?? "org"],
    queryFn: async ({
      signal,
    }): Promise<Array<TaskPerson & Partial<AssignablePerson>>> => {
      if (organizationWide) return gateway.listAssignablePeople(signal);
      return ownDepartment
        ? gateway.listEligibleAssignees(ownDepartment.id, signal)
        : [];
    },
    enabled: organizationWide || (canCreate && Boolean(ownDepartment)),
    retry: false,
    staleTime: 60_000,
  });

  const error = list.error;
  useEffect(() => {
    if (
      error instanceof TasksRequestError &&
      (error.status === 401 || error.status === 403)
    ) {
      void client.invalidateQueries({ queryKey: accessKey });
    }
  }, [client, error]);

  const departmentNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const department of departments.data ?? [])
      names.set(department.id, department.name);
    for (const person of people.data ?? [])
      if (person.departmentId && person.departmentName)
        names.set(person.departmentId, person.departmentName);
    if (ownDepartment) names.set(ownDepartment.id, ownDepartment.name);
    for (const overseen of access.overseenDepartments ?? [])
      names.set(overseen.id, overseen.name);
    return names;
  }, [
    departments.data,
    people.data,
    ownDepartment,
    access.overseenDepartments,
  ]);
  // A task belongs to a department or to a connected workspace.
  const departmentName = (id: string | null, workspaceId?: string | null) =>
    id
      ? (departmentNames.get(id) ?? "Department")
      : workspaceId
        ? "Workspace"
        : "No department";
  const peopleById = useMemo(
    () => new Map((people.data ?? []).map((person) => [person.id, person])),
    [people.data],
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [statusTask, setStatusTask] = useState<Task | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const statusMovesFor = (task: Task): readonly TaskStatus[] =>
    canActOnAssignedTask(access, "task.update_status")(task)
      ? ASSIGNEE_TRANSITION_TARGETS[task.status]
      : [];
  const canEditTask = creatorGatedFor(access, "task.update");

  async function exportTasks() {
    setExporting(true);
    setExportError(null);
    try {
      const tasks: Task[] = [];
      for (let page = 1; page <= EXPORT_MAX_PAGES; page++) {
        const result = await gateway.listTasks({
          ...params,
          page,
          pageSize: EXPORT_PAGE_SIZE,
        });
        tasks.push(...result.items);
        if (tasks.length >= result.total || result.items.length === 0) break;
      }
      const blob = new Blob([`﻿${tasksToCsv(tasks, departmentName)}`], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `tasks-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setExportError(
        cause instanceof Error
          ? cause.message
          : "The tasks could not be exported. Try again.",
      );
    } finally {
      setExporting(false);
    }
  }

  const counts = summary.data;
  const tasks = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = hasActiveFilters(view);
  const lede =
    access.role === "DEPARTMENT_MEMBER"
      ? "Track and update the work assigned to you."
      : access.role === "DEPARTMENT_MANAGER"
        ? "Plan, assign, review and track your department's work."
        : "Plan, assign, review and track work across every department.";

  const departmentOptions = [...departmentNames.entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );

  return (
    <div className={styles.page}>
      <section className={styles.header} aria-labelledby="tasks-title">
        <div className={styles.heading}>
          <h1 id="tasks-title" className={styles.title}>
            Tasks
          </h1>
          <p className={styles.lede}>
            {lede}
            {counts ? (
              <>
                {" "}
                <strong>{counts.dueThisWeek} due this week</strong> ·{" "}
                <strong className={styles.ledeOverdue}>
                  {counts.overdue} overdue
                </strong>
              </>
            ) : null}
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={cx(styles.btn, styles.btnSecondary)}
            onClick={() => void exportTasks()}
            disabled={exporting || total === 0}
          >
            <Download aria-hidden="true" size={18} />
            {exporting ? "Exporting…" : "Export"}
          </button>
          {canCreate ? (
            <button
              type="button"
              className={cx(styles.btn, styles.btnPrimary)}
              onClick={() => setCreateOpen(true)}
            >
              <Plus aria-hidden="true" size={18} strokeWidth={2.2} />
              Create task
            </button>
          ) : null}
        </div>
      </section>
      {exportError ? (
        <p role="alert" className={styles.lede}>
          {exportError}
        </p>
      ) : null}

      <KpiCards
        counts={counts}
        failed={summary.isError}
        status={view.status}
        onPick={(status) => setView({ status })}
      />

      <Filters
        access={access}
        view={view}
        setView={setView}
        departmentOptions={departmentOptions}
        people={people.data ?? []}
        canFilterByReview={hasGrant(access, "task.review")}
        canFilterCreated={canCreate}
        shown={total}
        overall={counts?.total ?? null}
        fetching={list.isFetching && !list.isPending}
      />

      {list.isPending ? (
        <section className={cx(styles.card, styles.state)} aria-busy="true">
          <p role="status">Loading tasks…</p>
        </section>
      ) : error ? (
        <section className={cx(styles.card, styles.state)}>
          <span className={styles.stateIcon}>
            <TriangleAlert aria-hidden="true" size={26} />
          </span>
          <h2>The tasks could not be loaded</h2>
          <p role="alert">{error.message}</p>
          <button
            type="button"
            className={cx(styles.btn, styles.btnSecondary)}
            onClick={() => void list.refetch()}
          >
            Try again
          </button>
        </section>
      ) : tasks.length === 0 ? (
        <section className={cx(styles.card, styles.state)}>
          <span className={styles.stateIcon}>
            <Search aria-hidden="true" size={26} />
          </span>
          {filtered ? (
            <>
              <h2>No tasks match these filters</h2>
              <p>
                Try a different search or clear the filters to see every task.
              </p>
              <button
                type="button"
                className={cx(styles.btn, styles.btnSecondary)}
                onClick={() =>
                  setView({
                    search: "",
                    status: null,
                    priority: null,
                    departmentId: null,
                    assignee: null,
                  })
                }
              >
                Clear filters
              </button>
            </>
          ) : (
            <>
              <h2>No tasks yet</h2>
              <p>
                {canCreate
                  ? "Create the first task to start planning the work."
                  : "Tasks assigned to you will appear here."}
              </p>
              {canCreate ? (
                <button
                  type="button"
                  className={cx(styles.btn, styles.btnPrimary)}
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus aria-hidden="true" size={18} />
                  Create task
                </button>
              ) : null}
            </>
          )}
        </section>
      ) : view.view === "board" ? (
        <TaskBoard
          tasks={tasks}
          now={now}
          departmentName={departmentName}
          page={view.page}
          pageCount={pageCount}
          onPage={(page) => setView({ page })}
        />
      ) : (
        <>
          <TaskTable
            tasks={tasks}
            now={now}
            departmentName={departmentName}
            peopleById={peopleById}
            canEdit={canEditTask}
            statusMovesFor={statusMovesFor}
            onStatus={setStatusTask}
            page={view.page}
            pageCount={pageCount}
            onPage={(page) => setView({ page })}
          />
          <MobileTaskList
            tasks={tasks}
            now={now}
            departmentName={departmentName}
            page={view.page}
            pageCount={pageCount}
            onPage={(page) => setView({ page })}
          />
        </>
      )}

      {canCreate ? (
        <CreateTaskDialogForAccess
          access={access}
          open={createOpen}
          onOpenChange={setCreateOpen}
          departments={
            organizationWide
              ? (departments.data ?? [])
              : ownDepartment
                ? [{ id: ownDepartment.id, name: ownDepartment.name }]
                : (departments.data ?? [])
          }
          onCreated={() => {
            setView({ page: 1 });
            void list.refetch();
            void summary.refetch();
          }}
        />
      ) : null}
      <TaskStatusDialog
        task={statusTask}
        moves={statusTask ? statusMovesFor(statusTask) : []}
        onClose={() => setStatusTask(null)}
        onMove={(task, status) =>
          mutations.transition.mutateAsync({ id: task.id, status })
        }
      />
    </div>
  );
}

function KpiCards({
  counts,
  failed,
  status,
  onPick,
}: {
  counts: gateway.TaskSummary | undefined;
  failed: boolean;
  status: TaskListStatusFilter | null;
  onPick: (status: TaskListStatusFilter | null) => void;
}) {
  const value = (count: number | undefined) =>
    count === undefined ? (failed ? "–" : "…") : count;
  const byStatus = counts?.byStatus;
  const rate =
    counts && counts.total > 0
      ? Math.round(((byStatus?.COMPLETED ?? 0) / counts.total) * 100)
      : 0;
  const cards: Array<{
    key: TaskListStatusFilter | null;
    label: string;
    icon: ReactNode;
    iconClass: string | undefined;
    count: number | undefined;
    hint: string;
    overdue?: boolean;
  }> = [
    {
      key: null,
      label: "Total tasks",
      icon: <Layers aria-hidden="true" size={18} />,
      iconClass: styles.kpiIconTotal,
      count: counts?.total,
      hint: counts
        ? `Across ${counts.departments} ${counts.departments === 1 ? "department" : "departments"}`
        : "Across your departments",
    },
    {
      key: "IN_PROGRESS",
      label: "In progress",
      icon: <LoaderCircle aria-hidden="true" size={18} />,
      iconClass: styles.kpiIconProgress,
      count: byStatus?.IN_PROGRESS,
      hint: `+${byStatus?.UNDER_REVIEW ?? 0} awaiting review`,
    },
    {
      key: "TODO",
      label: "Pending",
      icon: <Clock aria-hidden="true" size={18} />,
      iconClass: styles.kpiIconTodo,
      count: byStatus?.TODO,
      hint: "Not started yet",
    },
    {
      key: "COMPLETED",
      label: "Completed",
      icon: <CircleCheck aria-hidden="true" size={18} />,
      iconClass: styles.kpiIconDone,
      count: byStatus?.COMPLETED,
      hint: `${rate}% completion rate`,
    },
    {
      key: "OVERDUE",
      label: "Overdue",
      icon: <TriangleAlert aria-hidden="true" size={18} />,
      iconClass: styles.kpiIconOverdue,
      count: counts?.overdue,
      hint: "Needs attention",
      overdue: true,
    },
  ];
  return (
    <section aria-label="Task overview" className={styles.kpis}>
      {cards.map((card) => (
        <button
          key={card.label}
          type="button"
          className={cx(styles.kpi, card.overdue && styles.kpiOverdue)}
          aria-pressed={status === card.key}
          onClick={() => onPick(status === card.key ? null : card.key)}
        >
          <span className={styles.kpiHead}>
            <span className={styles.kpiLabel}>{card.label}</span>
            <span className={cx(styles.kpiIcon, card.iconClass)}>
              {card.icon}
            </span>
          </span>
          <span className={styles.kpiValue}>{value(card.count)}</span>
          <span className={styles.kpiHint}>{card.hint}</span>
        </button>
      ))}
    </section>
  );
}

function Filters({
  access,
  view,
  setView,
  departmentOptions,
  people,
  canFilterByReview,
  canFilterCreated,
  shown,
  overall,
  fetching,
}: {
  access: CurrentAccess;
  view: TaskListView;
  setView: (patch: Partial<TaskListView>) => void;
  departmentOptions: Array<[string, string]>;
  people: ReadonlyArray<TaskPerson & Partial<AssignablePerson>>;
  canFilterByReview: boolean;
  canFilterCreated: boolean;
  shown: number;
  overall: number | null;
  fetching: boolean;
}) {
  const [search, setSearch] = useState(view.search);
  const [moreOpen, setMoreOpen] = useState(false);
  const lastPushed = useRef(view.search);
  // Follow the URL when it changes from elsewhere (Clear filters, back).
  useEffect(() => {
    if (view.search !== lastPushed.current) {
      lastPushed.current = view.search;
      setSearch(view.search);
    }
  }, [view.search]);
  useEffect(() => {
    if (search === view.search) return;
    const timer = window.setTimeout(() => {
      lastPushed.current = search;
      setView({ search });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search, view.search, setView]);

  const sortedPeople = [...people]
    .filter((person) => person.id !== access.userId)
    .sort((a, b) => personName(a).localeCompare(personName(b)));
  const showDepartments = departmentOptions.length > 1;

  return (
    <section aria-label="Filters" className={cx(styles.card, styles.filters)}>
      <div className={styles.filterRow}>
        <div className={styles.searchRow}>
          <label className={cx(styles.field, styles.fieldSearch)}>
            <span className={styles.fieldLabel}>Search</span>
            <span className={styles.searchWrap}>
              <Search
                aria-hidden="true"
                size={18}
                className={styles.searchIcon}
              />
              <input
                className={cx(styles.input, styles.searchInput)}
                type="search"
                aria-label="Search tasks"
                placeholder="Search by title, ID or assignee"
                value={search}
                maxLength={200}
                onChange={(event) => setSearch(event.target.value)}
              />
            </span>
          </label>
          <button
            type="button"
            className={styles.filterToggle}
            aria-expanded={moreOpen}
            aria-controls="task-more-filters"
            aria-label="Filters: priority, department, assignee"
            onClick={() => setMoreOpen((open) => !open)}
          >
            <ListFilter aria-hidden="true" size={20} />
          </button>
        </div>
        <label className={cx(styles.field, styles.statusField)}>
          <span className={styles.fieldLabel}>Status</span>
          <select
            className={styles.input}
            value={view.status ?? ""}
            onChange={(event) =>
              setView({
                status: (event.target.value ||
                  null) as TaskListStatusFilter | null,
              })
            }
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {TASK_STATUS_LABELS[status]}
              </option>
            ))}
            <option value="OVERDUE">Overdue</option>
          </select>
        </label>
        <div
          id="task-more-filters"
          className={cx(styles.moreFilters, moreOpen && styles.moreFiltersOpen)}
        >
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Priority</span>
            <select
              className={styles.input}
              value={view.priority ?? ""}
              onChange={(event) =>
                setView({
                  priority: (event.target.value || null) as TaskPriority | null,
                })
              }
            >
              <option value="">All priorities</option>
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {TASK_PRIORITY_LABELS[priority]}
                </option>
              ))}
            </select>
          </label>
          {showDepartments ? (
            <label className={cx(styles.field, styles.fieldWide)}>
              <span className={styles.fieldLabel}>Department</span>
              <select
                className={styles.input}
                value={view.departmentId ?? ""}
                onChange={(event) =>
                  setView({ departmentId: event.target.value || null })
                }
              >
                <option value="">All departments</option>
                {departmentOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className={cx(styles.field, styles.fieldWide)}>
            <span className={styles.fieldLabel}>Assignee</span>
            <select
              className={styles.input}
              value={view.assignee ?? ""}
              onChange={(event) =>
                setView({
                  assignee: (event.target.value ||
                    null) as TaskListAssigneeFilter | null,
                })
              }
            >
              <option value="">Everyone</option>
              <option value="me">Assigned to me</option>
              {canFilterCreated ? (
                <option value="created">Created by me</option>
              ) : null}
              {canFilterByReview ? (
                <option value="reporting">Reporting to me</option>
              ) : null}
              {canFilterByReview && access.role === "SUPER_ADMIN" ? (
                <option value="reviewer">Reviewer needed</option>
              ) : null}
              {sortedPeople.length > 0 ? (
                <optgroup label="People">
                  {sortedPeople.map((person) => (
                    <option key={person.id} value={`user:${person.id}`}>
                      {personName(person)}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
        </div>
      </div>
      <div className={styles.chips} role="group" aria-label="Status">
        {MOBILE_CHIPS.map(([status, label]) => (
          <button
            key={label}
            type="button"
            className={styles.chip}
            aria-pressed={view.status === status}
            onClick={() => setView({ status })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={styles.toolbar}>
        <div className={styles.showing}>
          <span aria-live="polite">
            Showing <strong>{shown}</strong>
            {overall !== null ? ` of ${overall}` : ""} tasks
            {fetching ? (
              <span className={styles.srOnly}> (updating)</span>
            ) : null}
          </span>
          {hasActiveFilters(view) ? (
            <button
              type="button"
              className={styles.clearChip}
              onClick={() => {
                lastPushed.current = "";
                setSearch("");
                setView({
                  search: "",
                  status: null,
                  priority: null,
                  departmentId: null,
                  assignee: null,
                });
              }}
            >
              <X aria-hidden="true" size={14} strokeWidth={2.2} />
              Clear filters
            </button>
          ) : null}
        </div>
        <div className={styles.toolbarEnd}>
          <label className={styles.sortLabel}>
            Sort by
            <select
              className={cx(styles.input, styles.sortSelect)}
              value={view.sort}
              onChange={(event) =>
                setView({ sort: event.target.value as TaskListSort })
              }
            >
              {TASK_LIST_SORTS.map((sort) => (
                <option key={sort} value={sort}>
                  {TASK_LIST_SORT_LABELS[sort]}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label="Task view" className={styles.segment}>
            <button
              type="button"
              className={styles.segButton}
              aria-pressed={view.view === "list"}
              onClick={() => setView({ view: "list", page: view.page })}
            >
              <List aria-hidden="true" size={16} />
              List
            </button>
            <button
              type="button"
              className={styles.segButton}
              aria-pressed={view.view === "board"}
              onClick={() => setView({ view: "board", page: view.page })}
            >
              <SquareKanban aria-hidden="true" size={16} />
              Board
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function PriorityBadge({
  priority,
  compact = false,
}: {
  priority: TaskPriority;
  compact?: boolean;
}) {
  const Icon =
    priority === "URGENT"
      ? ChevronsUp
      : priority === "HIGH"
        ? ArrowUp
        : priority === "MEDIUM"
          ? Equal
          : ArrowDown;
  return (
    <span
      className={cx(
        styles.priority,
        compact && styles.priorityCompact,
        styles[`p${priority}`],
      )}
    >
      {compact ? null : <Icon aria-hidden="true" size={13} strokeWidth={2.6} />}
      {TASK_PRIORITY_LABELS[priority]}
    </span>
  );
}

function StatusPill({
  status,
  compact = false,
}: {
  status: TaskStatus;
  compact?: boolean;
}) {
  return (
    <span
      className={cx(
        styles.status,
        compact && styles.statusCompact,
        styles[`s${status}`],
      )}
    >
      <span aria-hidden="true" className={styles.dot} />
      {TASK_STATUS_LABELS[status]}
    </span>
  );
}

function Avatar({
  person,
  small = false,
}: {
  person: TaskPerson | null;
  small?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        styles.avatar,
        small && styles.avatarSmall,
        person ? styles[`av${avatarTone(person.id)}`] : styles.avNone,
      )}
    >
      {person ? personInitials(person) : "–"}
    </span>
  );
}

function Progress({
  task,
  overdue,
  thin = false,
}: {
  task: Task;
  overdue: boolean;
  thin?: boolean;
}) {
  const label = task.progress === null ? "Not tracked" : `${task.progress}%`;
  return (
    <div className={styles.progress}>
      <div
        className={cx(styles.track, thin && styles.trackThin)}
        role="progressbar"
        aria-label={`${task.identifier} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(task.progress === null
          ? { "aria-valuetext": "Not tracked" }
          : { "aria-valuenow": task.progress })}
      >
        <div
          className={cx(
            styles.fill,
            styles[`f${task.status}`],
            overdue && styles.fillOverdue,
          )}
          style={{ width: `${task.progress ?? 0}%` }}
        />
      </div>
      <span className={styles.pct}>{label}</span>
    </div>
  );
}

function Pager({
  page,
  pageCount,
  onPage,
  className,
}: {
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
  className?: string | undefined;
}) {
  const pages = new Set([1, page - 1, page, page + 1, pageCount]);
  const shown = [...pages]
    .filter((value) => value >= 1 && value <= pageCount)
    .sort((a, b) => a - b);
  return (
    <nav aria-label="Pagination" className={className ?? styles.pager}>
      <span>
        Page {page} of {pageCount}
      </span>
      <div className={styles.pagerButtons}>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Previous page"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft aria-hidden="true" size={16} />
        </button>
        {shown.map((value, index) => (
          <Fragment key={value}>
            {index > 0 && value - shown[index - 1]! > 1 ? (
              <span aria-hidden="true" className={styles.gap}>
                …
              </span>
            ) : null}
            <button
              type="button"
              className={styles.iconButton}
              aria-label={`Page ${value}`}
              {...(value === page ? { "aria-current": "page" as const } : {})}
              onClick={() => onPage(value)}
            >
              {value}
            </button>
          </Fragment>
        ))}
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Next page"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight aria-hidden="true" size={16} />
        </button>
      </div>
    </nav>
  );
}

function assigneeSubtitle(
  task: Task,
  peopleById: ReadonlyMap<string, TaskPerson & Partial<AssignablePerson>>,
): string {
  const [first, ...rest] = task.assignees;
  if (!first) return "Not assigned yet";
  if (rest.length > 0) return `+${rest.length} more`;
  const known = peopleById.get(first.id);
  if (known?.role) {
    return known.departmentName
      ? `${ROLE_LABELS[known.role]} · ${known.departmentName}`
      : ROLE_LABELS[known.role];
  }
  return first.email;
}

function TaskTable({
  tasks,
  now,
  departmentName,
  peopleById,
  canEdit,
  statusMovesFor,
  onStatus,
  page,
  pageCount,
  onPage,
}: {
  tasks: readonly Task[];
  now: Date;
  departmentName: (id: string | null, workspaceId?: string | null) => string;
  peopleById: ReadonlyMap<string, TaskPerson & Partial<AssignablePerson>>;
  canEdit: (task: Task) => boolean;
  statusMovesFor: (task: Task) => readonly TaskStatus[];
  onStatus: (task: Task) => void;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
}) {
  return (
    <section className={cx(styles.card, styles.tableCard)}>
      <div className={styles.tableScroll}>
        <table className={styles.table}>
          <caption className={styles.srOnly}>Tasks</caption>
          <thead>
            <tr>
              <th scope="col" style={{ width: "29%" }}>
                Task
              </th>
              <th scope="col" style={{ width: "16%" }}>
                Assignee
              </th>
              <th scope="col" style={{ width: "9%" }}>
                Priority
              </th>
              <th scope="col" style={{ width: "11%" }}>
                Status
              </th>
              <th scope="col" style={{ width: "12%" }}>
                Deadline
              </th>
              <th scope="col" style={{ width: "10%" }}>
                Progress
              </th>
              <th
                scope="col"
                style={{ width: "13%" }}
                className={styles.thActions}
              >
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => {
              const due = taskDueInfo(task, now);
              const assignee = task.assignees[0] ?? null;
              const moves = statusMovesFor(task);
              const editable = canEdit(task);
              return (
                <tr
                  key={task.id}
                  className={due.overdue ? styles.rowOverdue : undefined}
                >
                  <td>
                    <div className={styles.taskCell}>
                      <span className={styles.meta}>
                        <span className={styles.identifier}>
                          {task.identifier}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {departmentName(task.departmentId, task.workspaceId)}
                        </span>
                      </span>
                      <Link
                        href={`/tasks/${task.id}` as Route}
                        className={styles.taskTitle}
                      >
                        {task.title}
                      </Link>
                      {task.description ? (
                        <span className={styles.desc}>{task.description}</span>
                      ) : null}
                    </div>
                  </td>
                  <td>
                    <div className={styles.person}>
                      <Avatar person={assignee} />
                      <span className={styles.personText}>
                        <span className={styles.personName}>
                          {assignee ? personName(assignee) : "Unassigned"}
                        </span>
                        <span className={styles.personSub}>
                          {assigneeSubtitle(task, peopleById)}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td>
                    <PriorityBadge priority={task.priority} />
                  </td>
                  <td>
                    <StatusPill status={task.status} />
                  </td>
                  <td>
                    <div className={styles.due}>
                      <span className={styles.dueDate}>{due.text}</span>
                      {due.detail ? (
                        <span
                          className={cx(
                            styles.dueDetail,
                            styles[`due${due.tone}`],
                          )}
                        >
                          {due.overdue ? (
                            <CircleAlert
                              aria-hidden="true"
                              size={13}
                              strokeWidth={2.4}
                            />
                          ) : null}
                          {due.detail}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td>
                    <Progress task={task} overdue={due.overdue} />
                  </td>
                  <td>
                    <div className={styles.rowActions}>
                      <Link
                        href={`/tasks/${task.id}` as Route}
                        className={styles.iconButton}
                        aria-label={`View ${task.identifier}`}
                        title="View"
                      >
                        <Eye aria-hidden="true" size={18} />
                      </Link>
                      {editable ? (
                        <Link
                          href={`/tasks/${task.id}?edit=1` as Route}
                          className={styles.iconButton}
                          aria-label={`Edit ${task.identifier}`}
                          title="Edit"
                        >
                          <Pencil aria-hidden="true" size={18} />
                        </Link>
                      ) : (
                        <button
                          type="button"
                          className={styles.iconButton}
                          aria-label={`Edit ${task.identifier}`}
                          title="You cannot edit this task"
                          disabled
                        >
                          <Pencil aria-hidden="true" size={18} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={`Update status of ${task.identifier}`}
                        title={
                          moves.length > 0
                            ? "Update status"
                            : "No status change available to you"
                        }
                        disabled={moves.length === 0}
                        onClick={() => onStatus(task)}
                      >
                        <RefreshCw aria-hidden="true" size={18} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageCount={pageCount} onPage={onPage} />
    </section>
  );
}

function MobileTaskList({
  tasks,
  now,
  departmentName,
  page,
  pageCount,
  onPage,
}: {
  tasks: readonly Task[];
  now: Date;
  departmentName: (id: string | null, workspaceId?: string | null) => string;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
}) {
  return (
    <>
      <ul aria-label="Task list" className={styles.mobileList}>
        {tasks.map((task) => {
          const due = taskDueInfo(task, now);
          const assignee = task.assignees[0] ?? null;
          return (
            <li key={task.id}>
              <Link
                href={`/tasks/${task.id}` as Route}
                className={cx(styles.mcard, due.overdue && styles.mcardOverdue)}
              >
                <span className={styles.cardTop}>
                  <span>
                    {task.identifier} ·{" "}
                    {departmentName(task.departmentId, task.workspaceId)}
                  </span>
                  <PriorityBadge priority={task.priority} compact />
                </span>
                <span className={styles.cardTitle}>{task.title}</span>
                <span className={styles.mcardRow}>
                  <StatusPill status={task.status} compact />
                  <span
                    className={cx(styles.mcardDue, styles[`due${due.tone}`])}
                  >
                    <CalendarDays aria-hidden="true" size={14} />
                    {due.overdue ? due.detail : due.short}
                  </span>
                </span>
                <span className={styles.mcardRow}>
                  <Avatar person={assignee} small />
                  <span className={styles.mcardPerson}>
                    {assignee ? personName(assignee) : "Unassigned"}
                  </span>
                  <span style={{ flex: 1 }}>
                    <Progress task={task} overdue={due.overdue} thin />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <Pager
        page={page}
        pageCount={pageCount}
        onPage={onPage}
        className={styles.mobilePager}
      />
    </>
  );
}

function TaskBoard({
  tasks,
  now,
  departmentName,
  page,
  pageCount,
  onPage,
}: {
  tasks: readonly Task[];
  now: Date;
  departmentName: (id: string | null, workspaceId?: string | null) => string;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
}) {
  const columns = tasks.some((task) => task.status === "CANCELLED")
    ? [...BOARD_STATUSES, "CANCELLED" as const]
    : BOARD_STATUSES;
  return (
    <>
      <section aria-label="Board" className={styles.board}>
        {columns.map((status) => {
          const items = tasks.filter((task) => task.status === status);
          return (
            <section
              key={status}
              className={styles.column}
              aria-labelledby={`board-${status}`}
            >
              <h2 id={`board-${status}`} className={styles.colHead}>
                <span
                  aria-hidden="true"
                  className={cx(styles.colDot, styles[`f${status}`])}
                />
                {TASK_STATUS_LABELS[status]}
                <span className={styles.colCount}>
                  <span className={styles.srOnly}>, </span>
                  {items.length}
                </span>
              </h2>
              {items.length === 0 ? (
                <p className={styles.colEmpty}>No tasks</p>
              ) : (
                <ul className="grid gap-2.5">
                  {items.map((task) => {
                    const due = taskDueInfo(task, now);
                    const assignee = task.assignees[0] ?? null;
                    return (
                      <li key={task.id}>
                        <Link
                          href={`/tasks/${task.id}` as Route}
                          className={styles.bcard}
                        >
                          <span className={styles.cardTop}>
                            <span>
                              {task.identifier} ·{" "}
                              {departmentName(
                                task.departmentId,
                                task.workspaceId,
                              )}
                            </span>
                            <PriorityBadge priority={task.priority} compact />
                          </span>
                          <span className={styles.cardTitle}>{task.title}</span>
                          <Progress task={task} overdue={due.overdue} thin />
                          <span className={styles.cardBottom}>
                            <span className={styles.person}>
                              <Avatar person={assignee} small />
                              <span className={styles.srOnly}>
                                {assignee ? personName(assignee) : "Unassigned"}
                              </span>
                            </span>
                            <span
                              className={cx(
                                styles.cardDue,
                                styles[`due${due.tone}`],
                              )}
                            >
                              {due.overdue ? due.detail : due.short}
                            </span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </section>
      {pageCount > 1 ? (
        <section className={styles.card}>
          <Pager page={page} pageCount={pageCount} onPage={onPage} />
        </section>
      ) : null}
    </>
  );
}
