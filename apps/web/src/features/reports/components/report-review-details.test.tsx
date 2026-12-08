import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";

import type { ReportDetail } from "../lib/report-presentation";
import { ReportReviewDetails } from "./report-review-details";

const { get, post } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock("@/lib/api/browser", () => ({
  browserApi: { GET: get, POST: post, PATCH: vi.fn() },
}));

const now = "2026-12-03T07:42:00.000Z";
const author = {
  id: "author-1",
  email: "abebe@example.test",
  firstName: "Abebe",
  lastName: "Negash",
};
function reportOf(overrides: Partial<ReportDetail> = {}): ReportDetail {
  return {
    id: "report-1",
    authorId: "author-1",
    author,
    departmentId: "department-1",
    description: "Automated verification of the report description field.",
    title: "Smoke test report",
    type: "DAILY",
    status: "SUBMITTED",
    periodStart: "2026-12-03",
    periodEnd: "2026-12-03",
    departmentActivities: null,
    majorAchievements: null,
    challenges: null,
    nextWeekPlan: null,
    problemsEncountered: "Generator failed at noon today.",
    nextDayPlan: "Swap the generator.",
    departmentPerformance: null,
    employeePerformance: null,
    lessonsLearned: null,
    recommendations: null,
    workspaceIds: [],
    reviews: [],
    submittedAt: now,
    reviewedAt: null,
    reviewerId: null,
    reportToId: "reviewer-1",
    reportTo: {
      id: "reviewer-1",
      email: "rahel@example.test",
      firstName: "Rahel",
      lastName: "Manager",
    },
    sources: [],
    createdAt: now,
    updatedAt: now,
    facts: {
      asOf: now,
      completedTasksInPeriod: 0,
      inProgressTasksNow: 0,
      pendingTasksNow: 0,
      overdueTasksNow: 0,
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
    ...overrides,
  };
}

const ok = (data: unknown, status = 200) => ({ data, response: { status } });

type Role =
  "DEPARTMENT_MANAGER" | "ADMIN" | "SUPER_ADMIN" | "DEPARTMENT_MEMBER";
function access(
  role: Role = "DEPARTMENT_MANAGER",
  userId = "reviewer-1",
  keys: string[] = ["report.read", "report.review"],
): CurrentAccess {
  return {
    userId,
    role,
    department: { id: "department-1", name: "Production", active: true },
    grants: keys.map((permissionKey) => ({
      permissionKey,
      scope: role === "DEPARTMENT_MANAGER" ? "DEPARTMENT" : "ORGANIZATION",
    })),
  } as CurrentAccess;
}

let current: ReportDetail;
let queue: string[];
beforeEach(() => {
  vi.resetAllMocks();
  current = reportOf();
  queue = ["report-0", "report-1", "report-2"];
  get.mockImplementation(async (path: string) => {
    if (path === "/api/v1/reports/{id}") return ok(current);
    if (path === "/api/v1/reports/{reportId}/files")
      return ok({ items: [], page: 1, pageSize: 50, total: 0 });
    if (path === "/api/v1/reports")
      return ok({
        items: queue.map((id) => ({ ...reportOf({ id }), id })),
        page: 1,
        pageSize: 100,
        total: queue.length,
      });
    return ok({ items: [] });
  });
  // The API records the decision; the page reloads the report.
  post.mockImplementation(
    async (
      path: string,
      options: {
        body: { outcome: "REVIEWED" | "CHANGES_REQUESTED"; note?: string };
      },
    ) => {
      if (path !== "/api/v1/reports/{id}/reviews") return ok({});
      current = {
        ...current,
        status: options.body.outcome,
        reviewerId: "reviewer-1",
        reviewedAt: now,
        reviews: [
          {
            id: "review-1",
            reviewerId: "reviewer-1",
            outcome: options.body.outcome,
            note: options.body.note ?? null,
            reviewedAt: now,
          },
        ],
      };
      return ok(current, 201);
    },
  );
});

function setup(currentAccess = access()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ReportReviewDetails access={currentAccess} reportId="report-1" />
    </QueryClientProvider>,
  );
}

const decisionPanel = () => screen.getByRole("region", { name: "Your review" });

