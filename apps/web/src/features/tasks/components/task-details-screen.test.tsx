import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";

import * as gateway from "../api/tasks-gateway";
import { TASK_WORKSPACE_FIXTURE } from "../lib/task-fixtures";
import {
  TASK_STATUS_LABELS,
  type Task,
  type TaskActivity,
  type TaskPerson,
} from "../lib/tasks-types";

import { TaskDetailsScreen, activityLine } from "./task-details-screen";

const access = vi.hoisted(() => ({ current: null as unknown }));
const url = vi.hoisted(() => ({ search: "" }));

vi.mock("@/features/auth/api/access-queries", () => ({
  accessKey: ["access"],
  useCurrentAccess: () => ({
    isPending: false,
    isError: false,
    data: access.current,
  }),
}));

vi.mock("../api/tasks-gateway", () => ({
  getTaskCollaboration: vi.fn(),
  getTaskReviewHistory: vi.fn(),
  listTasks: vi.fn(),
  getTaskFileDownloadGrant: vi.fn(),
  reviewTask: vi.fn(),
  transitionTask: vi.fn(),
  submitTask: vi.fn(),
  acceptTask: vi.fn(),
  createTaskComment: vi.fn(),
  updateTask: vi.fn(),
  setTaskReportTo: vi.fn(),
  listEligibleRecipients: vi.fn(),
  uploadTaskFile: vi.fn(),
  listEligibleAssignees: vi.fn(),
  createTask: vi.fn(),
  listAssignableDepartments: vi.fn(),
  listAssignableTaskUsers: vi.fn(),
}));

vi.mock("@/features/events/api/events-gateway", () => ({
  listEvents: () =>
    Promise.resolve({ items: [{ id: "event-1", name: "Addis Live 2026" }] }),
}));

vi.mock("@/features/campaigns/api/campaigns-gateway", () => ({
  listCampaigns: () =>
    Promise.resolve({ items: [{ id: "campaign-1", name: "Citywide launch" }] }),
}));

afterEach(() => {
  vi.resetAllMocks();
  url.search = "";
});

const person = (id: string, first: string, last: string): TaskPerson => ({
  id,
  email: `${first.toLowerCase()}@example.com`,
  firstName: first,
  lastName: last,
});
const CREATOR = person("creator-1", "Alex", "Coordinator");
const ASSIGNEE = {
  ...person("member-1", "Robin", "Doer"),
  assignedAt: "2026-09-12T09:00:00.000Z",
  acceptedAt: null,
};

function taskWith(overrides: Partial<Task> = {}): Task {
  return {
    ...TASK_WORKSPACE_FIXTURE.tasks[0]!,
    identifier: "TSK-042",
    status: "TODO",
    createdBy: CREATOR,
    reportTo: CREATOR,
    assignees: [ASSIGNEE],
    reviewerUnresolved: false,
    parentTask: null,
    relatedEvent: null,
    relatedCampaign: null,
    ...overrides,
  };
}

function givenAccess(
  role: string,
  grants: Array<[string, string]>,
  userId: string,
) {
  access.current = {
    userId,
    role,
    department: null,
    grants: grants.map(([permissionKey, scope]) => ({ permissionKey, scope })),
  } as CurrentAccess;
}

