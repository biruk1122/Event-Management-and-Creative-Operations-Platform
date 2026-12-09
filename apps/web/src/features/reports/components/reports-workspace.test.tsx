import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Report, ReportDetail } from "../lib/report-presentation";
import type { ReportsSummary } from "../lib/reports-dashboard";
import {
  ReportsWorkspace,
  type ReportsWorkspaceProps,
} from "./reports-workspace";

const report: Report = {
  id: "report-1",
  title: "Week of February 26",
  type: "WEEKLY",
  status: "SUBMITTED",
  periodStart: "2024-02-26",
  periodEnd: "2024-03-03",
  authorId: "author-1",
  departmentId: "department-1",
  description: "A quick weekly summary.",
  workspaceIds: ["workspace-1"],
  departmentActivities: "Rehearsals",
  majorAchievements: "Opening night",
  challenges: "Rain",
  nextWeekPlan: "Tour",
  problemsEncountered: null,
  nextDayPlan: null,
  departmentPerformance: null,
  employeePerformance: null,
  lessonsLearned: null,
  recommendations: null,
  createdAt: "2024-03-03T12:00:00.000Z",
  updatedAt: "2024-03-03T12:00:00.000Z",
  submittedAt: "2024-03-03T12:00:00.000Z",
  reviewedAt: null,
  reviewerId: null,
  reportToId: null,
  reportTo: null,
  author: null,
  sources: [],
  reviews: [],
};

const detail: ReportDetail = {
  ...report,
  facts: {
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
    asOf: "2024-03-04T10:00:00.000Z",
  },
  reviews: [
    {
      id: "review-1",
      outcome: "CHANGES_REQUESTED",
      note: "Clarify weather",
      reviewerId: "reviewer-1",
      reviewedAt: "2024-03-04T09:00:00.000Z",
    },
  ],
};

const summary: ReportsSummary = {
  from: "2024-02-04",
  to: "2024-03-04",
  previousFrom: "2024-01-05",
  previousTo: "2024-02-03",
  unit: "WEEK",
  buckets: [
    {
      start: "2024-02-03T21:00:00.000Z",
      end: "2024-02-10T21:00:00.000Z",
      submitted: 4,
      onTime: 3,
      avgReviewHours: 5,
      awaitingReview: 1,
    },
  ],
  submitted: { current: 4, previous: 2 },
  onTimeRate: { current: 75, previous: 50 },
  avgReviewHours: { current: 5, previous: null },
  awaitingReview: { current: 1, previous: 0 },
  byType: [
    { type: "WEEKLY", count: 2 },
    { type: "MONTHLY", count: 2 },
  ],
  byDepartment: [
    {
      departmentId: "department-1",
      name: "Production",
      submitted: 4,
      onTime: 3,
      onTimeRate: 75,
    },
  ],
  pipeline: { draft: 1, awaitingReview: 1, approved: 2, returned: 1 },
  avgApprovalHours: 5,
  departments: [{ id: "department-1", name: "Production" }],
  asOf: "2024-03-04T10:00:00.000Z",
};

const base: ReportsWorkspaceProps = {
  state: "ready",
  audience: "employee",
  currentUserId: "author-1",
  list: { items: [report], page: 1, pageSize: 10, total: 1 },
};

