import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Overview } from "../lib/analytics-presentation";
import { AnalyticsPage, type AnalyticsPageProps } from "./analytics-page";

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  query: "",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));
const gateway = vi.hoisted(() => ({
  fetchOverview: vi.fn(),
  fetchDelivery: vi.fn(),
  fetchDepartmentNames: vi.fn(),
  fetchPeopleNames: vi.fn(),
}));
vi.mock("../api/analytics-gateway", () => gateway);

const ME = "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e77";
const PROD = "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e01";
const MKT = "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e02";

function overview(partial: Partial<Overview> = {}): Overview {
  return {
    asOf: "2026-12-09T08:05:00.000Z",
    freshness: "live-current-state",
    scope: "organization",
    departmentId: null,
    timeZone: "Africa/Addis_Ababa",
    from: "2026-07-01",
    toExclusive: "2027-01-01",
    counts: {
      total: 270,
      completed: 214,
      pending: 56,
      overdue: 9,
      percent: 79,
    },
    months: [
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ].map((month, index) => ({
      month,
      tasksCreated: [42, 51, 47, 58, 63, 21][index]!,
      tasksCompleted: [35, 44, 49, 50, 57, 14][index]!,
      eventsCreated: 1,
      projectsCreated: 2,
      productionsCreated: 0,
      campaignsCreated: 3,
    })),
    ...partial,
  };
}
const superAdmin: AnalyticsPageProps = {
  abilities: {
    overview: true,
    organization: true,
    departments: true,
    employees: true,
  },
  userId: ME,
  department: null,
  canReadDepartments: true,
  canReadPeople: true,
};

function renderPage(props: AnalyticsPageProps = superAdmin) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AnalyticsPage {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-09T08:00:00Z") });
  nav.replace.mockReset();
  nav.query = "";
  gateway.fetchOverview.mockReset().mockResolvedValue(overview());
  gateway.fetchDelivery.mockReset().mockResolvedValue({
    asOf: "2026-12-09T08:05:00.000Z",
    freshness: "live-current-state",
    total: 2,
    page: 1,
    pageSize: 25,
    counts: { total: 0, completed: 0, pending: 0, overdue: 0, percent: null },
    items: [
      {
        id: PROD,
        total: 68,
        completed: 57,
        pending: 11,
        overdue: 2,
        percent: 84,
      },
      {
        id: MKT,
        total: 0,
        completed: 0,
        pending: 0,
        overdue: 0,
        percent: null,
      },
    ],
  });
  gateway.fetchDepartmentNames.mockReset().mockResolvedValue(
    new Map([
      [PROD, "Production"],
      [MKT, "Marketing"],
    ]),
  );
  gateway.fetchPeopleNames.mockReset().mockResolvedValue(new Map());
});

