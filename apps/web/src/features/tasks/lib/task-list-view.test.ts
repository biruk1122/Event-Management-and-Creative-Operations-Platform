import { describe, expect, it } from "vitest";

import { TASK_WORKSPACE_FIXTURE } from "./task-fixtures";
import {
  DEFAULT_TASK_LIST_VIEW,
  avatarTone,
  eatDayDifference,
  hasActiveFilters,
  parseTaskListView,
  personInitials,
  serializeTaskListView,
  taskDueInfo,
  taskListParams,
  tasksToCsv,
} from "./task-list-view";
import type { Task } from "./tasks-types";

const USER = "0190f1d2-0000-7000-8000-000000000001";
const DEPARTMENT = "0190f1d2-0000-7000-8000-0000000000aa";

describe("task list view state", () => {
  it("round-trips through the URL and keeps a clean URL for the defaults", () => {
    expect(serializeTaskListView(DEFAULT_TASK_LIST_VIEW).toString()).toBe("");
    const view = {
      search: "gala",
      status: "OVERDUE" as const,
      priority: "HIGH" as const,
      departmentId: DEPARTMENT,
      assignee: `user:${USER}` as const,
      sort: "PRIORITY" as const,
      view: "board" as const,
      page: 3,
    };
    expect(parseTaskListView(serializeTaskListView(view))).toEqual(view);
  });

  it("ignores unknown or malformed values instead of sending them", () => {
    const view = parseTaskListView(
      new URLSearchParams(
        "status=DONE&priority=CRITICAL&department=not-a-uuid&assignee=user:nope&sort=TITLE&view=grid&page=-2",
      ),
    );
    expect(view).toEqual(DEFAULT_TASK_LIST_VIEW);
    expect(hasActiveFilters(view)).toBe(false);
  });

  it("maps the filters onto the existing list query", () => {
    const base = { ...DEFAULT_TASK_LIST_VIEW };
    expect(
      taskListParams({ ...base, status: "OVERDUE" }, USER, 20),
    ).toMatchObject({ status: null, overdue: true, sort: "DUE_AT" });
    expect(
      taskListParams({ ...base, status: "BLOCKED" }, USER, 20),
    ).toMatchObject({ status: "BLOCKED" });
    expect(taskListParams({ ...base, assignee: "me" }, USER, 20)).toMatchObject(
      { assigneeId: USER },
    );
    expect(
      taskListParams({ ...base, assignee: "created" }, USER, 20),
    ).toMatchObject({ createdById: USER });
    expect(
      taskListParams({ ...base, assignee: "reporting" }, USER, 20),
    ).toMatchObject({ reportToId: USER });
    expect(
      taskListParams({ ...base, assignee: "reviewer" }, USER, 20),
    ).toMatchObject({ reviewerUnresolved: true });
    expect(
      taskListParams(
        { ...base, assignee: `user:${DEPARTMENT}`, page: 2, search: " a " },
        USER,
        20,
      ),
    ).toMatchObject({ assigneeId: DEPARTMENT, page: 2, search: "a" });
  });
});

describe("deadline wording (East Africa Time)", () => {
  // Tuesday 8 Dec 2026, 10:00 EAT.
  const now = new Date("2026-12-08T07:00:00.000Z");
  const task = (dueAt: string | null, status: Task["status"] = "TODO") => ({
    dueAt,
    status,
  });

  it("counts calendar days in EAT, not UTC", () => {
    // 9 Dec 01:00 EAT is still 8 Dec in UTC, but tomorrow in Addis Ababa.
    expect(eatDayDifference("2026-12-08T22:00:00.000Z", now)).toBe(1);
  });

  it("matches the design's wording", () => {
    expect(taskDueInfo(task("2026-12-03T09:00:00.000Z"), now)).toMatchObject({
      text: "3 Dec 2026",
      detail: "5 days overdue",
      tone: "overdue",
      overdue: true,
    });
    expect(taskDueInfo(task("2026-12-07T09:00:00.000Z"), now).detail).toBe(
      "1 day overdue",
    );
    expect(taskDueInfo(task("2026-12-08T05:00:00.000Z"), now).detail).toBe(
      "Overdue",
    );
    expect(taskDueInfo(task("2026-12-08T15:00:00.000Z"), now)).toMatchObject({
      detail: "Due today",
      tone: "soon",
    });
    expect(taskDueInfo(task("2026-12-09T09:00:00.000Z"), now).detail).toBe(
      "Due tomorrow",
    );
    expect(taskDueInfo(task("2026-12-10T09:00:00.000Z"), now)).toMatchObject({
      detail: "In 2 days",
      tone: "soon",
    });
    expect(taskDueInfo(task("2026-12-22T09:00:00.000Z"), now)).toMatchObject({
      detail: "In 14 days",
      tone: "normal",
      short: "22 Dec",
    });
  });

  it("never calls finished work overdue", () => {
    expect(
      taskDueInfo(task("2026-11-30T09:00:00.000Z", "COMPLETED"), now),
    ).toMatchObject({ detail: "Completed", tone: "done", overdue: false });
    expect(
      taskDueInfo(task("2026-11-30T09:00:00.000Z", "CANCELLED"), now),
    ).toMatchObject({ detail: "Cancelled", overdue: false });
    expect(taskDueInfo(task(null), now)).toMatchObject({
      text: "No deadline",
      overdue: false,
    });
  });
});

describe("people and export", () => {
  it("derives initials and a stable avatar tone", () => {
    expect(
      personInitials({ firstName: "Hana", lastName: "Tesfaye", email: "h@x" }),
    ).toBe("HT");
    expect(
      personInitials({ firstName: null, lastName: null, email: "robin@x" }),
    ).toBe("RO");
    expect(avatarTone(USER)).toBe(avatarTone(USER));
    expect([0, 1, 2, 3, 4]).toContain(avatarTone(DEPARTMENT));
  });

  it("writes a CSV that quotes commas and neutralises spreadsheet formulas", () => {
    const base = TASK_WORKSPACE_FIXTURE.tasks[0]!;
    const csv = tasksToCsv(
      [
        {
          ...base,
          identifier: "TSK-042",
          title: "=HYPERLINK(evil)",
          description: null,
          priority: "HIGH",
          status: "IN_PROGRESS",
          dueAt: "2026-12-03T09:00:00.000Z",
          startAt: null,
          progress: 40,
          assignees: [
            {
              id: USER,
              email: "robin@example.com",
              firstName: "Robin",
              lastName: "Doer, Jr",
              assignedAt: "2026-12-01T09:00:00.000Z",
              acceptedAt: null,
            },
          ],
        },
      ],
      () => "Production",
    );
    const [header, row] = csv.split("\r\n");
    expect(header).toBe(
      "ID,Title,Department,Assignees,Priority,Status,Start (EAT),Deadline (EAT),Progress,Created by,Reports to",
    );
    expect(row).toContain("TSK-042,'=HYPERLINK(evil),Production");
    expect(row).toContain('"Robin Doer, Jr",High,In progress,,3 Dec 2026,40%');
  });
});