describe("ReportsWorkspace", () => {
  it("returns focus on draft cancellation and preserves values after a failed save", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(false);
    render(<ReportsWorkspace {...base} canCreate onSaveDraft={save} />);
    await user.click(screen.getByRole("button", { name: "New report" }));
    const dialog = screen.getByRole("dialog", { name: "New report draft" });
    await user.type(within(dialog).getByLabelText("Title"), "Keep my draft");
    await user.type(within(dialog).getByLabelText("Description"), "Summary");
    await user.type(
      within(dialog).getByLabelText("Problems encountered"),
      "Unsaved narrative",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Save draft" }),
    );
    expect(save).toHaveBeenCalled();
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Keep my draft");
    expect(within(dialog).getByLabelText("Problems encountered")).toHaveValue(
      "Unsaved narrative",
    );
    // Escape and a click outside never throw unsaved work away: the modal
    // stays open, shakes and says why.
    await user.keyboard("{Escape}");
    expect(dialog).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "You have unsaved changes. Save the draft, or cancel to discard them.",
      ),
    ).toHaveAttribute("role", "status");
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="dialog-overlay"]',
    );
    expect(overlay).not.toBeNull();
    await userEvent.setup({ pointerEventsCheck: 0 }).click(overlay!);
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Keep my draft");
    // Cancel is the explicit discard.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New report" })).toHaveFocus();
  });
  it("does not offer consolidation when creating a report", async () => {
    const user = userEvent.setup();
    render(
      <ReportsWorkspace
        {...base}
        canCreate
        canConsolidate
        consolidatable={[
          { id: "r-1", title: "Production weekly", authorName: "Maya Chen" },
        ]}
        onSaveDraft={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "New report" }));
    const dialog = screen.getByRole("dialog", { name: "New report draft" });
    expect(within(dialog).getByText("Your work narrative")).toBeVisible();
    expect(
      within(dialog).queryByText("Consolidate department reports"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("checkbox", { name: /Production weekly/ }),
    ).not.toBeInTheDocument();
  });

  it("closes the untouched New report modal on a click outside", async () => {
    const user = userEvent.setup();
    render(<ReportsWorkspace {...base} canCreate onSaveDraft={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "New report" }));
    expect(
      screen.getByRole("dialog", { name: "New report draft" }),
    ).toBeInTheDocument();
    const overlay = document.querySelector<HTMLElement>(
      '[data-slot="dialog-overlay"]',
    );
    await userEvent.setup({ pointerEventsCheck: 0 }).click(overlay!);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("shows honest loading, denied, unavailable, and retry states", async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ReportsWorkspace {...base} state="loading" />);
    expect(screen.getByText("Loading reports…")).toHaveAttribute(
      "role",
      "status",
    );
    rerender(<ReportsWorkspace {...base} state="denied" />);
    expect(screen.getByRole("alert")).toHaveTextContent("do not have access");
    rerender(<ReportsWorkspace {...base} state="unavailable" />);
    expect(screen.getByRole("status")).toHaveTextContent("not connected yet");
    expect(
      screen.queryByRole("button", { name: "New report" }),
    ).not.toBeInTheDocument();
    rerender(<ReportsWorkspace {...base} state="error" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("titles the page Reports and lists every report with owner, period, and submission", () => {
    const { rerender } = render(<ReportsWorkspace {...base} />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Reports" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "How reporting is moving across teams: volume, timeliness and review progress.",
      ),
    ).toBeVisible();
    const table = screen.getByRole("table");
    for (const name of [
      "Report",
      "Owner",
      "Period (EAT)",
      "Submitted",
      "Status",
      "Actions",
    ])
      expect(within(table).getByRole("columnheader", { name })).toBeVisible();
    // On the Reports page a row opens the report full-page at its address.
    expect(
      within(table).getByRole("link", { name: "Week of February 26" }),
    ).toHaveAttribute("href", "/reports?report=report-1");
    expect(within(table).getByText("You")).toBeVisible();
    expect(within(table).getByText("Feb 26 – Mar 3, 2024")).toBeVisible();
    // 12:00 UTC is 3:00 PM in EAT.
    expect(within(table).getByText("Mar 3, 2024 · 3:00 PM")).toBeVisible();
    expect(screen.getByText("1 report")).toBeVisible();

    rerender(
      <ReportsWorkspace
        {...base}
        audience="management"
        currentUserId="reviewer-1"
        authorNames={{ "author-1": "Ada Lovelace" }}
        departmentNames={{ "department-1": "Production" }}
        list={{
          items: [
            report,
            { ...report, id: "draft-1", status: "DRAFT", submittedAt: null },
          ],
          page: 1,
          pageSize: 10,
          total: 2,
        }}
      />,
    );
    expect(screen.getByRole("heading", { name: "All reports" })).toBeVisible();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(within(rows[1]!).getByText("Ada Lovelace")).toBeVisible();
    expect(within(rows[1]!).getByText("Production")).toBeVisible();
    expect(within(rows[2]!).getByText("Not submitted")).toBeVisible();
    expect(within(rows[2]!).getByText("Draft")).toBeVisible();
  });

  it("drives the whole page from the date range and validates a custom range", async () => {
    const user = userEvent.setup();
    const onRangeChange = vi.fn();
    render(
      <ReportsWorkspace
        {...base}
        range={{ preset: "30d", from: "2024-02-04", to: "2024-03-04" }}
        onRangeChange={onRangeChange}
      />,
    );
    const presets = screen.getByRole("group", { name: "Date range" });
    expect(
      within(presets).getByRole("button", { name: "30D" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(within(presets).getByRole("button", { name: "7D" }));
    expect(onRangeChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ preset: "7d" }),
    );
    await user.click(within(presets).getByRole("button", { name: "1D" }));
    const oneDay = onRangeChange.mock.lastCall![0];
    expect(oneDay).toMatchObject({ preset: "1d" });
    expect(oneDay.from).toBe(oneDay.to);

    await user.click(screen.getByRole("button", { name: /Choose dates/ }));
    const from = screen.getByLabelText("From (EAT)");
    await user.clear(from);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a start and an end date.",
    );
    await user.type(from, "2024-01-01");
    const to = screen.getByLabelText("To (EAT)");
    await user.clear(to);
    await user.type(to, "2025-02-01");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByRole("alert")).toHaveTextContent("at most 366 days");
    await user.clear(to);
    await user.type(to, "2024-03-01");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onRangeChange).toHaveBeenLastCalledWith({
      preset: null,
      from: "2024-01-01",
      to: "2024-03-01",
    });
  });

  it("offers labelled filters, searches titles, and delegates pagination", async () => {
    const user = userEvent.setup();
    const onFiltersChange = vi.fn();
    const onPageChange = vi.fn();
    const onClearFilters = vi.fn();
    render(
      <ReportsWorkspace
        {...base}
        filters={{ type: null, status: null, periodFrom: "", periodTo: "" }}
        list={{ items: [report], page: 1, pageSize: 1, total: 2 }}
        onFiltersChange={onFiltersChange}
        onPageChange={onPageChange}
        range={{ preset: "30d", from: "2024-02-04", to: "2024-03-04" }}
        onClearFilters={onClearFilters}
      />,
    );
    const filters = screen.getByRole("region", { name: "Report filters" });
    await user.selectOptions(within(filters).getByLabelText("Type"), "WEEKLY");
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "WEEKLY" }),
    );
    await user.selectOptions(
      within(filters).getByLabelText("Status"),
      "RETURNED",
    );
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        statuses: ["CHANGES_REQUESTED"],
        status: null,
      }),
    );
    await user.type(
      within(filters).getByLabelText("Search titles"),
      "  February  ",
    );
    await user.click(within(filters).getByRole("button", { name: "Search" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "February" }),
    );
    await user.click(
      within(filters).getByRole("button", { name: "Clear filters" }),
    );
    expect(onClearFilters).toHaveBeenCalledOnce();

    const rangeToggle = within(filters).getByRole("button", {
      name: "Only this date range",
    });
    expect(rangeToggle).toHaveAttribute("aria-pressed", "false");
    await user.click(rangeToggle);
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: "2024-02-04", to: "2024-03-04" }),
    );

    const pager = screen.getByRole("navigation", {
      name: "Reports pagination",
    });
    expect(pager).toHaveTextContent("Showing 1–1 of 2 reports");
    expect(
      within(pager).getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    await user.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(onPageChange).toHaveBeenCalledWith(2);
    await user.click(within(pager).getByRole("button", { name: "Page 2" }));
    expect(onPageChange).toHaveBeenLastCalledWith(2);
  });

  it("delegates owner, department, and workspace filters to the server query", async () => {
    const user = userEvent.setup();
    const onFiltersChange = vi.fn();
    const { rerender } = render(
      <ReportsWorkspace
        {...base}
        audience="management"
        authorNames={{ "author-1": "Ada Lovelace" }}
        departmentNames={{ "department-1": "Production" }}
        departmentOptions={[{ id: "department-1", name: "Production" }]}
        workspaces={[{ id: "workspace-1", name: "Production workspace" }]}
        onFiltersChange={onFiltersChange}
      />,
    );
    // Each control's accessible name is its label alone, not label + value.
    for (const name of ["Department", "Type", "Status", "Author", "Workspace"])
      expect(screen.getByRole("combobox", { name })).toBeVisible();
    expect(
      screen.getByRole("searchbox", { name: "Search titles" }),
    ).toBeVisible();
    await user.selectOptions(screen.getByLabelText("Author"), "author-1");
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ authorId: "author-1" }),
    );
    await user.selectOptions(
      screen.getByLabelText("Department"),
      "department-1",
    );
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ departmentId: "department-1" }),
    );
    await user.selectOptions(screen.getByLabelText("Workspace"), "workspace-1");
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceId: "workspace-1" }),
    );

    // Filters combine: a new choice keeps the ones already applied.
    rerender(
      <ReportsWorkspace
        {...base}
        audience="management"
        filters={{
          type: "WEEKLY",
          status: null,
          periodFrom: "",
          periodTo: "",
          departmentId: "department-1",
        }}
        departmentOptions={[{ id: "department-1", name: "Production" }]}
        onFiltersChange={onFiltersChange}
      />,
    );
    await user.selectOptions(screen.getByLabelText("Status"), "DRAFT");
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "WEEKLY",
        departmentId: "department-1",
        statuses: ["DRAFT"],
      }),
    );
  });

  it("offers only the departments the caller may read", () => {
    const { rerender } = render(
      <ReportsWorkspace
        {...base}
        allDepartmentsLabel="Production"
        departmentOptions={[]}
      />,
    );
    const select = screen.getByLabelText("Department");
    expect(select).toBeDisabled();
    expect(within(select).getAllByRole("option")).toHaveLength(1);
    rerender(
      <ReportsWorkspace
        {...base}
        departmentOptions={[
          { id: "department-1", name: "Production" },
          { id: "department-2", name: "Marketing" },
        ]}
      />,
    );
    expect(
      within(screen.getByLabelText("Department"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["All departments", "Production", "Marketing"]);
  });

  it("shows authoritative facts, narrative, and review history with scoped actions", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onReview = vi.fn();
    const onExport = vi.fn();
    const { rerender } = render(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={detail}
        onSubmit={onSubmit}
        onReview={onReview}
        onExport={onExport}
      />,
    );
    expect(screen.getByText("A quick weekly summary.")).toBeVisible();
    const facts = screen.getByRole("heading", {
      name: "Work facts",
    }).parentElement!;
    expect(within(facts).getByText("Tasks completed in period")).toBeVisible();
    expect(within(facts).getByText("4")).toBeVisible();
    expect(screen.getByText("Rehearsals")).toBeVisible();
    expect(screen.getByText("Clarify weather")).toBeVisible();
    // Linked workspaces are no longer shown on a report.
    expect(
      screen.queryByRole("heading", { name: "Related workspaces" }),
    ).toBeNull();
    expect(screen.queryByText("workspace-1")).toBeNull();
    expect(screen.queryByText("Projects total now")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Export JSON" }));
    expect(onExport).toHaveBeenCalledWith("report-1");
    expect(
      screen.queryByRole("button", { name: "Mark reviewed" }),
    ).not.toBeInTheDocument();

    rerender(
      <ReportsWorkspace
        {...base}
        currentUserId="reviewer-1"
        audience="management"
        selectedId="report-1"
        detail={detail}
        canReview
        isSuperAdmin
        onReview={onReview}
      />,
    );
    await user.type(
      screen.getByLabelText("Review note (optional)"),
      "Looks good",
    );
    await user.click(screen.getByRole("button", { name: "Mark reviewed" }));
    expect(onReview).toHaveBeenCalledWith("report-1", "REVIEWED", "Looks good");
    expect(
      screen.queryByRole("button", { name: "Submit for review" }),
    ).not.toBeInTheDocument();
  });

  it("presents all SRS sections and saves a draft without workspace links", async () => {
    const user = userEvent.setup();
    const onSaveDraft = vi.fn();
    render(
      <ReportsWorkspace
        {...base}
        canCreate
        onSaveDraft={onSaveDraft}
        workspaces={[{ id: "workspace-1", name: "Production workspace" }]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "New report" }));
    expect(screen.getByLabelText("Title")).toHaveFocus();
    await user.type(screen.getByLabelText("Title"), "February report");
    await user.type(screen.getByLabelText("Description"), "February summary");
    expect(
      screen.getByRole("dialog", { name: "New report draft" }),
    ).toBeVisible();
    await user.click(screen.getByRole("radio", { name: /^Monthly/ }));
    expect(screen.getByLabelText("Department performance")).toBeVisible();
    expect(screen.getByLabelText("Employee performance")).toBeVisible();
    expect(screen.getByLabelText("Major achievements")).toBeVisible();
    expect(screen.getByLabelText("Challenges")).toBeVisible();
    expect(screen.queryByLabelText("Next day's plan")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Month (EAT)"), {
      target: { value: "2024-02" },
    });
    // The table can still filter by workspace; the form links none.
    expect(
      screen.queryByLabelText("Production workspace"),
    ).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Major achievements"), "Launch");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(onSaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "MONTHLY",
        periodStart: "2024-02-01",
        periodEnd: "2024-02-29",
        description: "February summary",
        majorAchievements: "Launch",
        workspaceIds: [],
      }),
      undefined,
      [],
    );
  });

  it("keeps submission disabled until the type-specific sections are complete", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const draft = { ...detail, status: "DRAFT" as const, nextWeekPlan: null };
    const { rerender } = render(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={draft}
        onSubmit={onSubmit}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Week of February 26" }),
    ).toHaveFocus();
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
    expect(screen.getByText(/Complete every report section/)).toBeVisible();
    rerender(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={{ ...draft, nextWeekPlan: "Tour" }}
        recipients={[
          {
            id: "manager-1",
            name: "Morgan Manager",
            role: "DEPARTMENT_MANAGER",
          },
          { id: "admin-1", name: "Ada Admin", role: "ADMIN" },
          { id: "admin-2", name: "Abel Admin", role: "ADMIN" },
        ]}
        onSubmit={onSubmit}
      />,
    );
    // Nothing is chosen for the author, even though one is a manager.
    const submit = screen.getByRole("button", { name: "Submit for review" });
    expect(submit).toBeDisabled();
    const picker = screen.getByLabelText("Submit to");
    expect(picker).toHaveValue("");
    // Names and roles are shown, grouped by role.
    expect(
      screen.getByRole("option", {
        name: "Morgan Manager (Department Manager)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Abel Admin (Admin)" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Admin" })).toBeInTheDocument();
    await user.selectOptions(picker, "admin-2");
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(onSubmit).toHaveBeenCalledWith("report-1", "admin-2");
  });

  it("filters to reports waiting for the signed-in reviewer with one click", async () => {
    const user = userEvent.setup();
    const onFiltersChange = vi.fn();
    render(<ReportsWorkspace {...base} onFiltersChange={onFiltersChange} />);
    await user.click(
      screen.getByRole("button", { name: "Awaiting my review" }),
    );
    expect(onFiltersChange).toHaveBeenCalledWith(
      expect.objectContaining({
        statuses: ["SUBMITTED", "UNDER_REVIEW"],
        toMe: true,
      }),
    );
  });

  it("filters the table from the category donut and the review pipeline", async () => {
    const user = userEvent.setup();
    const onFiltersChange = vi.fn();
    const props = {
      ...base,
      summary,
      onFiltersChange,
    } satisfies ReportsWorkspaceProps;
    const { rerender } = render(<ReportsWorkspace {...props} />);
    await user.click(screen.getByRole("button", { name: /^Monthly/ }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "MONTHLY" }),
    );
    await user.click(screen.getByRole("button", { name: /^Returned/ }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ statuses: ["CHANGES_REQUESTED"] }),
    );
    // Without a review grant there is no review shortcut.
    expect(
      screen.queryByRole("button", { name: /Review \d+ now/ }),
    ).not.toBeInTheDocument();

    rerender(
      <ReportsWorkspace
        {...props}
        canReviewAny
        filters={{
          type: "MONTHLY",
          periodFrom: "",
          periodTo: "",
          status: null,
          statuses: ["SUBMITTED", "UNDER_REVIEW"],
        }}
      />,
    );
    // The active selections show, and clicking again clears them.
    const monthly = screen.getByRole("button", { name: /^Monthly/ });
    expect(monthly).toHaveAttribute("aria-pressed", "true");
    const awaiting = screen.getByRole("button", { name: /^Awaiting review/ });
    expect(awaiting).toHaveAttribute("aria-pressed", "true");
    await user.click(monthly);
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: null }),
    );
    await user.click(awaiting);
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ statuses: null }),
    );
    await user.click(screen.getByRole("button", { name: "Review 1 now" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ statuses: ["SUBMITTED", "UNDER_REVIEW"] }),
    );
  });

  it("narrows the Awaiting stage to reports sent to a reviewer, and clears it again", async () => {
    const user = userEvent.setup();
    const onFiltersChange = vi.fn();
    const props = {
      ...base,
      summary,
      canReviewAny: true,
      awaitingIsMine: true,
      onFiltersChange,
    } satisfies ReportsWorkspaceProps;
    const { rerender } = render(<ReportsWorkspace {...props} />);
    await user.click(screen.getByRole("button", { name: "Review 1 now" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        statuses: ["SUBMITTED", "UNDER_REVIEW"],
        toMe: true,
      }),
    );

    rerender(
      <ReportsWorkspace
        {...props}
        filters={{
          type: null,
          periodFrom: "",
          periodTo: "",
          status: null,
          statuses: ["SUBMITTED", "UNDER_REVIEW"],
          toMe: true,
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: /^Awaiting review/ }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ statuses: null, toMe: false }),
    );
  });

  it("hides the department panel from Super Admin", () => {
    render(<ReportsWorkspace {...base} summary={summary} isSuperAdmin />);
    expect(
      screen.queryByRole("region", {
        name: "On-time submission by department",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Awaiting review/ }),
    ).toBeVisible();
  });

  it("shows the KPIs and department rates without inventing targets", () => {
    render(<ReportsWorkspace {...base} summary={summary} />);
    const departments = screen.getByRole("region", {
      name: "On-time submission by department",
    });
    expect(within(departments).getByText("Production")).toBeVisible();
    expect(within(departments).getByText("75%")).toBeVisible();
    expect(within(departments).queryByText(/target/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Reports submitted" }),
    ).toBeVisible();
  });

  it("reports a summary failure without hiding the list, and retries it", async () => {
    const onRetrySummary = vi.fn();
    render(
      <ReportsWorkspace
        {...base}
        summaryState="error"
        summaryError="Summary unavailable."
        onRetrySummary={onRetrySummary}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Summary unavailable.");
    expect(
      screen.getByRole("link", { name: "Week of February 26" }),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Retry summary" }),
    );
    expect(onRetrySummary).toHaveBeenCalledOnce();
  });

  it("uses a section heading when embedded in a workspace tab", () => {
    render(<ReportsWorkspace {...base} embedded />);
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Reports" }),
    ).toBeVisible();
  });

  it("offers a revised report back to the reviewer who returned it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const revised = {
      ...detail,
      status: "DRAFT" as const,
      nextWeekPlan: "Tour",
      reviews: [
        {
          id: "review-1",
          outcome: "CHANGES_REQUESTED" as const,
          note: "Clarify weather",
          reviewerId: "admin-2",
          reviewedAt: "2024-03-04T09:00:00.000Z",
        },
      ],
    };
    const recipients = [
      { id: "manager-1", name: "Morgan Manager", role: "DEPARTMENT_MANAGER" },
      { id: "admin-2", name: "Abel Admin", role: "ADMIN" },
    ] as const;
    const { rerender } = render(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={revised}
        recipients={recipients}
        onSubmit={onSubmit}
      />,
    );
    const picker = screen.getByLabelText("Submit to");
    expect(picker).toHaveValue("admin-2");
    // The author can still send it to someone else.
    await user.selectOptions(picker, "manager-1");
    await user.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(onSubmit).toHaveBeenLastCalledWith("report-1", "manager-1");

    // A reviewer who can no longer receive it is not pre-selected.
    rerender(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={{ ...revised, id: "report-2" }}
        recipients={[recipients[0]]}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByLabelText("Submit to")).toHaveValue("");
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
  });

  it("selects a lone Super Admin for an Admin's report, and a lone manager is still a choice", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const complete = {
      ...detail,
      status: "DRAFT" as const,
      nextWeekPlan: "Tour",
    };
    const { rerender } = render(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={complete}
        recipients={[{ id: "sa-1", name: "Sam Super", role: "SUPER_ADMIN" }]}
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByText(/Will be submitted to Sam Super/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(onSubmit).toHaveBeenCalledWith("report-1", "sa-1");

    rerender(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detail={complete}
        recipients={[
          {
            id: "manager-1",
            name: "Morgan Manager",
            role: "DEPARTMENT_MANAGER",
          },
        ]}
        onSubmit={onSubmit}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Submit to")).toHaveValue("");
  });

  it("distinguishes list and detail failures, empty results, and success notices", () => {
    const { rerender } = render(
      <ReportsWorkspace {...base} list={undefined} onRetry={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("list is unavailable");
    rerender(
      <ReportsWorkspace
        {...base}
        list={{ items: [], page: 1, pageSize: 10, total: 0 }}
      />,
    );
    expect(screen.getByText("No reports to show")).toBeVisible();
    rerender(
      <ReportsWorkspace
        {...base}
        selectedId="report-1"
        detailState="error"
        notice={{ kind: "success", message: "Draft saved." }}
      />,
    );
    expect(screen.getByText("Draft saved.")).toHaveAttribute("role", "status");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "detail is unavailable",
    );
  });
});
