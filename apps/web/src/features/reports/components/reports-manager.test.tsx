import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";

import type { Report, ReportDetail } from "../lib/report-presentation";
import { ReportsManager } from "./reports-manager";

const { get, post, patch } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));
vi.mock("@/lib/api/browser", () => ({
  browserApi: { GET: get, POST: post, PATCH: patch },
}));
// The page's query string, as a notification link would set it.
const nav = vi.hoisted(() => ({ search: "", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ push: nav.push }),
}));

const now = "2024-03-04T10:00:00.000Z";
function report(overrides: Partial<Report> = {}): Report {
  return {
    id: "report-1",
    authorId: "author-1",
    departmentId: null,
    description: null,
    title: "Weekly production",
    type: "WEEKLY",
    status: "SUBMITTED",
    periodStart: "2024-02-26",
    periodEnd: "2024-03-03",
    departmentActivities: "Rehearsals",
    majorAchievements: "Launch",
    challenges: "Rain",
    nextWeekPlan: "Tour",
    problemsEncountered: null,
    nextDayPlan: null,
    departmentPerformance: null,
    employeePerformance: null,
    lessonsLearned: null,
    recommendations: null,
    workspaceIds: [],
    reviews: [],
    submittedAt: now,
    reviewedAt: null,
    reviewerId: null,
    reportToId: null,
    reportTo: null,
    author: null,
    sources: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
const detail: ReportDetail = {
  ...report(),
  facts: {
    asOf: now,
    completedTasksInPeriod: 4,
    inProgressTasksNow: 1,
    pendingTasksNow: 3,
    overdueTasksNow: 2,
    totalProjectsNow: null,
    completedProjectsNow: null,
    activeProjectsNow: null,
    eventTotalTasksNow: null,
    eventCompletedTasksNow: null,
    eventIncompleteTasksNow: null,
    eventPlannedAmount: null,
    eventBudgetCurrency: null,
    eventActualApproved: null,
    eventActualPending: null,
  },
};
const none = { current: 0, previous: 0 };
const summary = (from: string, to: string) => ({
  from,
  to,
  previousFrom: from,
  previousTo: to,
  unit: "DAY",
  buckets: [],
  submitted: { current: 1, previous: 0 },
  onTimeRate: { current: 100, previous: null },
  avgReviewHours: { current: null, previous: null },
  awaitingReview: none,
  byType: [{ type: "WEEKLY", count: 1 }],
  byDepartment: [],
  pipeline: { draft: 0, awaitingReview: 1, approved: 0, returned: 0 },
  avgApprovalHours: null,
  departments: [{ id: "department-1", name: "Production" }],
  asOf: now,
});
const ok = (data: unknown, status = 200) => ({ data, response: { status } });
const fail = (code: string, status: number) => ({
  error: { code, status },
  response: { status },
});

function access(...keys: string[]): CurrentAccess {
  return {
    userId: "author-1",
    grants: ["report.read", ...keys].map((permissionKey) => ({
      permissionKey,
      scope: "ORGANIZATION",
    })),
  } as CurrentAccess;
}

let total: number;
type GetOptions = {
  params?: { query?: Record<string, unknown>; path?: { id?: string } };
};
const defaultGet = async (path: string, options?: GetOptions) => {
  if (path === "/api/v1/reports") {
    const page = Number(options?.params?.query?.page ?? 1);
    return ok({
      items:
        page === 1
          ? [report()]
          : [report({ id: "report-2", title: "Other report" })],
      page,
      pageSize: 10,
      total,
    });
  }
  if (path === "/api/v1/reports/summary") {
    const query = options?.params?.query ?? {};
    return ok(summary(String(query.from), String(query.to)));
  }
  if (path === "/api/v1/reports/{id}") return ok(detail);
  if (path === "/api/v1/reports/{id}/export") return ok(detail);
  return ok({ items: [], page: 1, pageSize: 100, total: 0 });
};
beforeEach(() => {
  vi.resetAllMocks();
  nav.search = "";
  nav.push.mockReset();
  total = 1;
  get.mockImplementation(defaultGet);
  post.mockResolvedValue(ok(report({ status: "DRAFT" }), 201));
  patch.mockResolvedValue(ok(report({ status: "DRAFT" })));
});

/** `embedded`: inside a workspace tab, where a report opens in the inline
 * panel. On the Reports page itself a report opens full-page instead. */
function setup(currentAccess = access(), embedded = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ReportsManager access={currentAccess} embedded={embedded} />
    </QueryClientProvider>,
  );
  return client;
}

describe("ReportsManager", () => {
  it("uses server-filtered pages and refreshes detail independently", async () => {
    const user = userEvent.setup();
    total = 12;
    setup(access(), true);
    expect(await screen.findByText("12 reports")).toBeVisible();
    // The list opens on every readable report: no date range is sent.
    const firstList = get.mock.calls.find(
      (call) => call[0] === "/api/v1/reports",
    )!;
    expect(firstList[1].params.query).not.toHaveProperty("from");
    expect(firstList[1].params.query).not.toHaveProperty("to");
    await user.selectOptions(screen.getByLabelText("Type"), "WEEKLY");
    await user.selectOptions(screen.getByLabelText("Status"), "AWAITING");
    await user.click(screen.getByRole("button", { name: /Choose dates/ }));
    const from = screen.getByLabelText("From (EAT)");
    const to = screen.getByLabelText("To (EAT)");
    await user.clear(from);
    await user.type(from, "2024-02-01");
    await user.clear(to);
    await user.type(to, "2024-03-01");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    // The range moves the summary; the list follows it once asked to.
    await user.click(
      screen.getByRole("button", { name: "Only this date range" }),
    );
    // The range and every filter reach the server together, so it filters
    // before it paginates.
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/api/v1/reports",
        expect.objectContaining({
          params: {
            query: expect.objectContaining({
              type: "WEEKLY",
              statuses: "SUBMITTED,UNDER_REVIEW",
              from: "2024-02-01",
              to: "2024-03-01",
              page: 1,
            }),
          },
        }),
      ),
    );
    // The same range drives the summary above the table.
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/api/v1/reports/summary",
        expect.objectContaining({
          params: {
            query: expect.objectContaining({
              from: "2024-02-01",
              to: "2024-03-01",
            }),
          },
        }),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/api/v1/reports",
        expect.objectContaining({
          params: { query: expect.objectContaining({ page: 2 }) },
        }),
      ),
    );
    await user.click(
      screen.getAllByRole("button", { name: /Other report/ })[0]!,
    );
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/api/v1/reports/{id}",
        expect.objectContaining({ params: { path: { id: "report-2" } } }),
      ),
    );
    expect(await screen.findByText("Work facts")).toBeVisible();
  });

  it("does not show metrics when the server denies a selected report", async () => {
    const user = userEvent.setup();
    get.mockImplementation(async (path: string, options?: GetOptions) =>
      path === "/api/v1/reports"
        ? ok({ items: [report()], page: 1, pageSize: 10, total: 1 })
        : path === "/api/v1/reports/summary"
          ? defaultGet(path, options)
          : fail("PERMISSION_DENIED", 403),
    );
    setup(access(), true);
    await screen.findByText("1 report");
    await user.click(
      screen.getAllByRole("button", { name: /Weekly production/ })[0]!,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Report detail is unavailable",
    );
    expect(
      screen.queryByText("Tasks completed in period"),
    ).not.toBeInTheDocument();
  });

  it("creates a real draft, invalidates data, and shows a success state", async () => {
    const user = userEvent.setup();
    setup(access("report.create"));
    await screen.findByText("1 report");
    await user.click(screen.getByRole("button", { name: "New report" }));
    await user.type(screen.getByLabelText("Title"), "Daily work");
    await user.type(screen.getByLabelText("Description"), "Today");
    fireEvent.change(screen.getByLabelText("Period start (EAT)"), {
      target: { value: "2024-02-29" },
    });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/v1/reports",
        expect.objectContaining({
          body: expect.objectContaining({
            title: "Daily work",
            type: "DAILY",
            periodStart: "2024-02-29",
            periodEnd: "2024-02-29",
          }),
        }),
      ),
    );
    expect(await screen.findByText(/Report draft saved/)).toHaveAttribute(
      "role",
      "status",
    );
    // The saved draft opens full-page at its own address.
    expect(nav.push).toHaveBeenCalledWith("/reports?report=report-1");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "New report draft" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      get.mock.calls.filter((call) => call[0] === "/api/v1/reports").length,
    ).toBeGreaterThan(1);
  });

  it("uploads a selected attachment after the report is created", async () => {
    const user = userEvent.setup();
    post.mockImplementation(async (path: string) => {
      if (path === "/api/v1/reports")
        return ok(report({ status: "DRAFT" }), 201);
      if (path === "/api/v1/reports/{reportId}/files/upload-intents")
        return ok({
          id: "file-1",
          filename: "notes.txt",
          mediaType: "text/plain",
          sizeBytes: 5,
          state: "pending",
          intentExpiresAt: now,
          createdAt: now,
          upload: { url: "https://storage.test/upload", fields: {} },
        });
      if (path === "/api/v1/reports/{reportId}/files/{fileId}/finalize")
        return ok({
          id: "file-1",
          filename: "notes.txt",
          mediaType: "text/plain",
          sizeBytes: 5,
          state: "available",
          createdAt: now,
        });
      return ok(report({ status: "DRAFT" }), 201);
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true } as Response);
    vi.stubGlobal("fetch", fetchMock);
    try {
      setup(access("report.create", "report.attachment.create"));
      await screen.findByText("1 report");
      await user.click(screen.getByRole("button", { name: "New report" }));
      await user.type(screen.getByLabelText("Title"), "Daily work");
      await user.type(screen.getByLabelText("Description"), "Today");
      await user.type(screen.getByLabelText("Description"), "Today");
      fireEvent.change(screen.getByLabelText("Period start (EAT)"), {
        target: { value: "2024-02-29" },
      });
      const file = new File(["notes"], "notes.txt", { type: "text/plain" });
      const input = screen.getByLabelText<HTMLInputElement>("Add attachments");
      await user.upload(input, file);
      await user.click(screen.getByRole("button", { name: "Save draft" }));
      await waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          "/api/v1/reports/{reportId}/files/upload-intents",
          expect.objectContaining({
            params: { path: { reportId: "report-1" } },
          }),
        ),
      );
      await waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          "/api/v1/reports/{reportId}/files/{fileId}/finalize",
          expect.objectContaining({
            params: { path: { reportId: "report-1", fileId: "file-1" } },
          }),
        ),
      );
      expect(await screen.findByText(/Report draft saved/)).toHaveAttribute(
        "role",
        "status",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reviews only with a review grant and reconciles the list and detail", async () => {
    const user = userEvent.setup();
    // Inside a workspace tab a linked report (`?report=`) opens in the
    // inline detail panel.
    nav.search = "report=report-1";
    setup(
      {
        userId: "reviewer-1",
        role: "SUPER_ADMIN",
        grants: [
          { permissionKey: "report.read", scope: "ORGANIZATION" },
          { permissionKey: "report.review", scope: "ORGANIZATION" },
        ],
      } as CurrentAccess,
      true,
    );
    await screen.findByText("1 report");
    await screen.findByRole("button", { name: "Mark reviewed" });
    post.mockResolvedValueOnce(ok(report({ status: "REVIEWED" })));
    await user.click(screen.getByRole("button", { name: "Mark reviewed" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/v1/reports/{id}/reviews",
        expect.objectContaining({ body: { outcome: "REVIEWED" } }),
      ),
    );
    expect(await screen.findByText(/Report reviewed/)).toHaveAttribute(
      "role",
      "status",
    );
    expect(
      screen.queryByRole("button", { name: "New report" }),
    ).not.toBeInTheDocument();
  });

  it("submits an authored complete draft and exports only the authorized snapshot", async () => {
    const user = userEvent.setup();
    const draft = { ...detail, status: "DRAFT" as const };
    get.mockImplementation(async (path: string, options?: GetOptions) => {
      if (path === "/api/v1/reports")
        return ok({
          items: [report({ status: "DRAFT" })],
          page: 1,
          pageSize: 10,
          total: 1,
        });
      if (path === "/api/v1/reports/{id}") return ok(draft);
      if (path === "/api/v1/reports/{id}/export") return ok(draft);
      if (path === "/api/v1/reports/summary") return defaultGet(path, options);
      if (path === "/api/v1/reports/eligible-recipients")
        return ok({
          items: [
            {
              id: "manager-1",
              email: "morgan@example.test",
              firstName: "Morgan",
              lastName: "Manager",
              role: "DEPARTMENT_MANAGER",
            },
          ],
        });
      return ok({ items: [] });
    });
    const createObjectURL = vi.fn(() => "blob:report");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    try {
      // Inside a workspace tab a linked report (`?report=`) opens in the
      // inline detail panel.
      nav.search = "report=report-1";
      setup(access("report.submit"), true);
      await screen.findByText("1 report");
      // The author must choose the recipient; none is pre-selected.
      await user.selectOptions(
        await screen.findByLabelText("Submit to"),
        "manager-1",
      );
      await user.click(
        await screen.findByRole("button", { name: "Submit for review" }),
      );
      await waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          "/api/v1/reports/{id}/submit",
          expect.objectContaining({
            params: { path: { id: "report-1" } },
            body: { reportToId: "manager-1" },
          }),
        ),
      );
      expect(await screen.findByText(/Report submitted/)).toHaveAttribute(
        "role",
        "status",
      );
      await user.click(screen.getByRole("button", { name: "Export JSON" }));
      await waitFor(() =>
        expect(get).toHaveBeenCalledWith(
          "/api/v1/reports/{id}/export",
          expect.anything(),
        ),
      );
      expect(createObjectURL).toHaveBeenCalledOnce();
      expect(click).toHaveBeenCalledOnce();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:report");
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("labels each role's view and keeps Super Admin from writing reports", async () => {
    const grants = ["report.read", "report.create"].map((permissionKey) => ({
      permissionKey,
      scope: "ORGANIZATION",
    }));
    const cases = [
      ["SUPER_ADMIN", "Sent to you", false],
      ["ADMIN", "Your reports and reports sent to you", true],
      ["DEPARTMENT_MANAGER", "Your reports and reports sent to you", true],
      ["DEPARTMENT_MEMBER", "Your reports", true],
    ] as const;
    for (const [role, label, canWrite] of cases) {
      const { unmount } = render(
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <ReportsManager
            access={{ userId: "author-1", role, grants } as CurrentAccess}
          />
        </QueryClientProvider>,
      );
      expect(await screen.findByText(label)).toBeVisible();
      await screen.findByText("1 report");
      expect(
        screen.queryByRole("button", { name: "New report" }) !== null,
      ).toBe(canWrite);
      unmount();
    }
  });

  it("keeps the report list available if optional directory enrichment fails", async () => {
    get.mockImplementation(async (path: string, options?: GetOptions) => {
      if (path === "/api/v1/reports")
        return ok({ items: [report()], page: 1, pageSize: 10, total: 1 });
      if (path === "/api/v1/users") return fail("PERMISSION_DENIED", 403);
      return defaultGet(path, options);
    });
    setup(access("user.read"));
    expect(await screen.findByText("1 report")).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Some directory or workspace choices are unavailable",
    );
    expect(
      screen.getByRole("link", { name: "Weekly production" }),
    ).toHaveAttribute("href", "/reports?report=report-1");
    expect(
      screen.getByRole("button", {
        name: "More actions for Weekly production",
      }),
    ).toBeVisible();
  });

  it("prevents duplicate reviews and retains focus and notes while a request is pending", async () => {
    const user = userEvent.setup();
    // Inside a workspace tab a linked report (`?report=`) opens in the
    // inline detail panel.
    nav.search = "report=report-1";
    setup(
      {
        userId: "reviewer-1",
        role: "SUPER_ADMIN",
        grants: [
          { permissionKey: "report.read", scope: "ORGANIZATION" },
          { permissionKey: "report.review", scope: "ORGANIZATION" },
        ],
      } as CurrentAccess,
      true,
    );
    await screen.findByText("1 report");
    const button = await screen.findByRole("button", { name: "Mark reviewed" });
    await user.type(
      screen.getByLabelText("Review note (optional)"),
      "Keep this note",
    );
    let finish!: (value: ReturnType<typeof fail>) => void;
    post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    button.focus();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() =>
      expect(button).toHaveAttribute("aria-disabled", "true"),
    );
    expect(button).toHaveFocus();
    expect(post).toHaveBeenCalledOnce();
    fireEvent.click(button);
    expect(post).toHaveBeenCalledOnce();
    finish(fail("REPORT_CONFLICT", 409));
    await waitFor(() =>
      expect(button).not.toHaveAttribute("aria-disabled", "true"),
    );
    expect(screen.getByLabelText("Review note (optional)")).toHaveValue(
      "Keep this note",
    );
    expect(button).toHaveFocus();
  });
});