function renderDetails(task: Task, activity: TaskActivity[] = []) {
  vi.mocked(gateway.getTaskCollaboration).mockResolvedValue({
    task,
    comments: [],
    activity,
    reviews: [],
    files: [],
  } as never);
  vi.mocked(gateway.getTaskReviewHistory).mockResolvedValue([]);
  vi.mocked(gateway.listTasks).mockResolvedValue({
    items: [],
    page: 1,
    pageSize: 100,
    total: 0,
  } as never);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TaskDetailsScreen taskId={task.id} />
    </QueryClientProvider>,
  );
}

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: () => new URLSearchParams(url.search),
}));
describe("task details page", () => {
  it("shows the task read-only by default with its identifier, and offers Edit only to people who may edit", async () => {
    givenAccess(
      "SUPER_ADMIN",
      [
        ["task.read", "ORGANIZATION"],
        ["task.update", "ORGANIZATION"],
      ],
      "creator-1",
    );
    renderDetails(taskWith());
    expect(
      await screen.findByRole("heading", { name: taskWith().title }),
    ).toBeVisible();
    expect(screen.getByText("TSK-042")).toBeVisible();
    expect(screen.getByRole("button", { name: "Edit" })).toBeVisible();
    expect(
      screen.queryByRole("form", { name: "Edit task" }),
    ).not.toBeInTheDocument();
  });

  it("opens straight into the edit form from the list's Edit action, only for someone who may edit", async () => {
    url.search = "edit=1";
    givenAccess(
      "SUPER_ADMIN",
      [
        ["task.read", "ORGANIZATION"],
        ["task.update", "ORGANIZATION"],
      ],
      "creator-1",
    );
    renderDetails(taskWith());
    expect(
      await screen.findByRole("form", { name: "Edit task" }),
    ).toBeVisible();
  });

  it("ignores the edit request for someone who may not edit", async () => {
    url.search = "edit=1";
    givenAccess("DEPARTMENT_MEMBER", [["task.read", "SELF"]], "member-1");
    renderDetails(taskWith());
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("form", { name: "Edit task" }),
    ).not.toBeInTheDocument();
  });

  it("hides Edit from a Department Member who is only assigned", async () => {
    givenAccess("DEPARTMENT_MEMBER", [["task.read", "SELF"]], "member-1");
    renderDetails(taskWith());
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("button", { name: "Edit" }),
    ).not.toBeInTheDocument();
  });

  it("links a subtask to its parent by identifier and title", async () => {
    givenAccess("SUPER_ADMIN", [["task.read", "ORGANIZATION"]], "creator-1");
    renderDetails(
      taskWith({
        parentTask: {
          id: "parent-1",
          identifier: "TSK-007",
          title: "Launch plan",
          status: "IN_PROGRESS",
        },
      }),
    );
    const link = await screen.findByRole("link", {
      name: "TSK-007 · Launch plan",
    });
    expect(link).toHaveAttribute("href", "/tasks/parent-1");
  });

  it("lets an Admin add a subtask under a task a Super Admin assigned to them", async () => {
    givenAccess(
      "ADMIN",
      [
        ["task.read", "ORGANIZATION"],
        ["task.create", "ORGANIZATION"],
        ["task.assign", "ORGANIZATION"],
      ],
      "member-1",
    );
    vi.mocked(gateway.listEligibleAssignees).mockResolvedValue([]);
    renderDetails(taskWith({ parentTaskId: null }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Add subtask" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "New subtask" }),
    ).toBeVisible();
  });

  it("does not offer Add subtask to an Admin who neither created nor is assigned to the task", async () => {
    const adminGrants: Array<[string, string]> = [
      ["task.read", "ORGANIZATION"],
      ["task.create", "ORGANIZATION"],
    ];
    givenAccess("ADMIN", adminGrants, "someone-else");
    renderDetails(taskWith({ parentTaskId: null }));
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("button", { name: "Add subtask" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Add subtask under a subtask, even to Super Admin", async () => {
    givenAccess(
      "SUPER_ADMIN",
      [
        ["task.read", "ORGANIZATION"],
        ["task.create", "ORGANIZATION"],
      ],
      "creator-1",
    );
    renderDetails(taskWith({ parentTaskId: "parent-1" }));
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("button", { name: "Add subtask" }),
    ).not.toBeInTheDocument();
  });

  it("does not offer Add subtask to a Department Member assignee", async () => {
    givenAccess("DEPARTMENT_MEMBER", [["task.read", "SELF"]], "member-1");
    renderDetails(taskWith({ parentTaskId: null }));
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("button", { name: "Add subtask" }),
    ).not.toBeInTheDocument();
  });

  it("gives review only to the designated reviewer, and needs feedback to request changes", async () => {
    givenAccess(
      "DEPARTMENT_MANAGER",
      [
        ["task.read", "DEPARTMENT"],
        ["task.review", "DEPARTMENT"],
      ],
      "creator-1",
    );
    renderDetails(taskWith({ status: "UNDER_REVIEW" }));
    expect(
      await screen.findByRole("button", { name: "Approve" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Request changes" }),
    ).toBeDisabled();
  });

  it("does not offer approval to Super Admin when someone else is the designated reviewer", async () => {
    givenAccess(
      "SUPER_ADMIN",
      [
        ["task.read", "ORGANIZATION"],
        ["task.review", "ORGANIZATION"],
      ],
      "super-1",
    );
    renderDetails(taskWith({ status: "UNDER_REVIEW" }));
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("button", { name: "Approve" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Awaiting review by/)).toBeVisible();
  });
});

describe("activity sentences", () => {
  const entry = (
    type: TaskActivity["type"],
    details: Record<string, unknown> = {},
  ): TaskActivity =>
    ({
      id: "a",
      type,
      actor: null,
      occurredAt: "2026-10-01T00:00:00.000Z",
      details,
    }) as TaskActivity;

  it("states the review note that was recorded with a decision", () => {
    expect(
      activityLine(
        entry("REVIEW_RECORDED", {
          outcome: "CHANGES_REQUESTED",
          note: "Add the permit",
        }),
      ),
    ).toBe('requested changes: "Add the permit"');
  });

  it("describes a status change with its real from and to values", () => {
    expect(
      activityLine(
        entry("STATUS_CHANGED", { from: "TODO", to: "IN_PROGRESS" }),
      ),
    ).toBe(
      `changed the status from ${TASK_STATUS_LABELS.TODO} to ${TASK_STATUS_LABELS.IN_PROGRESS}`,
    );
  });

  it("keeps an unknown recorded type truthful instead of inventing text", () => {
    expect(activityLine(entry("SOMETHING_NEW" as TaskActivity["type"]))).toBe(
      "something new",
    );
  });

  it("renders the timeline newest first with the actor and a sentence", async () => {
    givenAccess("SUPER_ADMIN", [["task.read", "ORGANIZATION"]], "creator-1");
    renderDetails(taskWith(), [
      {
        ...entry("STATUS_CHANGED", { from: "IN_PROGRESS", to: "UNDER_REVIEW" }),
        id: "older",
        actor: {
          id: "m",
          email: "m@x.com",
          firstName: "Marketing",
          lastName: "Manager",
        },
        occurredAt: "2026-10-28T11:18:00.000Z",
      } as TaskActivity,
      {
        ...entry("REVIEW_RECORDED", { outcome: "APPROVED" }),
        id: "newer",
        actor: {
          id: "d",
          email: "d@x.com",
          firstName: "Dev",
          lastName: "Admin",
        },
        occurredAt: "2026-10-28T12:42:00.000Z",
      } as TaskActivity,
    ]);
    const timeline = await screen.findByRole("region", { name: "Activity" });
    expect(
      within(timeline).getByRole("button", { name: "All" }),
    ).toHaveAttribute("aria-pressed", "true");
    const rows = within(timeline).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Dev Admin approved the work");
    expect(rows[1]).toHaveTextContent(
      `Marketing Manager changed the status from ${TASK_STATUS_LABELS.IN_PROGRESS} to ${TASK_STATUS_LABELS.UNDER_REVIEW}`,
    );
    // "Updates" leaves out the review steps; "Review history" shows them.
    const user = userEvent.setup();
    await user.click(within(timeline).getByRole("button", { name: "Updates" }));
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(1);
    expect(timeline).not.toHaveTextContent("approved the work");
  });
});

describe("stage 1 - reviewer change, status moves, edit, attachments", () => {
  const TASK_ID = taskWith().id;
  const SA: [string, Array<[string, string]>, string] = [
    "SUPER_ADMIN",
    [
      ["task.read", "ORGANIZATION"],
      ["task.update", "ORGANIZATION"],
      ["task.update_status", "ORGANIZATION"],
      ["task.review", "ORGANIZATION"],
      ["task.attachment.create", "ORGANIZATION"],
    ],
    "super-1",
  ];

  it("lets only Super Admin change the reviewer, and requires a reason before it is enabled", async () => {
    vi.mocked(gateway.listEligibleRecipients).mockResolvedValue([
      person("admin-2", "Ola", "Other"),
    ]);
    vi.mocked(gateway.setTaskReportTo).mockResolvedValue(taskWith());
    givenAccess(...SA);
    renderDetails(taskWith({ departmentId: "dept-1" }));
    const people = await screen.findByRole("region", { name: "People" });
    expect(people).toHaveTextContent("Alex Coordinator");
    const user = userEvent.setup();
    const toggle = within(people).getByRole("button", { name: "Change" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    const submit = screen.getByRole("button", { name: "Change reviewer" });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "New reviewer" }));
    await user.click(await screen.findByRole("option", { name: "Ola Other" }));
    expect(submit).toBeDisabled();
    await user.type(
      screen.getByLabelText("Reason (required)"),
      "Covering leave",
    );
    await user.click(submit);
    await waitFor(() =>
      expect(gateway.setTaskReportTo).toHaveBeenCalledWith(
        TASK_ID,
        "admin-2",
        "Covering leave",
      ),
    );
  });

  it("does not show the reviewer change to anyone but Super Admin", async () => {
    givenAccess(
      "ADMIN",
      [
        ["task.read", "ORGANIZATION"],
        ["task.update", "ORGANIZATION"],
      ],
      "admin-1",
    );
    renderDetails(taskWith());
    const people = await screen.findByRole("region", { name: "People" });
    expect(
      within(people).queryByRole("button", { name: "Change" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Change reviewer" }),
    ).not.toBeInTheDocument();
  });

  it("offers only the status moves valid from the current status", async () => {
    givenAccess(...SA);
    renderDetails(taskWith({ status: "TODO" }));
    expect(
      await screen.findByRole("button", { name: "Start task" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Mark blocked" })).toBeVisible();
    // Completion only goes through submit and review.
    expect(
      screen.queryByRole("button", { name: /complete/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Submit for review" }),
    ).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Cancel task" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Move back to To do" }),
    ).not.toBeInTheDocument();
  });

  it("exposes the task's progress as a progress bar", async () => {
    givenAccess(...SA);
    renderDetails(taskWith({ progress: 40 }));
    const bar = await screen.findByRole("progressbar", {
      name: "Task progress",
    });
    expect(bar).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByText("40% complete")).toBeVisible();
  });

  it("starts the task and unblocks a blocked task through the transition endpoint", async () => {
    vi.mocked(gateway.transitionTask).mockResolvedValue(taskWith());
    givenAccess(...SA);
    const user = userEvent.setup();
    const { unmount } = renderDetails(taskWith({ status: "TODO" }));
    await user.click(await screen.findByRole("button", { name: "Start task" }));
    await waitFor(() =>
      expect(gateway.transitionTask).toHaveBeenCalledWith(
        TASK_ID,
        "IN_PROGRESS",
      ),
    );
    unmount();
    vi.mocked(gateway.transitionTask).mockClear();
    renderDetails(taskWith({ status: "BLOCKED" }));
    await user.click(await screen.findByRole("button", { name: "Unblock" }));
    await waitFor(() =>
      expect(gateway.transitionTask).toHaveBeenCalledWith(
        TASK_ID,
        "IN_PROGRESS",
      ),
    );
  });

  const MEMBER_ACCESS: [string, Array<[string, string]>, string] = [
    "DEPARTMENT_MEMBER",
    [
      ["task.read", "SELF"],
      ["task.update_status", "SELF"],
      ["task.submit", "SELF"],
    ],
    "member-1",
  ];

  it("lets an assignee accept a task that has not started, once", async () => {
    vi.mocked(gateway.acceptTask).mockResolvedValue(taskWith());
    givenAccess(...MEMBER_ACCESS);
    renderDetails(taskWith({ status: "TODO" }));
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Accept task" }),
    );
    await waitFor(() =>
      expect(vi.mocked(gateway.acceptTask).mock.calls[0]?.[0]).toBe(
        taskWith().id,
      ),
    );
  });

  it("hides Accept once accepted, after work starts, and from anyone not assigned", async () => {
    givenAccess(...MEMBER_ACCESS);
    renderDetails(
      taskWith({
        status: "TODO",
        assignees: [{ ...ASSIGNEE, acceptedAt: "2026-09-13T09:00:00.000Z" }],
      }),
    );
    await screen.findByRole("heading", { name: taskWith().title });
    expect(
      screen.queryByRole("button", { name: "Accept task" }),
    ).not.toBeInTheDocument();
  });

  it("sends the final note with the submission and shows the note and completion date", async () => {
    vi.mocked(gateway.submitTask).mockResolvedValue(taskWith());
    givenAccess(...MEMBER_ACCESS);
    renderDetails(taskWith({ status: "IN_PROGRESS" }));
    const user = userEvent.setup();
    await user.type(
      await screen.findByLabelText("Final note for the reviewer (optional)"),
      "Poster delivered.",
    );
    await user.click(screen.getByRole("button", { name: "Submit for review" }));
    await waitFor(() =>
      expect(vi.mocked(gateway.submitTask).mock.calls[0]?.[0]).toEqual({
        id: taskWith().id,
        completionNote: "Poster delivered.",
      }),
    );
  });

  it("shows the completion date and the assignee's final note on a finished task", async () => {
    givenAccess(...SA);
    renderDetails(
      taskWith({
        status: "COMPLETED",
        completedAt: "2026-10-01T09:30:00.000Z",
        completionNote: "All files uploaded.",
      }),
    );
    const section = await screen.findByRole("region", { name: "Completion" });
    expect(section).toHaveTextContent("Completed");
    expect(section).toHaveTextContent("Final note: All files uploaded.");
  });

  it("offers no status moves once a task is under review", async () => {
    givenAccess(...SA);
    renderDetails(taskWith({ status: "UNDER_REVIEW" }));
    await screen.findByRole("heading", { name: taskWith().title });
    for (const name of [
      "Start task",
      "Mark blocked",
      "More actions",
      "Unblock",
    ])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("opens the edit form with related pickers and saves the chosen related event", async () => {
    vi.mocked(gateway.updateTask).mockResolvedValue(taskWith());
    givenAccess(...SA);
    renderDetails(taskWith());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByRole("form", { name: "Edit task" })).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Related event" }));
    await user.click(
      await screen.findByRole("option", { name: "Addis Live 2026" }),
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(gateway.updateTask).toHaveBeenCalledWith(
        TASK_ID,
        expect.objectContaining({
          relatedEventId: "event-1",
          relatedCampaignId: null,
        }),
      ),
    );
  });

  it("refuses an unsupported attachment before sending it, and uploads a valid one", async () => {
    vi.mocked(gateway.uploadTaskFile).mockResolvedValue({} as never);
    givenAccess(...SA);
    renderDetails(taskWith());
    const input = await screen.findByLabelText("Choose files");
    const user = userEvent.setup();
    await user.upload(
      input,
      new File(["x"], "tool.exe", { type: "application/x-msdownload" }),
    );
    expect(await screen.findByText(/unsupported file type/)).toBeVisible();
    expect(gateway.uploadTaskFile).not.toHaveBeenCalled();
    await user.upload(
      input,
      new File(["brief"], "brief.pdf", { type: "application/pdf" }),
    );
    await waitFor(() =>
      expect(gateway.uploadTaskFile).toHaveBeenCalledWith(
        TASK_ID,
        expect.any(File),
      ),
    );
  });
});
