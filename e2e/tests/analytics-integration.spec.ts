import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { authStatePath } from "../fixtures/auth.js";
import { apiBaseUrl } from "../fixtures/environment.js";
import { expectNoWcag22AaViolations } from "../fixtures/accessibility.js";

const eligible = (page: Page) =>
  page
    .getByRole("region", { name: "Task completion rate" })
    .locator("dt", { hasText: "Eligible tasks" })
    .locator("xpath=..")
    .locator("dd")
    .first();

test.describe("analytics authoritative integration", () => {
  test.use({ storageState: authStatePath("superAdmin") });
  test("renders and refreshes real task counts, supports URL views and responsive layouts", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const token = (await page.context().cookies()).find(
      (cookie) => cookie.name === "csrf_token",
    )?.value;
    expect(token).toBeTruthy();
    const workspace = await page.request.post(
      `${apiBaseUrl}/api/v1/workspaces`,
      { headers: { "x-csrf-token": token! }, data: { kind: "EVENT" } },
    );
    expect(workspace.status()).toBe(201);
    const { id: workspaceId } = (await workspace.json()) as { id: string };
    const createTask = async () => {
      const response = await page.request.post(`${apiBaseUrl}/api/v1/tasks`, {
        headers: { "x-csrf-token": token! },
        data: { title: `Analytics verification ${randomUUID()}`, workspaceId },
      });
      expect(response.status()).toBe(201);
    };
    await createTask();
    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/analytics/overview") &&
        response.request().method() === "GET",
    );
    // The default six-month period ends with the current EAT month, so a
    // task created now is in it.
    await page.goto("/analytics");
    const response = await responsePromise;
    expect(response.ok()).toBe(true);
    const initial = (await response.json()) as {
      scope: string;
      counts: { total: number };
    };
    expect(initial.scope).toBe("organization");
    expect(initial.counts.total).toBeGreaterThan(0);
    await expect(eligible(page)).toHaveText(String(initial.counts.total));
    await createTask();
    await page.getByRole("button", { name: "Refresh all" }).click();
    await expect(eligible(page)).toHaveText(String(initial.counts.total + 1));
    await expectNoWcag22AaViolations(page, "live analytics overview");

    await page.getByRole("button", { name: "Employees" }).click();
    await expect(page).toHaveURL(/view=employees/);
    await expect(
      page.getByRole("table", { name: "Delivery by employee" }),
    ).toBeVisible();
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expectNoWcag22AaViolations(page, `live analytics ${width}px`);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Employees" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("table", { name: "Delivery by employee" }),
    ).toBeVisible();
  });
});

test.describe("analytics member access", () => {
  test.use({ storageState: authStatePath("member") });
  test("offers the own-task view and never requests organization measures", async ({
    page,
  }) => {
    const paths: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/analytics/"))
        paths.push(new URL(request.url()).pathname);
    });
    await page.goto("/");
    await expect(
      page.getByRole("link", { name: "Analytics", exact: true }).first(),
    ).toBeVisible();
    await page.goto("/analytics?view=employees");
    await expect(page.getByText(/Your own assigned tasks only/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Departments" })).toHaveCount(
      0,
    );
    expect(new Set(paths)).toEqual(new Set(["/api/v1/analytics/overview"]));
  });
});
