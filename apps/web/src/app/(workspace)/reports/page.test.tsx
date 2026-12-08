import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/server", () => ({ createServerApi: () => api }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "session=test" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`Redirect:${url}`);
  },
}));
vi.mock("@/features/reports", () => ({
  ReportsScreen: () => <p role="status">Live reports page</p>,
}));

import ReportsDashboardRedirect from "./dashboard/page";
import ReportsPage from "./page";

const page = (search: Record<string, string> = {}) => ({
  searchParams: Promise.resolve(search),
});
const grants = (...keys: string[]) => ({
  response: { status: 200 },
  data: {
    grants: keys.map((permissionKey) => ({ permissionKey, scope: "SELF" })),
  },
});

describe("reports server route", () => {
  beforeEach(() => {
    api.GET.mockReset();
  });

  it("redirects expired sessions back to the reports page after login", async () => {
    api.GET.mockResolvedValue({ response: { status: 401 } });
    await expect(ReportsPage(page())).rejects.toThrow(
      "Redirect:/login?next=%2Freports",
    );
  });

  it("returns to the opened report after login", async () => {
    api.GET.mockResolvedValue({ response: { status: 401 } });
    await expect(ReportsPage(page({ report: "abc" }))).rejects.toThrow(
      `Redirect:/login?next=${encodeURIComponent("/reports?report=abc")}`,
    );
  });

  it("fails closed when permissions cannot be checked", async () => {
    api.GET.mockResolvedValue({ response: { status: 503 } });
    await expect(ReportsPage(page())).rejects.toThrow("check your permissions");
  });

  it("denies callers without report.read", async () => {
    api.GET.mockResolvedValue(grants("task.read"));
    render(await ReportsPage(page()));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "do not have access to reports",
    );
    expect(screen.queryByText("Live reports page")).not.toBeInTheDocument();
  });

  it("renders the single reports page with no separate dashboard link", async () => {
    api.GET.mockResolvedValue(grants("report.read"));
    render(await ReportsPage(page()));
    expect(screen.getByRole("status")).toHaveTextContent("Live reports page");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("sends the retired dashboard address to the reports page", () => {
    expect(() => ReportsDashboardRedirect()).toThrow("Redirect:/reports");
  });
});