describe("Analytics page", () => {
  it("renders authoritative KPIs, the completion hero and monthly values", async () => {
    renderPage();
    expect(
      screen.getByRole("heading", { level: 1, name: "Management analytics" }),
    ).toBeVisible();
    const rate = await screen.findByRole("img", {
      name: "Completion rate 79.3 percent",
    });
    expect(rate).toBeInTheDocument();
    expect(
      screen.getByText("214 of 270 eligible tasks delivered this period"),
    ).toBeVisible();
    const kpis = screen.getByRole("region", { name: "Task completion rate" });
    for (const [label, value] of [
      ["Eligible tasks", "270"],
      ["Completed", "214"],
      ["Pending", "56"],
      ["Overdue", "9"],
    ] as const)
      expect(
        within(kpis)
          .getByText(label, { selector: "dt" })
          .closest("div")!
          .querySelector("dd"),
      ).toHaveTextContent(value);
    expect(
      screen.getByRole("listitem", {
        name: "Dec 2026 (in progress): 21 created, 14 completed",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Organization-wide: every department's work.", {
        exact: false,
      }),
    ).toBeVisible();
    expect(gateway.fetchOverview).toHaveBeenCalledWith(
      { from: "2026-07", to: "2026-12" },
      "",
      expect.anything(),
    );
  });

  it("lists authorized departments with names, rates and chips", async () => {
    renderPage();
    const table = await screen.findByRole("table", {
      name: "Delivery by department",
    });
    const rows = within(table).getAllByRole("row");
    await waitFor(() =>
      expect(
        within(rows[1]!).getByText("Production · Department"),
      ).toBeVisible(),
    );
    expect(within(rows[1]!).getByText("57 of 68 tasks")).toBeVisible();
    expect(within(rows[1]!).getByText("84%")).toBeVisible();
    expect(within(rows[2]!).getByText("No eligible work")).toBeVisible();
    expect(within(rows[2]!).getByText("—")).toBeVisible();
    expect(
      screen.getByText(
        "Page 1 of 1 · 2 authorized subjects · server ID order, no ranking",
      ),
    ).toBeVisible();
    expect(gateway.fetchDelivery).toHaveBeenCalledWith(
      {
        view: "departments",
        range: { from: "2026-07", to: "2026-12" },
        subjectId: "",
        page: 1,
        pageSize: 25,
      },
      expect.anything(),
    );
  });

  it("drives the URL from the period, department and table filters", async () => {
    const user = userEvent.setup({ advanceTimers: () => undefined });
    renderPage();
    await user.click(screen.getByRole("button", { name: "12M" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/analytics?period=12M", {
      scroll: false,
    });
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Department" }),
      MKT,
    );
    expect(nav.replace).toHaveBeenLastCalledWith(
      `/analytics?department=${MKT}`,
      { scroll: false },
    );
    await user.click(screen.getByRole("button", { name: "Employees" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/analytics?view=employees", {
      scroll: false,
    });
    const id = screen.getByRole("textbox", { name: /Department ID/ });
    await user.type(id, "not-an-id{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("complete ID");
    await user.clear(id);
    await user.type(id, `${PROD}{Enter}`);
    expect(nav.replace).toHaveBeenLastCalledWith(`/analytics?subject=${PROD}`, {
      scroll: false,
    });
  });

  it("reads a chosen department and custom months from the URL", async () => {
    nav.query = `from=2026-02&to=2026-04&department=${MKT}`;
    renderPage();
    await screen.findByRole("img", { name: /Completion rate/ });
    expect(gateway.fetchOverview).toHaveBeenCalledWith(
      { from: "2026-02", to: "2026-04" },
      MKT,
      expect.anything(),
    );
    // The department table follows the header's department filter.
    expect(gateway.fetchDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: MKT }),
      expect.anything(),
    );
    expect(
      screen.getByRole("button", {
        name: /Date range: Feb 1, 2026 → May 1, 2026/,
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a manager only their department, without organization controls", async () => {
    gateway.fetchOverview.mockResolvedValue(
      overview({
        scope: "department",
        departmentId: PROD,
        months: overview().months.map((month) => ({
          ...month,
          projectsCreated: null,
        })),
      }),
    );
    renderPage({
      ...superAdmin,
      abilities: {
        overview: true,
        organization: false,
        departments: true,
        employees: false,
      },
      department: { id: PROD, name: "Production" },
      canReadPeople: false,
    });
    expect(
      await screen.findByText(/One department only: Production/),
    ).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Department" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Employees" })).toBeNull();
    expect(screen.queryByText("Projects created")).toBeNull();
    expect(screen.getByText("Events created")).toBeVisible();
    expect(gateway.fetchPeopleNames).not.toHaveBeenCalled();
  });

  it("ignores a department in the URL without organization scope", async () => {
    nav.query = `department=${MKT}`;
    renderPage({
      ...superAdmin,
      abilities: {
        overview: true,
        organization: false,
        departments: true,
        employees: false,
      },
    });
    await screen.findByRole("img", { name: /Completion rate/ });
    expect(gateway.fetchOverview).toHaveBeenCalledWith(
      { from: "2026-07", to: "2026-12" },
      "",
      expect.anything(),
    );
    expect(gateway.fetchDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: "" }),
      expect.anything(),
    );
  });

  it("gives a member their own row from the overview, with no table reads", async () => {
    gateway.fetchOverview.mockResolvedValue(
      overview({
        scope: "self",
        counts: { total: 4, completed: 3, pending: 1, overdue: 1, percent: 75 },
        months: overview().months.map((month) => ({
          ...month,
          eventsCreated: null,
          projectsCreated: null,
          productionsCreated: null,
          campaignsCreated: null,
        })),
      }),
    );
    renderPage({
      abilities: {
        overview: true,
        organization: false,
        departments: false,
        employees: false,
      },
      userId: ME,
      department: null,
      canReadDepartments: false,
      canReadPeople: false,
    });
    const table = await screen.findByRole("table", {
      name: "Delivery by employee",
    });
    expect(within(table).getByText("You · Employee")).toBeVisible();
    expect(within(table).getByText("3 of 4 tasks")).toBeVisible();
    expect(screen.getByText(/Your own assigned tasks only/)).toBeVisible();
    expect(screen.queryByText("Events created")).toBeNull();
    expect(screen.queryByRole("search")).toBeNull();
    expect(gateway.fetchDelivery).not.toHaveBeenCalled();
    expect(gateway.fetchDepartmentNames).not.toHaveBeenCalled();
  });

  it("shows an empty state instead of zero-height bars", async () => {
    gateway.fetchOverview.mockResolvedValue(
      overview({
        counts: {
          total: 0,
          completed: 0,
          pending: 0,
          overdue: 0,
          percent: null,
        },
        months: overview().months.map((month) => ({
          ...month,
          tasksCreated: 0,
          tasksCompleted: 0,
          eventsCreated: 0,
          projectsCreated: 0,
          productionsCreated: 0,
          campaignsCreated: 0,
        })),
      }),
    );
    renderPage();
    expect(await screen.findByText("No activity in this period")).toBeVisible();
    expect(
      screen.getByText("No eligible tasks in this period yet"),
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Completion rate not available" }),
    ).toBeInTheDocument();
  });

  it("reports a failed overview and retries on request", async () => {
    gateway.fetchOverview.mockRejectedValueOnce(
      new Error("Analytics are temporarily unavailable. Try again."),
    );
    const user = userEvent.setup({ advanceTimers: () => undefined });
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("temporarily unavailable");
    expect(screen.queryByText("Eligible tasks")).toBeNull();
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("img", { name: "Completion rate 79.3 percent" }),
    ).toBeInTheDocument();
  });

  it("keeps Export disabled with its explanation", async () => {
    renderPage();
    const exportButton = screen.getByRole("button", { name: "Export" });
    expect(exportButton).toBeDisabled();
    expect(exportButton).toHaveAccessibleDescription(
      /export coming in a later release/,
    );
    expect(await screen.findByText(/Refreshed 11:05 EAT/)).toBeVisible();
  });
});
