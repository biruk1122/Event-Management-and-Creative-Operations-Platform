import { describe, expect, it } from "vitest";
import type { components } from "@event-platform/api-client";
import {
  analyticsAbilities,
  chartScale,
  idParts,
  preciseRate,
  rateLabel,
} from "./analytics-presentation";

const access = (grants: Array<{ permissionKey: string; scope: string }>) =>
  ({ grants }) as components["schemas"]["CurrentAccessResponse"];

describe("analytics abilities", () => {
  it("matches scoped grants instead of role names or dashboard access", () => {
    expect(
      analyticsAbilities(
        access([
          { permissionKey: "dashboard.management.read", scope: "ORGANIZATION" },
          {
            permissionKey: "analytics.department_performance.read",
            scope: "DEPARTMENT",
          },
          {
            permissionKey: "analytics.employee_performance.read",
            scope: "SELF",
          },
        ]),
      ),
    ).toEqual({
      overview: true,
      organization: false,
      departments: true,
      employees: false,
    });
  });
  it.each(["ORGANIZATION", "MANAGEMENT"] as const)(
    "treats a management grant at %s as organization-wide",
    (scope) => {
      expect(
        analyticsAbilities(
          access([{ permissionKey: "analytics.management.read", scope }]),
        ),
      ).toMatchObject({ overview: true, organization: true });
    },
  );
  it("does not widen a self or department management grant", () => {
    expect(
      analyticsAbilities(
        access([
          { permissionKey: "analytics.management.read", scope: "SELF" },
          { permissionKey: "analytics.management.read", scope: "DEPARTMENT" },
        ]),
      ),
    ).toEqual({
      overview: false,
      organization: false,
      departments: false,
      employees: false,
    });
  });
  it("opens only the own-task overview for task access", () => {
    expect(
      analyticsAbilities(
        access([{ permissionKey: "task.read", scope: "SELF" }]),
      ),
    ).toEqual({
      overview: true,
      organization: false,
      departments: false,
      employees: false,
    });
  });
  it("requires an organization-wide employee grant for the employee table", () => {
    expect(
      analyticsAbilities(
        access([
          {
            permissionKey: "analytics.employee_performance.read",
            scope: "ORGANIZATION",
          },
        ]),
      ).employees,
    ).toBe(true);
  });
});

describe("analytics presentation", () => {
  it("formats exact rates and never invents one without eligible work", () => {
    expect(preciseRate({ completed: 214, total: 270 })).toBe("79.3%");
    expect(preciseRate({ completed: 0, total: 0 })).toBe("—");
    expect(rateLabel(null)).toBe("No eligible work");
    expect(rateLabel(50)).toBe("50%");
  });
  it("shortens IDs the same way as the design", () => {
    expect(idParts("01a136b3-e129-786a-9b1e-5a687d63605f")).toEqual({
      mono: "5F",
      short: "01a136b3-e129…63605f",
    });
  });
  it.each([
    [0, 3, [3, 2, 1, 0]],
    [3, 3, [3, 2, 1, 0]],
    [5, 6, [6, 4, 2, 0]],
    [63, 75, [75, 50, 25, 0]],
    [75, 75, [75, 50, 25, 0]],
    [76, 90, [90, 60, 30, 0]],
    [140, 150, [150, 100, 50, 0]],
    [1000, 1200, [1200, 800, 400, 0]],
  ])("scales a maximum of %i to a top of %i", (max, top, ticks) => {
    const scale = chartScale(max);
    expect(scale.top).toBe(top);
    expect(scale.ticks).toEqual(ticks);
    expect(scale.top).toBeGreaterThanOrEqual(max);
  });
});
