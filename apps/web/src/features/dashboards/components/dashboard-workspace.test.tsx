import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DashboardWorkspace } from "./dashboard-workspace";
import { DashboardHeader, DashboardIntro } from "./dashboard-intro";
import {
  managementCards,
  employeeCards,
  visibleCards,
  type DashboardAccess,
} from "../lib/dashboard-presentation";

vi.mock("@/lib/api/browser", () => ({ browserApi: { GET: vi.fn() } }));

const access = (
  permissions: [string, DashboardAccess["grants"][number]["scope"]][],
): DashboardAccess => ({
  userId: "actor",
  grants: permissions.map(([permissionKey, scope]) => ({
    permissionKey,
    scope,
  })),
});
const employee = access([
  ["dashboard.read", "SELF"],
  ["task.read", "SELF"],
  ["todo.read", "SELF"],
]);
const management = access([
  ["dashboard.management.read", "MANAGEMENT"],
  ["task.read", "ORGANIZATION"],
  ["analytics.management.read", "MANAGEMENT"],
]);
const cardOf = (title: string) =>
  screen
    .getByRole("heading", { name: title })
    .closest('[data-slot="card"]') as HTMLElement;
const openFilters = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /^Filters/ }));

describe("dashboard presentation", () => {
  it("renders the Super Admin header, section tabs and four department workspaces", () => {
    const admin = access([
      ["dashboard.management.read", "ORGANIZATION"],
      ["project.read", "ORGANIZATION"],
      ["campaign.read", "ORGANIZATION"],
      ["event.read", "ORGANIZATION"],
      ["department.read", "ORGANIZATION"],
      ["user.read", "ORGANIZATION"],
      ["report.read", "ORGANIZATION"],
    ]);
    render(
      <DashboardWorkspace
        access={{ ...admin, role: "SUPER_ADMIN", department: null }}
        audience="management"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Super Admin dashboard" }),
    ).toBeVisible();
    expect(screen.getByText("Super Admin · All departments")).toBeVisible();
    const tabs = screen.getByRole("navigation", { name: "Dashboard sections" });
    expect(
      within(tabs)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Overview", "Today", "Departments"]);
    expect(screen.getByRole("link", { name: /^Marketing/ })).toHaveAttribute(
      "href",
      "/campaigns?type=MARKETING",
    );
    expect(screen.getByRole("link", { name: /^Promotion/ })).toHaveAttribute(
      "href",
      "/promotion",
    );
    expect(screen.getByRole("link", { name: /^Production/ })).toHaveAttribute(
      "href",
      "/projects/production",
    );
    expect(
      screen.getByRole("link", { name: /^Manager \/ Event & Office/ }),
    ).toHaveAttribute("href", "/events");
    expect(
      screen.getByRole("link", { name: "Manage departments" }),
    ).toHaveAttribute("href", "/departments");
    expect(screen.getByRole("link", { name: "Users" })).toHaveAttribute(
      "href",
      "/users",
    );
    expect(screen.getByRole("link", { name: "Reports" })).toHaveAttribute(
      "href",
      "/reports",
    );
  });

  it("shows department workspaces only for organization-wide roles", () => {
    render(
      <DashboardWorkspace
        access={{
          ...access([
            ["dashboard.management.read", "DEPARTMENT"],
            ["event.read", "DEPARTMENT"],
          ]),
          role: "DEPARTMENT_MANAGER",
          department: { id: "d", name: "Production", active: true },
        }}
        audience="management"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Production dashboard" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Department workspaces" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Current Production totals from authorized sources"),
    ).toBeVisible();
  });

  it.each(["management", "employee"] as const)(
    "presents the complete %s catalog with real values",
    (audience) => {
      const catalog =
        audience === "management" ? managementCards : employeeCards;
      const all = access([
        ["dashboard.management.read", "MANAGEMENT"],
        ["dashboard.read", "SELF"],
        ...[...managementCards, ...employeeCards].map(
          (card): [string, "ORGANIZATION"] => [card.permission, "ORGANIZATION"],
        ),
      ]);
      const cards = visibleCards(all, audience);
      expect(cards).toHaveLength(catalog.length);
      render(
        <DashboardWorkspace
          access={all}
          audience={audience}
          panels={Object.fromEntries(
            cards.map((card) => [
              card.key,
              {
                state: "ready",
                scope: audience === "management" ? "organization" : "self",
                asOf: "2026-10-07T12:00:00Z",
                data:
                  card.group === "Analytics"
                    ? { items: [], hasMore: false, total: 0 }
                    : { count: 17, items: [], hasMore: false },
              },
            ]),
          )}
        />,
      );
      // The two attention lists share one "Needs attention" panel as tabs.
      const tabbed = ["attentionTasks", "operationalIssues"];
      expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(
        audience === "management" ? catalog.length - 1 : catalog.length,
      );
      for (const card of catalog)
        if (tabbed.includes(card.key))
          expect(screen.getByRole("tab", { name: card.title })).toBeVisible();
        else expect(cardOf(card.title)).toBeVisible();
      // Totals and summary rows show the API's count, never a placeholder.
      expect(
        within(
          cardOf(
            audience === "management" ? "Total events" : "My unread messages",
          ),
        ).getByText("17"),
      ).toBeVisible();
      expect(screen.queryByText(/UTC/)).not.toBeInTheDocument();
    },
  );

  it("offers related workspaces only when permitted and hides unauthorized drill-downs", () => {
    const limited = access([
      ["dashboard.management.read", "MANAGEMENT"],
      ["conversation.read", "SELF"],
      ["report.read", "SELF"],
    ]);
    render(
      <DashboardWorkspace
        access={limited}
        audience="management"
        panels={{
          activeChannels: {
            state: "ready",
            scope: "self",
            data: {
              count: 2,
              items: [{ id: "c1", kind: "CHANNEL", title: "launch" }],
              hasMore: false,
            },
          },
        }}
      />,
    );
    expect(screen.getByRole("link", { name: "Reports" })).toHaveAttribute(
      "href",
      "/reports",
    );
    expect(
      screen.queryByRole("link", { name: "Analytics" }),
    ).not.toBeInTheDocument();
    const channels = cardOf("Active channels");
    expect(within(channels).getByText("2")).toBeVisible();
    expect(within(channels).getByText("# launch")).toBeVisible();
    // No Channels destination is granted, so the row is not a link.
    expect(within(channels).queryByRole("link")).not.toBeInTheDocument();
  });

  it("contains every approved management and employee card", () => {
    expect(managementCards).toHaveLength(21);
    expect(employeeCards).toHaveLength(7);
    expect(
      new Set([...managementCards, ...employeeCards].map((card) => card.key))
        .size,
    ).toBe(28);
  });

  it("requires entry and source scopes, not role names", () => {
    expect(
      visibleCards(access([["task.read", "ORGANIZATION"]]), "management"),
    ).toEqual([]);
    const limited = access([
      ["dashboard.management.read", "MANAGEMENT"],
      ["task.read", "DEPARTMENT"],
    ]);
    expect(visibleCards(limited, "management").map((card) => card.key)).toEqual(
      ["todayDeadlines", "attentionTasks", "operationalIssues"],
    );
  });

  it("shows honest disconnected state, never fixture counts", async () => {
    const user = userEvent.setup();
    render(<DashboardWorkspace access={employee} audience="employee" />);
    expect(screen.getByText(/not connected yet/)).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Export" }),
    ).toHaveAccessibleDescription(/does not provide exports/);
    await openFilters(user);
    expect(
      screen.getByRole("button", { name: "Apply filters" }),
    ).toBeDisabled();
  });

  it("uses campaign permission for overdue campaign activities", () => {
    const campaignAccess = access([
      ["dashboard.management.read", "MANAGEMENT"],
      ["campaign.read", "ORGANIZATION"],
    ]);
    expect(
      visibleCards(campaignAccess, "management").map((card) => card.key),
    ).toContain("overdueActivities");
    expect(
      visibleCards(management, "management").map((card) => card.key),
    ).not.toContain("overdueActivities");
  });

  it("retries partial cards from the actual source-level timeout shape", async () => {
    const retry = vi.fn();
    render(
      <DashboardWorkspace
        access={employee}
        audience="employee"
        onRetry={retry}
        panels={{
          myUpcomingDeadlines: {
            state: "partial",
            sources: {
              tasks: { state: "unavailable", retryable: true },
              todos: { state: "ready" },
            },
            data: { items: [], hasMore: false },
          },
        }}
      />,
    );
    expect(
      within(cardOf("My upcoming deadlines")).getByText(
        "Some sources could not be loaded",
      ),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Retry my upcoming deadlines" }),
    );
    expect(retry).toHaveBeenCalledWith("myUpcomingDeadlines");
  });

  it("distinguishes ready zero from empty lists and failures", () => {
    render(
      <DashboardWorkspace
        access={management}
        audience="management"
        panels={{
          pendingTasks: { state: "ready", data: { count: 0 } },
          completedTasks: { state: "unavailable", retryable: false },
          attentionTasks: {
            state: "empty",
            scope: "organization",
            data: { items: [], hasMore: false },
          },
        }}
      />,
    );
    expect(within(cardOf("Pending tasks")).getByText("0")).toBeVisible();
    const completed = cardOf("Completed tasks");
    expect(within(completed).getByText("—")).toBeVisible();
    expect(within(completed).getByText("Unavailable")).toBeVisible();
    expect(within(completed).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("No matching items.")).toBeVisible();
    expect(screen.getByText("Scope: organization")).toBeVisible();
  });

  it("removes denied cards including stale titles, payloads and links", () => {
    render(
      <DashboardWorkspace
        access={employee}
        audience="employee"
        panels={{ myTasks: { state: "denied", data: { count: 99 } } }}
      />,
    );
    expect(screen.queryByText("My tasks")).not.toBeInTheDocument();
    expect(screen.queryByText("99")).not.toBeInTheDocument();
  });

  it.each(["checking", "error", "signedOut"] as const)(
    "hides protected panels while access is %s",
    (accessStatus) => {
      render(
        <DashboardWorkspace
          access={employee}
          audience="employee"
          accessStatus={accessStatus}
          panels={{ myTasks: { state: "ready", data: { count: 99 } } }}
        />,
      );
      expect(screen.queryByText("99")).not.toBeInTheDocument();
    },
  );

  it("immediately hides cards when source grants are revoked", () => {
    const { rerender } = render(
      <DashboardWorkspace
        access={employee}
        audience="employee"
        panels={{ myTasks: { state: "ready", data: { count: 99 } } }}
      />,
    );
    rerender(
      <DashboardWorkspace
        access={access([["dashboard.read", "SELF"]])}
        audience="employee"
        panels={{ myTasks: { state: "ready", data: { count: 99 } } }}
      />,
    );
    expect(screen.queryByText("99")).not.toBeInTheDocument();
    expect(screen.getByText(/No dashboard cards/)).toBeInTheDocument();
  });

  it("keeps sibling cards usable while retrying a failure", async () => {
    const retry = vi.fn();
    render(
      <DashboardWorkspace
        access={employee}
        audience="employee"
        onRetry={retry}
        panels={{
          myTasks: {
            state: "unavailable",
            retryable: true,
            requestId: "ref-1",
          },
          myTodo: {
            state: "ready",
            data: {
              items: [
                {
                  id: "a",
                  kind: "TODO",
                  title: "Prepare brief",
                  dueDate: "2026-10-07",
                  dueTime: "09:00",
                },
              ],
              hasMore: true,
            },
          },
        }}
      />,
    );
    expect(within(cardOf("My tasks")).getByText(/Ref ref-1/)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Retry my tasks" }),
    );
    expect(retry).toHaveBeenCalledWith("myTasks");
    const todo = cardOf("My To-Do");
    expect(within(todo).getByText("Prepare brief")).toBeVisible();
    expect(within(todo).getByText(/floating date\/time/)).toBeVisible();
    expect(within(todo).getByText(/More items available/)).toBeVisible();
    expect(
      within(todo).getByRole("link", { name: /Open my to-do workspace/ }),
    ).toHaveAttribute("href", "/todos");
  });

  it("labels source failures without revealing denied sources", () => {
    render(
      <DashboardWorkspace
        access={employee}
        audience="employee"
        staleKeys={["myUpcomingDeadlines"]}
        panels={{
          myUpcomingDeadlines: {
            state: "partial",
            scope: "self",
            asOf: "2026-10-07T12:00:00Z",
            sources: {
              tasks: { state: "unavailable", retryable: true },
              projects: { state: "denied" },
              todos: { state: "ready" },
            },
            data: {
              items: [{ id: "a", title: "Allowed task", kind: "TASK" }],
              hasMore: false,
            },
          },
        }}
      />,
    );
    expect(screen.getByText("Allowed task")).toBeVisible();
    expect(screen.getByText(/^Stale: last successful results/)).toBeVisible();
    expect(screen.queryByText(/projects/i)).not.toBeInTheDocument();
  });

  it("offers loading, campaign selection and refresh notices", async () => {
    const user = userEvent.setup();
    render(
      <DashboardWorkspace
        access={management}
        audience="management"
        notice="Dashboard refreshed successfully."
        onApply={vi.fn()}
        panels={{
          pendingTasks: { state: "loading" },
          promotionPerformance: { state: "selectionRequired" },
        }}
      />,
    );
    expect(screen.getByText("Loading pending tasks…")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Choose a promotion campaign in Filters to see results.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Dashboard refreshed successfully."),
    ).toHaveAttribute("role", "status");
    await user.click(screen.getByRole("button", { name: "Choose campaign" }));
    expect(screen.getByLabelText("Promotion campaign UUID")).toHaveFocus();
  });

  it("supports keyboard filter submission and validates campaign IDs", async () => {
    const apply = vi.fn();
    const user = userEvent.setup();
    render(
      <DashboardWorkspace
        access={management}
        audience="management"
        day="2026-10-07"
        onApply={apply}
      />,
    );
    const toggle = screen.getByRole("button", { name: /^Filters/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await user.type(screen.getByLabelText("Promotion campaign UUID"), "bad");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "valid promotion campaign UUID",
    );
    expect(apply).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText("Promotion campaign UUID"));
    screen.getByRole("button", { name: "Apply filters" }).focus();
    await user.keyboard("{Enter}");
    expect(apply).toHaveBeenCalledWith({
      day: "2026-10-07",
      promotionCampaignId: "",
      from: "",
      toExclusive: "",
      months: 3,
      limit: 5,
    });
  });

  it("retains refresh focus while busy and suppresses repeated activation", async () => {
    const refresh = vi.fn();
    const user = userEvent.setup();
    const props = {
      access: management,
      audience: "management" as const,
      onRefresh: refresh,
    };
    const view = render(<DashboardWorkspace {...props} />);
    const button = screen.getByRole("button", { name: "Refresh dashboard" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(refresh).toHaveBeenCalledTimes(1);
    view.rerender(<DashboardWorkspace {...props} refreshing />);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(refresh).toHaveBeenCalledTimes(1);
    view.rerender(<DashboardWorkspace {...props} />);
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("shows event progress as completed / eligible with the subject ID and EAT refresh time", () => {
    render(
      <DashboardWorkspace
        access={management}
        audience="management"
        asOf="2026-10-07T12:00:00Z"
        panels={{
          eventProgress: {
            state: "ready",
            data: {
              asOf: "2026-10-07T12:00:00Z",
              items: [{ id: "event-id", total: 2, completed: 1, percent: 50 }],
              freshness: "live-current-state",
              page: 1,
              pageSize: 5,
              total: 1,
            },
          },
        }}
      />,
    );
    const card = cardOf("Event progress");
    expect(within(card).getByText("1 / 2")).toBeVisible();
    expect(within(card).getByText("event-id")).toBeVisible();
    expect(
      within(card).getByRole("img", { name: "50% complete" }),
    ).toBeVisible();
    // 12:00 UTC is 15:00 in Addis Ababa.
    expect(screen.getAllByText(/2026-10-07 15:00 EAT/)).not.toHaveLength(0);
  });

  it("switches attention lists with tabs and arrow keys, with EAT dates and status pills", async () => {
    const user = userEvent.setup();
    render(
      <DashboardWorkspace
        access={management}
        audience="management"
        panels={{
          attentionTasks: {
            state: "ready",
            scope: "organization",
            data: {
              items: [
                {
                  id: "t1",
                  kind: "TASK",
                  title: "Venue contract",
                  status: "UNDER_REVIEW",
                  dueAt: "2026-02-03T00:00:00Z",
                  attentionReasons: ["OVERDUE", "UNDER_REVIEW"],
                },
              ],
              hasMore: true,
            },
          },
          operationalIssues: {
            state: "ready",
            scope: "organization",
            data: {
              items: [{ id: "t2", kind: "TASK", title: "Stage lights" }],
              hasMore: false,
            },
          },
        }}
      />,
    );
    const tab = screen.getByRole("tab", { name: "Tasks requiring attention" });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Venue contract")).toBeVisible();
    expect(screen.getByText("Due Feb 3, 2026 · 3:00 AM EAT")).toBeVisible();
    expect(screen.getByText("Under review")).toBeVisible();
    expect(screen.getByText("Overdue")).toBeVisible();
    expect(
      screen.getByText("More items available in the source workspace."),
    ).toBeVisible();
    tab.focus();
    await user.keyboard("{ArrowRight}");
    expect(
      screen.getByRole("tab", { name: "Operational issues" }),
    ).toHaveFocus();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Stage lights");
    expect(screen.queryByText("Venue contract")).not.toBeInTheDocument();
  });

  it("fills the page's server-rendered header without remounting its title", () => {
    const view = render(
      <>
        <DashboardHeader intro={<DashboardIntro access={management} />} slot />
        <DashboardWorkspace
          access={management}
          audience="management"
          accessStatus="checking"
          headerInPage
        />
      </>,
    );
    const title = screen.getByRole("heading", { level: 1 });
    expect(
      screen.queryByRole("button", { name: "Refresh dashboard" }),
    ).not.toBeInTheDocument();
    view.rerender(
      <>
        <DashboardHeader intro={<DashboardIntro access={management} />} slot />
        <DashboardWorkspace
          access={management}
          audience="management"
          headerInPage
        />
      </>,
    );
    // The same h1 node stays (it is the LCP element); only actions arrive.
    expect(screen.getAllByRole("heading", { level: 1 })).toEqual([title]);
    expect(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Refresh dashboard",
      }),
    ).toBeVisible();
  });
});
