import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentAccess } from "@/features/auth/api/access-queries";

import type { ReportDetail } from "../lib/report-presentation";
import { ReportDraftDetails } from "./report-draft-details";

const { get, post, patch, replace } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("@/lib/api/browser", () => ({
  browserApi: { GET: get, POST: post, PATCH: patch },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
}));

const now = "2026-12-03T08:00:00.000Z";
function draftOf(overrides: Partial<ReportDetail> = {}): ReportDetail {
  return {
    id: "report-1",
    authorId: "author-1",
    departmentId: "department-1",
    description: "Automated verification of the report description field.",
    title: "Smoke test report",
    type: "DAILY",
    status: "DRAFT",
    periodStart: "2026-12-03",
    periodEnd: "2026-12-03",
    departmentActivities: null,
    majorAchievements: null,
    challenges: null,
    nextWeekPlan: null,
    problemsEncountered: null,
    nextDayPlan: null,
    departmentPerformance: null,
    employeePerformance: null,
    lessonsLearned: null,
    recommendations: null,
    workspaceIds: [],
    reviews: [],
    submittedAt: null,
    reviewedAt: null,
    reviewerId: null,
    reportToId: null,
    reportTo: null,
    author: null,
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
const fail = (code: string, status: number) => ({
  error: { code, status },
  response: { status },
});

function access(...keys: string[]): CurrentAccess {
  return {
    userId: "author-1",
    role: "DEPARTMENT_MEMBER",
    department: { id: "department-1", name: "Production", active: true },
    grants: ["report.read", ...keys].map((permissionKey) => ({
      permissionKey,
      scope: "SELF",
    })),
  } as CurrentAccess;
}
const author = () => access("report.create", "report.submit");

const manager = {
  id: "manager-1",
  email: "morgan@example.test",
  firstName: "Morgan",
  lastName: "Manager",
  role: "DEPARTMENT_MANAGER",
};

let current: ReportDetail;
beforeEach(() => {
  vi.resetAllMocks();
  current = draftOf();
  get.mockImplementation(async (path: string) => {
    if (path === "/api/v1/reports/{id}") return ok(current);
    if (path === "/api/v1/reports/{id}/export") return ok(current);
    if (path === "/api/v1/reports/eligible-recipients")
      return ok({ items: [manager] });
    if (path === "/api/v1/reports/{reportId}/files")
      return ok({ items: [], page: 1, pageSize: 50, total: 0 });
    return ok({ items: [], page: 1, pageSize: 100, total: 0 });
  });
  // The API keeps what was saved; the page reloads it.
  patch.mockImplementation(
    async (_path: string, options: { body: Partial<ReportDetail> }) => {
      current = { ...current, ...options.body, updatedAt: now };
      return ok(current);
    },
  );
  post.mockImplementation(async (path: string) => {
    if (path === "/api/v1/reports/{id}/submit") {
      current = { ...current, status: "SUBMITTED", reportToId: "manager-1" };
      return ok(current);
    }
    return ok({});
  });
});

function setup(currentAccess = author()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ReportDraftDetails access={currentAccess} reportId="report-1" />
    </QueryClientProvider>,
  );
}

describe("ReportDraftDetails", () => {
  it("shows the saved draft as the design lays it out", async () => {
    setup();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Smoke test report",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("Reports");
    expect(screen.getByRole("link", { name: "Close" })).toHaveAttribute(
      "href",
      "/reports",
    );
    expect(screen.getByText("Daily report")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Automated verification of the report description field.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Thursday, December 3, 2026")).toBeInTheDocument();
    expect(screen.getByText("Thursday, Dec 3, 2026")).toBeInTheDocument();
    expect(screen.getAllByText("Production")).toHaveLength(2);

    const facts = screen.getByRole("complementary", {
      name: "Report information",
    });
    expect(within(facts).getByText("Status").nextSibling).toHaveTextContent(
      "Draft",
    );
    expect(within(facts).getByText("No reviews yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Related workspaces" }),
    ).toBeNull();

    expect(
      screen.getByText("2 sections left before you can submit"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Add problems encountered and next day's plan. Your draft is saved and private.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "0 of 2 sections complete" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Not provided")).toHaveLength(2);
    expect(screen.getByText("0 of 2 filled")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
    expect(await screen.findByText("No files attached")).toBeInTheDocument();
  });

  it("saves edits without submitting and shows them after reloading", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(
      await screen.findByRole("button", { name: "Add problems" }),
    );
    const dialog = await screen.findByRole("dialog");
    // "Add problems" opens the editor on that section.
    const problems = within(dialog).getByLabelText("Problems encountered");
    expect(problems).toHaveFocus();
    expect(within(dialog).getByLabelText("Title")).toHaveValue(
      "Smoke test report",
    );
    await user.type(problems, "Generator failed at noon.");
    await user.type(
      within(dialog).getByLabelText("Next day's plan"),
      "Swap the generator.",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Save draft" }),
    );

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/api/v1/reports/{id}",
        expect.objectContaining({
          params: { path: { id: "report-1" } },
          body: expect.objectContaining({
            title: "Smoke test report",
            type: "DAILY",
            problemsEncountered: "Generator failed at noon.",
            nextDayPlan: "Swap the generator.",
          }),
        }),
      ),
    );
    expect(post).not.toHaveBeenCalled();
    expect(await screen.findByText("Report draft saved.")).toHaveAttribute(
      "role",
      "status",
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByText("Generator failed at noon."),
    ).toBeInTheDocument();
    expect(screen.getByText("Swap the generator.")).toBeInTheDocument();
    expect(screen.getAllByText("Provided")).toHaveLength(2);
    expect(screen.getByText("2 of 2 filled")).toBeInTheDocument();
    // Still a draft: saving never submits.
    expect(screen.getByText("Daily report").previousSibling).toHaveTextContent(
      "Draft",
    );
  });

  it("submits a complete draft to the chosen recipient, then opens it on Reports", async () => {
    const user = userEvent.setup();
    current = draftOf({
      problemsEncountered: "Rain delay",
      nextDayPlan: "Reshoot",
    });
    setup();
    expect(
      await screen.findByText("Choose who receives this report"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Submit to"), "manager-1");
    expect(await screen.findByText("Ready to submit")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Submit for review" }));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/v1/reports/{id}/submit",
        expect.objectContaining({
          params: { path: { id: "report-1" } },
          body: { reportToId: "manager-1" },
        }),
      ),
    );
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/reports?report=report-1"),
    );
    expect(replace).toHaveBeenCalledOnce();
  });

  it("shows a submit failure and keeps the draft open", async () => {
    const user = userEvent.setup();
    current = draftOf({ problemsEncountered: "Rain", nextDayPlan: "Reshoot" });
    post.mockResolvedValue({
      error: { detail: "The recipient is no longer active." },
      response: { status: 422 },
    });
    setup();
    await user.selectOptions(
      await screen.findByLabelText("Submit to"),
      "manager-1",
    );
    await user.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("blocks a draft the caller may not read", async () => {
    get.mockImplementation(async (path: string) =>
      path === "/api/v1/reports/{id}"
        ? fail("forbidden", 403)
        : ok({ items: [] }),
    );
    setup();
    expect(
      await screen.findByRole("heading", {
        name: "This report isn't available",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to reports" }),
    ).toHaveAttribute("href", "/reports");
    expect(
      screen.queryByRole("button", { name: "Continue editing" }),
    ).toBeNull();
    expect(get).not.toHaveBeenCalledWith(
      "/api/v1/reports/eligible-recipients",
      expect.anything(),
    );
  });

  it("sends a report that is no longer a draft to the Reports page", async () => {
    current = draftOf({ status: "SUBMITTED" });
    setup();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/reports?report=report-1"),
    );
    expect(
      screen.queryByRole("button", { name: "Continue editing" }),
    ).toBeNull();
  });

  it("sends someone else's report to the Reports page", async () => {
    current = draftOf({ authorId: "someone-else", status: "SUBMITTED" });
    setup();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/reports?report=report-1"),
    );
  });

  it("shows the export JSON from the API in place", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(
      await screen.findByRole("button", { name: "Export JSON" }),
    );
    const panel = await screen.findByRole("region", { name: "JSON export" });
    expect(within(panel).getByText("report-report-1.json")).toBeInTheDocument();
    await waitFor(() =>
      expect(panel.querySelector("pre")).toHaveTextContent(
        '"title": "Smoke test report"',
      ),
    );
    expect(get).toHaveBeenCalledWith(
      "/api/v1/reports/{id}/export",
      expect.anything(),
    );
    expect(
      screen.getByRole("button", { name: "Hide JSON", expanded: true }),
    ).toBeInTheDocument();
  });

  it("keeps an old Super Admin draft read-only", async () => {
    setup({
      ...access("report.create", "report.submit"),
      role: "SUPER_ADMIN",
    } as CurrentAccess);
    await screen.findByRole("heading", { level: 1 });
    expect(
      screen.queryByRole("button", { name: "Continue editing" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Add problems" })).toBeNull();
  });
});
