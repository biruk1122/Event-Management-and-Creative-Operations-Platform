import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";

import * as gateway from "../api/tasks-gateway";
import { TASK_WORKSPACE_FIXTURE } from "../lib/task-fixtures";
import type { Task, TaskPerson } from "../lib/tasks-types";

import { TasksPage } from "./tasks-page";

const state = vi.hoisted(() => ({
  access: null as unknown,
  search: "",
  replace: vi.fn(),
}));

vi.mock("@/features/auth/api/access-queries", () => ({
  accessKey: ["access"],
  useCurrentAccess: () => ({
    isPending: false,
    isError: false,
    data: state.access,
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace, push: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(state.search),
}));

vi.mock("../api/tasks-gateway", async (importOriginal) => {
  const original = await importOriginal<typeof gateway>();
  return {
    ...original,
    listTasks: vi.fn(),
    getTaskSummary: vi.fn(),
    listAssignableDepartments: vi.fn(),
    listAssignablePeople: vi.fn(),
    listEligibleAssignees: vi.fn(),
    listEligibleRecipients: vi.fn(),
    transitionTask: vi.fn(),
    createTask: vi.fn(),
    uploadTaskFile: vi.fn(),
  };
});

vi.mock("@/features/events/api/events-gateway", () => ({
  listEvents: () => Promise.resolve({ items: [] }),
}));
vi.mock("@/features/campaigns/api/campaigns-gateway", () => ({
  listCampaigns: () => Promise.resolve({ items: [] }),
}));

const PRODUCTION = "0190f1d2-0000-7000-8000-0000000000aa";
const VIEWER = "0190f1d2-0000-7000-8000-000000000001";

const person = (id: string, first: string, last: string): TaskPerson => ({
  id,
  email: `${first.toLowerCase()}@example.com`,
  firstName: first,
  lastName: last,
});
const HANA = person("0190f1d2-0000-7000-8000-000000000002", "Hana", "Tesfaye");

function taskWith(overrides: Partial<Task>): Task {
  return {
    ...TASK_WORKSPACE_FIXTURE.tasks[0]!,
    departmentId: PRODUCTION,
    parentTaskId: null,
    parentTask: null,
    relatedEvent: null,
    relatedCampaign: null,
    reviewerUnresolved: null,
    createdBy: person(VIEWER, "Super", "Admin"),
    reportTo: null,
    ...overrides,
  };
}

const OVERDUE = taskWith({
  id: "0190f1d2-0000-7000-8000-0000000000b1",
  identifier: "TSK-016",
  title: "LED screen rental quotes",
  description: "Collect at least three quotes",
  status: "TODO",
  priority: "MEDIUM",
  dueAt: "2020-01-01T09:00:00.000Z",
  progress: 20,
  assignees: [
    { ...HANA, assignedAt: "2026-12-01T09:00:00.000Z", acceptedAt: null },
  ],
});
const DONE = taskWith({
  id: "0190f1d2-0000-7000-8000-0000000000b2",
  identifier: "TSK-012",
  title: "Sponsor deck refresh",
  status: "COMPLETED",
  priority: "LOW",
  dueAt: "2020-01-02T09:00:00.000Z",
  progress: 100,
  assignees: [],
});

function givenAccess(
  role: CurrentAccess["role"],
  grants: Array<[string, string]>,
) {
  state.access = {
    userId: VIEWER,
    role,
    department: { id: PRODUCTION, name: "Production", active: true },
    overseenDepartments: [],
    grants: grants.map(([permissionKey, scope]) => ({ permissionKey, scope })),
  } as CurrentAccess;
}

function givenTasks(items: Task[]) {
  vi.mocked(gateway.listTasks).mockResolvedValue({
    items,
    page: 1,
    pageSize: 20,
    total: items.length,
  } as never);
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TasksPage />
    </QueryClientProvider>,
  );
}

const SUPER_ADMIN_GRANTS: Array<[string, string]> = [
  ["task.read", "ORGANIZATION"],
  ["task.create", "ORGANIZATION"],
  ["task.update", "ORGANIZATION"],
  ["task.update_status", "ORGANIZATION"],
  ["task.assign", "ORGANIZATION"],
  ["task.review", "ORGANIZATION"],
  ["department.read", "ORGANIZATION"],
];

beforeEach(() => {
  state.search = "";
  vi.mocked(gateway.getTaskSummary).mockResolvedValue({
    total: 10,
    byStatus: {
      TODO: 3,
      IN_PROGRESS: 4,
      UNDER_REVIEW: 1,
      BLOCKED: 0,
      COMPLETED: 2,
      CANCELLED: 0,
    },
    overdue: 2,
    dueThisWeek: 3,
    departments: 4,
  });
  vi.mocked(gateway.listAssignableDepartments).mockResolvedValue([
    { id: PRODUCTION, name: "Production" },
    { id: "0190f1d2-0000-7000-8000-0000000000ab", name: "Marketing" },
  ]);
  vi.mocked(gateway.listAssignablePeople).mockResolvedValue([
    {
      ...HANA,
      departmentId: PRODUCTION,
      departmentName: "Production",
      role: "DEPARTMENT_MANAGER",
    },
  ] as never);
  vi.mocked(gateway.listEligibleAssignees).mockResolvedValue([]);
});

afterEach(() => vi.resetAllMocks());

describe("Tasks page", () => {
  it("shows the overview counts, the role's actions and real task rows", async () => {
    givenAccess("SUPER_ADMIN", SUPER_ADMIN_GRANTS);
    givenTasks([OVERDUE, DONE]);
    renderPage();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Tasks" }),
    ).toBeVisible();
    expect(await screen.findByText("3 due this week")).toBeVisible();
    expect(screen.getByText("2 overdue")).toBeVisible();
    const overview = screen.getByRole("region", { name: "Task overview" });
    expect(
      within(overview).getByRole("button", { name: /Total tasks\s*10/ }),
    ).toBeVisible();
    expect(within(overview).getByText("Across 4 departments")).toBeVisible();
    expect(within(overview).getByText("+1 awaiting review")).toBeVisible();
    expect(within(overview).getByText("20% completion rate")).toBeVisible();
    expect(screen.getByRole("button", { name: "Create task" })).toBeVisible();

    const table = await screen.findByRole("table", { name: "Tasks" });
    const row = within(table)
      .getByRole("link", { name: "LED screen rental quotes" })
      .closest("tr")!;
    expect(row).toHaveTextContent("TSK-016");
    expect(row).toHaveTextContent("Production");
    expect(row).toHaveTextContent("Hana Tesfaye");
    expect(row).toHaveTextContent("Department Manager · Production");
    expect(row).toHaveTextContent(/days overdue/);
    expect(
      within(row).getByRole("link", { name: "View TSK-016" }),
    ).toHaveAttribute("href", `/tasks/${OVERDUE.id}`);
    expect(
      within(row).getByRole("link", { name: "Edit TSK-016" }),
    ).toHaveAttribute("href", `/tasks/${OVERDUE.id}?edit=1`);
    expect(
      within(row).getByRole("button", { name: "Update status of TSK-016" }),
    ).toBeEnabled();

    const doneRow = within(table)
      .getByRole("link", { name: "Sponsor deck refresh" })
      .closest("tr")!;
    expect(doneRow).toHaveTextContent("Completed");
    expect(doneRow).toHaveTextContent("Unassigned");
    // A completed task has no status move left.
    expect(
      within(doneRow).getByRole("button", { name: "Update status of TSK-012" }),
    ).toBeDisabled();
  });

  it("sends the default deadline sort and page size to the existing list API", async () => {
    givenAccess("SUPER_ADMIN", SUPER_ADMIN_GRANTS);
    givenTasks([OVERDUE]);
    renderPage();
    await screen.findByRole("table", { name: "Tasks" });
    expect(gateway.listTasks).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "DUE_AT", page: 1, pageSize: 20 }),
      expect.anything(),
    );
  });

  it("gives a Department Member no create or edit, only their own status moves", async () => {
    givenAccess("DEPARTMENT_MEMBER", [
      ["task.read", "SELF"],
      ["task.update_status", "SELF"],
    ]);
    const mine = taskWith({
      ...OVERDUE,
      assignees: [
        {
          ...person(VIEWER, "Robin", "Doer"),
          assignedAt: "2026-12-01T09:00:00.000Z",
          acceptedAt: null,
        },
      ],
    });
    givenTasks([mine]);
    renderPage();
    await screen.findByRole("table", { name: "Tasks" });
    expect(
      screen.queryByRole("button", { name: "Create task" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Track and update the work assigned to you/),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit TSK-016" })).toBeDisabled();
    // Nothing to list people from, and a single department: no such filters.
    expect(screen.queryByLabelText("Department")).not.toBeInTheDocument();
    expect(gateway.listAssignablePeople).not.toHaveBeenCalled();
    expect(gateway.listAssignableDepartments).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Update status of TSK-016" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Update status" });
    vi.mocked(gateway.transitionTask).mockResolvedValue(mine as never);
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Move to In progress" }),
    );
    await waitFor(() =>
      expect(gateway.transitionTask).toHaveBeenCalledWith(
        mine.id,
        "IN_PROGRESS",
      ),
    );
  });

  it("keeps filters in the URL: KPI cards, selects and a debounced search", async () => {
    givenAccess("SUPER_ADMIN", SUPER_ADMIN_GRANTS);
    givenTasks([OVERDUE]);
    renderPage();
    await screen.findByRole("table", { name: "Tasks" });

    await userEvent.click(
      within(screen.getByRole("region", { name: "Task overview" })).getByRole(
        "button",
        { name: /^Overdue/ },
      ),
    );
    expect(state.replace).toHaveBeenLastCalledWith("/tasks?status=OVERDUE", {
      scroll: false,
    });

    await userEvent.selectOptions(screen.getByLabelText("Priority"), "HIGH");
    expect(state.replace).toHaveBeenLastCalledWith("/tasks?priority=HIGH", {
      scroll: false,
    });

    await userEvent.selectOptions(
      screen.getByLabelText("Department"),
      "Marketing",
    );
    expect(state.replace).toHaveBeenLastCalledWith(
      "/tasks?department=0190f1d2-0000-7000-8000-0000000000ab",
      { scroll: false },
    );

    await userEvent.type(screen.getByLabelText("Search tasks"), "TSK-016");
    await waitFor(() =>
      expect(state.replace).toHaveBeenLastCalledWith("/tasks?q=TSK-016", {
        scroll: false,
      }),
    );
  });

  it("reads its view from the URL and offers to clear filters when nothing matches", async () => {
    state.search = "status=BLOCKED&sort=PRIORITY";
    givenAccess("SUPER_ADMIN", SUPER_ADMIN_GRANTS);
    givenTasks([]);
    renderPage();
    expect(
      await screen.findByRole("heading", {
        name: "No tasks match these filters",
      }),
    ).toBeVisible();
    expect(gateway.listTasks).toHaveBeenCalledWith(
      expect.objectContaining({ status: "BLOCKED", sort: "PRIORITY" }),
      expect.anything(),
    );
    await userEvent.click(
      screen.getAllByRole("button", { name: "Clear filters" })[0]!,
    );
    expect(state.replace).toHaveBeenLastCalledWith("/tasks?sort=PRIORITY", {
      scroll: false,
    });
  });

  it("groups the page's tasks into status columns in the board view", async () => {
    state.search = "view=board";
    givenAccess("SUPER_ADMIN", SUPER_ADMIN_GRANTS);
    givenTasks([OVERDUE, DONE]);
    renderPage();
    const board = await screen.findByRole("region", { name: "Board" });
    const todo = within(board).getByRole("region", { name: /To do/ });
    expect(
      within(todo).getByRole("link", { name: /LED screen rental quotes/ }),
    ).toHaveAttribute("href", `/tasks/${OVERDUE.id}`);
    const completed = within(board).getByRole("region", { name: /Completed/ });
    expect(within(completed).getByText("Sponsor deck refresh")).toBeVisible();
  });

  it("shows a retryable error when the list cannot load", async () => {
    givenAccess("SUPER_ADMIN", SUPER_ADMIN_GRANTS);
    vi.mocked(gateway.listTasks).mockRejectedValueOnce(
      new Error("The tasks could not be loaded."),
    );
    renderPage();
    expect(
      await screen.findByRole("heading", {
        name: "The tasks could not be loaded",
      }),
    ).toBeVisible();
    givenTasks([OVERDUE]);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table", { name: "Tasks" })).toBeVisible();
  });
});
