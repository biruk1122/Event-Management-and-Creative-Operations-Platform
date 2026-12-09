import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({ GET: vi.fn() }));
const page = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server", () => ({ createServerApi: () => api }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ toString: () => "session=test" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`Redirect:${url}`);
  },
}));
vi.mock("@/features/analytics/components/analytics-page", () => ({
  AnalyticsPage: (props: unknown) => {
    page(props);
    return <p role="status">Live analytics page</p>;
  },
}));
import AnalyticsRoute from "./page";

const access = (grants: Array<{ permissionKey: string; scope: string }>) => ({
  response: { status: 200 },
  data: {
    userId: "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e77",
    department: {
      id: "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e01",
      name: "Production",
      active: true,
    },
    grants,
  },
});

describe("analytics server route", () => {
  beforeEach(() => {
    api.GET.mockReset();
    page.mockReset();
  });
  it("redirects expired sessions before rendering analytics", async () => {
    api.GET.mockResolvedValue({ response: { status: 401 } });
    await expect(AnalyticsRoute()).rejects.toThrow(
      "Redirect:/login?next=%2Fanalytics",
    );
  });
  it("fails closed when permissions cannot be checked", async () => {
    api.GET.mockResolvedValue({ response: { status: 503 } });
    await expect(AnalyticsRoute()).rejects.toThrow("check your permissions");
  });
  it("denies accounts with neither analytics nor task access", async () => {
    api.GET.mockResolvedValue(
      access([{ permissionKey: "dashboard.read", scope: "SELF" }]),
    );
    render(await AnalyticsRoute());
    expect(
      screen.getByRole("heading", { name: "Analytics access required" }),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("do not have access");
    expect(page).not.toHaveBeenCalled();
    expect(api.GET).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/auth/me/permissions",
      { cache: "no-store" },
    );
  });
  it("opens a member's own-task view from task access alone", async () => {
    api.GET.mockResolvedValue(
      access([{ permissionKey: "task.read", scope: "SELF" }]),
    );
    render(await AnalyticsRoute());
    expect(screen.getByRole("status")).toHaveTextContent("Live analytics page");
    expect(page).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e77",
        abilities: {
          overview: true,
          organization: false,
          departments: false,
          employees: false,
        },
        canReadDepartments: false,
        canReadPeople: false,
      }),
    );
  });
  it("passes department and name-lookup grants through for a manager", async () => {
    api.GET.mockResolvedValue(
      access([
        {
          permissionKey: "analytics.department_performance.read",
          scope: "DEPARTMENT",
        },
        { permissionKey: "department.read", scope: "DEPARTMENT" },
      ]),
    );
    render(await AnalyticsRoute());
    expect(screen.getByRole("main")).toHaveClass("w-full", "min-w-0");
    expect(page).toHaveBeenCalledWith(
      expect.objectContaining({
        abilities: {
          overview: true,
          organization: false,
          departments: true,
          employees: false,
        },
        department: expect.objectContaining({ name: "Production" }),
        canReadDepartments: true,
      }),
    );
  });
});
