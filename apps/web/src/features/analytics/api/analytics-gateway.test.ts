import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnalyticsRequestError,
  fetchDelivery,
  fetchDepartmentNames,
  fetchOverview,
  fetchPeopleNames,
} from "./analytics-gateway";
const { get, users } = vi.hoisted(() => ({ get: vi.fn(), users: vi.fn() }));
vi.mock("@/lib/api/browser", () => ({ browserApi: { GET: get } }));
vi.mock("@/lib/api/user-directory", () => ({ listAllUsers: users }));

const ID = "018f2c9e-1d3a-7b21-9c44-2f1a6b5d0e77";
const range = { from: "2026-07", to: "2026-12" };
const ok = (data: unknown) => ({ data, response: new Response(null) });
beforeEach(() => {
  get.mockReset();
  users.mockReset();
});

describe("analytics transport", () => {
  it("reads the overview for whole months, never caching", async () => {
    get.mockResolvedValue(ok({ counts: {} }));
    await fetchOverview(range, "");
    expect(get).toHaveBeenCalledWith("/api/v1/analytics/overview", {
      cache: "no-store",
      params: { query: { from: "2026-07-01", toExclusive: "2027-01-01" } },
    });
  });
  it("sends a department filter only when one is chosen", async () => {
    get.mockResolvedValue(ok({ counts: {} }));
    await fetchOverview(range, ID);
    expect(get.mock.calls[0]![1].params.query).toEqual({
      from: "2026-07-01",
      toExclusive: "2027-01-01",
      departmentId: ID,
    });
  });
  it.each([
    ["departments", "/api/v1/analytics/departments", "departmentId"],
    ["employees", "/api/v1/analytics/employees", "employeeId"],
  ] as const)(
    "reads %s delivery in East Africa Time with paging and ID filter",
    async (view, path, filter) => {
      get.mockResolvedValue(ok({ items: [], total: 0 }));
      await fetchDelivery({
        view,
        range,
        subjectId: ID,
        page: 2,
        pageSize: 50,
      });
      expect(get).toHaveBeenCalledWith(path, {
        cache: "no-store",
        params: {
          query: {
            from: "2026-07-01",
            toExclusive: "2027-01-01",
            timeZone: "Africa/Addis_Ababa",
            page: 2,
            pageSize: 50,
            [filter]: ID,
          },
        },
      });
    },
  );
  it.each([
    [401, null, "session expired"],
    [403, null, "do not have access"],
    [400, "ANALYTICS_INVALID_RANGE", "1 to 12 whole months"],
    [503, "ANALYTICS_UNAVAILABLE", "temporarily unavailable"],
    [500, null, "request failed"],
  ])(
    "maps HTTP %i (%s) to a safe message without fabricating data",
    async (status, code, message) => {
      get.mockResolvedValue({
        error: code
          ? { type: "about:blank", title: "x", status, code }
          : undefined,
        response: new Response(null, { status }),
      });
      const failure = fetchOverview(range, "");
      await expect(failure).rejects.toBeInstanceOf(AnalyticsRequestError);
      await expect(failure).rejects.toThrow(message);
    },
  );
  it("collects department names across pages and degrades to none", async () => {
    get
      .mockResolvedValueOnce(
        ok({ items: [{ id: "a", name: "Production" }], total: 2 }),
      )
      .mockResolvedValueOnce(
        ok({ items: [{ id: "b", name: "Marketing" }], total: 2 }),
      );
    expect([...(await fetchDepartmentNames())]).toEqual([
      ["a", "Production"],
      ["b", "Marketing"],
    ]);
    get.mockReset();
    get.mockResolvedValue({ response: new Response(null, { status: 403 }) });
    expect((await fetchDepartmentNames()).size).toBe(0);
  });
  it("names people by full name, falling back to email", async () => {
    users.mockResolvedValue({
      data: {
        items: [
          { id: "a", firstName: "Abeba", lastName: "Kebede", email: "a@x" },
          { id: "b", firstName: null, lastName: null, email: "b@x" },
        ],
      },
    });
    expect([...(await fetchPeopleNames())]).toEqual([
      ["a", "Abeba Kebede"],
      ["b", "b@x"],
    ]);
    users.mockResolvedValue({ data: undefined });
    expect((await fetchPeopleNames()).size).toBe(0);
  });
});