describe("ReportReviewDetails", () => {
  it("shows the submitted report as the design lays it out", async () => {
    setup();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Smoke test report",
      }),
    ).toBeInTheDocument();
    // No breadcrumbs: the page closes back to Reports.
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute(
      "href",
      "/reports",
    );
    expect(screen.getByText("Awaiting your review")).toBeInTheDocument();
    expect(screen.getByText("Daily report")).toBeInTheDocument();
    expect(screen.getByText("All sections complete")).toBeInTheDocument();
    expect(screen.getAllByText("Abebe Negash").length).toBeGreaterThan(0);
    expect(screen.getByText("Thu, Dec 3, 2026")).toBeInTheDocument();
    expect(screen.getByText("Dec 3, 2026 · 10:42 AM EAT")).toBeInTheDocument();
    expect(screen.getByText("Production")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Automated verification of the report description field.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Generator failed at noon today."),
    ).toBeInTheDocument();
    expect(screen.getByText("5 words")).toBeInTheDocument();
    expect(screen.getByText("3 words")).toBeInTheDocument();
    expect(screen.getAllByText("2 of 2 filled")).toHaveLength(2);
    expect(await screen.findByText("No files attached.")).toBeInTheDocument();
    expect(screen.getByText("Waiting on your decision")).toBeInTheDocument();
    expect(screen.getByText("Dec 3, 2026 · 1 day")).toBeInTheDocument();
    expect(within(decisionPanel()).getAllByRole("radio")).toHaveLength(2);
  });

  it("approves the report and shows the decision", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("radio", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Approve report" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/v1/reports/{id}/reviews",
        expect.objectContaining({
          params: { path: { id: "report-1" } },
          body: { outcome: "REVIEWED" },
        }),
      ),
    );
    expect(
      await screen.findByRole("heading", { name: "Report approved" }),
    ).toHaveFocus();
    expect(
      screen.getByText("The author has been notified."),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Approved");
    expect(screen.getByText("Reviewed by you")).toBeInTheDocument();
    expect(screen.getByText("Report closed")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("returns the report for revision only with a comment", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Submit decision" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose Approve or Request changes first.",
    );
    await user.click(screen.getByRole("radio", { name: "Request changes" }));
    expect(screen.getByLabelText(/Comment/)).toHaveAttribute(
      "placeholder",
      "Tell the author what to change and why.",
    );
    await user.click(
      screen.getByRole("button", { name: "Send back for changes" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Add a comment so the author knows what to change.",
    );
    expect(screen.getByLabelText(/Comment/)).toHaveFocus();
    expect(post).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Comment/), "Add the fuel costs.");
    await user.click(
      screen.getByRole("button", { name: "Send back for changes" }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/v1/reports/{id}/reviews",
        expect.objectContaining({
          body: { outcome: "CHANGES_REQUESTED", note: "Add the fuel costs." },
        }),
      ),
    );
    expect(
      await screen.findByRole("heading", { name: "Changes requested" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The report is back with the author to revise."),
    ).toBeInTheDocument();
    expect(screen.getByText("Add the fuel costs.")).toBeInTheDocument();
    expect(screen.getByText("Returned to the author")).toBeInTheDocument();
  });

  it("shows a failed decision and keeps the choice", async () => {
    const user = userEvent.setup();
    post.mockResolvedValue({
      error: { detail: "This report was already reviewed." },
      response: { status: 409 },
    });
    setup();
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("radio", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Approve report" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Approve" })).toBeChecked();
  });

  it.each([
    ["Admin", access("ADMIN", "reviewer-1")],
    ["Super Admin", access("SUPER_ADMIN", "reviewer-1")],
  ] as const)(
    "offers the decision to the %s it was sent to",
    async (_, who) => {
      setup(who);
      await screen.findByRole("heading", { level: 1 });
      expect(
        screen.getByRole("radio", { name: "Approve" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("radio", { name: "Request changes" }),
      ).toBeInTheDocument();
    },
  );

  it("lets Super Admin decide a report sent to someone else", async () => {
    current = reportOf({ reportToId: "admin-9" });
    setup(access("SUPER_ADMIN", "super-1"));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("radio", { name: "Approve" })).toBeInTheDocument();
  });

  it("offers no decision to a reader who isn't the reviewer", async () => {
    current = reportOf({
      reportToId: "someone-else",
      reportTo: {
        id: "someone-else",
        email: "x@example.test",
        firstName: "Sara",
        lastName: "Admin",
      },
    });
    setup();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(
      screen.getByText(
        "This report was sent to Sara Admin. You can read it, but only they can review it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Awaiting review")).toBeInTheDocument();
  });

  it("offers no decision without the review grant", async () => {
    setup(access("DEPARTMENT_MANAGER", "reviewer-1", ["report.read"]));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Submit decision" }),
    ).toBeNull();
  });

  it("walks the review queue with previous and next", async () => {
    setup();
    await screen.findByRole("heading", { level: 1 });
    expect(
      await screen.findByRole("link", { name: "Previous report" }),
    ).toHaveAttribute("href", "/reports?report=report-0");
    expect(screen.getByRole("link", { name: "Next report" })).toHaveAttribute(
      "href",
      "/reports?report=report-2",
    );
  });

  it("blocks a report the caller may not read", async () => {
    get.mockImplementation(async (path: string) =>
      path === "/api/v1/reports/{id}"
        ? { error: { code: "forbidden" }, response: { status: 403 } }
        : ok({ items: [] }),
    );
    setup();
    expect(
      await screen.findByRole("heading", {
        name: "This report isn't available",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("exports the report as JSON from the top bar", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => "blob:report");
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL,
        revokeObjectURL: vi.fn(),
      }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    try {
      setup();
      await user.click(
        await screen.findByRole("button", { name: "Export JSON" }),
      );
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      expect(get).toHaveBeenCalledWith(
        "/api/v1/reports/{id}/export",
        expect.objectContaining({ params: { path: { id: "report-1" } } }),
      );
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("never offers the author a decision on their own report", async () => {
    setup(access("DEPARTMENT_MEMBER", "author-1"));
    expect(await screen.findByText("Opening report…")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
