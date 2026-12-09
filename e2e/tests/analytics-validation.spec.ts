import { readdirSync } from "node:fs";
import { Client } from "pg";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { components } from "../../packages/api-client/src/generated/schema.js";
import { authStatePath } from "../fixtures/auth.js";
import { expectNoWcag22AaViolations } from "../fixtures/accessibility.js";
import {
  assertSchemaName,
  countAppliedMigrations,
  schemaOf,
} from "../fixtures/database.js";
import { apiBaseUrl, repositoryRoot } from "../fixtures/environment.js";
import {
  analyticsDatabaseUrl,
  analyticsPeriod,
  seedAnalyticsFixture,
} from "../fixtures/analytics.js";

type Overview = components["schemas"]["AnalyticsOverviewResponse"];
let fixture: Awaited<ReturnType<typeof seedAnalyticsFixture>>;
test.beforeAll(async () => {
  fixture = await seedAnalyticsFixture();
});
test.afterAll(async () => {
  await fixture?.cleanup();
});

/*
 * The fixture's month, September 2001, read in East Africa Time (UTC+3):
 * - Aug 31 23:59:59.999Z (department B, completed) is Sep 1 02:59 EAT: in.
 * - Sep 30 23:59:59.999Z (department B, under review) is Oct 1 EAT: out.
 * - Oct 1 00:00Z (department B, completed) is out; the cancelled task is
 *   excluded from the cohort but counted as a creation.
 * So the organization cohort is 3 tasks: 2 completed, 1 pending and overdue.
 */
const SEPTEMBER = "/analytics?from=2001-09&to=2001-09";
const overviewQuery = { ...analyticsPeriod };

function endpoint(path: string, query: Record<string, string | number> = {}) {
  return `${apiBaseUrl}/api/v1/analytics/${path}?${new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)]),
  )}`;
}
async function overview(page: Page, query: Record<string, string> = {}) {
  const response = await page.request.get(
    endpoint("overview", { ...overviewQuery, ...query }),
  );
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const data = (await response.json()) as Overview;
  expect(data.freshness).toBe("live-current-state");
  expect(data.timeZone).toBe("Africa/Addis_Ababa");
  return data;
}
const kpis = (page: Page) =>
  page.getByRole("region", { name: "Task completion rate" });
async function expectKpis(
  page: Page,
  values: {
    total: number;
    completed: number;
    pending: number;
    overdue: number;
  },
) {
  const region = kpis(page);
  for (const [label, value] of [
    ["Eligible tasks", values.total],
    ["Completed", values.completed],
    ["Pending", values.pending],
    ["Overdue", values.overdue],
  ] as const)
    await expect(
      region
        .locator("dt", { hasText: label })
        .locator("xpath=..")
        .locator("dd")
        .first(),
    ).toHaveText(String(value));
}
const exactRow = (page: Page, month: string) =>
  page
    .getByRole("table", { name: "Exact monthly values" })
    .getByRole("row")
    .filter({ hasText: month });
async function openExactValues(page: Page) {
  const summary = page.locator("summary", { hasText: "Exact monthly values" });
  const details = page.locator("details", { has: summary });
  if (
    !(await details.evaluate((element) => (element as HTMLDetailsElement).open))
  )
    await summary.click();
}
const deliveryTable = (page: Page, kind: "department" | "employee") =>
  page.getByRole("table", { name: `Delivery by ${kind}` });
function deliveryRow(table: Locator, id: string) {
  return table.getByRole("row").filter({
    has: table.page().locator(`[title="${id}"]`),
  });
}
async function expectRow(
  table: Locator,
  id: string,
  ratio: string,
  rate: string,
  pending: number,
  overdue: number,
) {
  const row = deliveryRow(table, id);
  await expect(row).toBeVisible();
  const cells = row.getByRole("cell");
  await expect(cells.nth(1)).toContainText(ratio);
  await expect(cells.nth(2)).toHaveText(rate);
  await expect(cells.nth(3)).toHaveText(String(pending));
  await expect(cells.nth(4)).toHaveText(String(overdue));
}

test.describe("ANA-06 organization journeys (Super Admin)", () => {
  // The "manager" fixture account is a Super Admin.
  test.use({ storageState: authStatePath("manager") });

  test("KPIs, monthly values and delivery match known authoritative facts in EAT", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const api = await overview(page);
    expect(api).toMatchObject({
      scope: "organization",
      departmentId: null,
      counts: { total: 3, completed: 2, pending: 1, overdue: 1, percent: 67 },
      months: [
        {
          month: "2001-09",
          tasksCreated: 4,
          tasksCompleted: 2,
          eventsCreated: 2,
          projectsCreated: 1,
          productionsCreated: 1,
          campaignsCreated: 2,
        },
      ],
    });
    await page.goto(SEPTEMBER);
    await expect(
      page.getByRole("heading", { level: 1, name: "Management analytics" }),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Completion rate 66.7 percent" }),
    ).toBeVisible();
    await expect(
      page.getByText("2 of 3 eligible tasks delivered this period"),
    ).toBeVisible();
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
    await expect(
      page.getByText(/Organization-wide: every department's work/),
    ).toBeVisible();
    await expect(
      page.getByRole("listitem", { name: "Sep 2001: 4 created, 2 completed" }),
    ).toBeVisible();
    await openExactValues(page);
    await expect(exactRow(page, "2001-09").getByRole("cell")).toHaveText([
      "2001-09",
      "4",
      "2",
      "1",
      "1",
      "2",
      "2",
    ]);
    const departments = deliveryTable(page, "department");
    await expectRow(
      departments,
      fixture.departmentA,
      "1 of 2 tasks",
      "50%",
      1,
      1,
    );
    await expectRow(
      departments,
      fixture.departmentB,
      "1 of 1 tasks",
      "100%",
      0,
      0,
    );
    await expect(deliveryRow(departments, fixture.departmentA)).toContainText(
      "Marketing · Department",
    );
    await expectNoWcag22AaViolations(page, "ANA-06 organization overview");
  });

  test("the department filter narrows KPIs, charts and the table together", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto(SEPTEMBER);
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
    const overviewRequest = page.waitForResponse(
      (response) =>
        response.url().includes("/analytics/overview") &&
        response.url().includes(`departmentId=${fixture.departmentA}`),
    );
    await page.getByRole("combobox", { name: "Department" }).selectOption({
      label: "Marketing",
    });
    expect((await overviewRequest).status()).toBe(200);
    await expect(page).toHaveURL(
      new RegExp(`department=${fixture.departmentA}`),
    );
    await expectKpis(page, { total: 2, completed: 1, pending: 1, overdue: 1 });
    await expect(
      page.getByText(/One department only: Marketing/),
    ).toBeVisible();
    // Projects have no owning department, so the narrowed view drops them.
    await expect(page.getByText("Projects created")).toHaveCount(0);
    const departments = deliveryTable(page, "department");
    await expect(departments.getByRole("row")).toHaveCount(2);
    await expectRow(
      departments,
      fixture.departmentA,
      "1 of 2 tasks",
      "50%",
      1,
      1,
    );
    // The selection survives a reload because it lives in the URL.
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: "Department" }),
    ).toHaveValue(fixture.departmentA);
    await expectKpis(page, { total: 2, completed: 1, pending: 1, overdue: 1 });
    await page.getByRole("combobox", { name: "Department" }).selectOption("");
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
  });

  test("periods, the ID filter, tabs and paging follow server order and bounds", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto(SEPTEMBER);
    await expect(
      page.getByRole("button", {
        name: /Date range: Sep 1, 2001 → Oct 1, 2001/,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    const departments = deliveryTable(page, "department");
    await expect(departments.getByRole("row")).toHaveCount(26);
    const pager = page.getByText(/^Page 1 of \d+ · \d+ authorized subjects/);
    await expect(pager).toBeVisible();
    const total = Number(
      /· (\d+) authorized/.exec((await pager.textContent())!)![1],
    );
    expect(total).toBeGreaterThan(25);
    const first = await departments
      .locator("[title]")
      .first()
      .getAttribute("title");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(page.getByText(/^Page 2 of/)).toBeVisible();
    await expect(departments.locator(`[title="${first}"]`)).toHaveCount(0);
    await page.getByLabel("Rows per page").selectOption("50");
    await expect(page).not.toHaveURL(/page=2/);
    await expect(departments.getByRole("row")).toHaveCount(
      Math.min(total, 50) + 1,
    );

    const idField = page.getByRole("textbox", {
      name: "Department ID (optional)",
    });
    await idField.fill("not-a-department");
    await idField.press("Enter");
    await expect(
      page.getByRole("alert").filter({ hasText: "complete ID" }),
    ).toBeVisible();
    await idField.fill(fixture.emptyDepartment);
    await idField.press("Enter");
    await expect(page).toHaveURL(
      new RegExp(`subject=${fixture.emptyDepartment}`),
    );
    await expectRow(
      departments,
      fixture.emptyDepartment,
      "No eligible work",
      "—",
      0,
      0,
    );
    await expect(departments.getByRole("row")).toHaveCount(2);

    await page.getByRole("button", { name: "Employees" }).click();
    await expect(page).toHaveURL(/view=employees/);
    await expect(page).not.toHaveURL(/subject=/);
    const employees = deliveryTable(page, "employee");
    await page
      .getByRole("textbox", { name: "Subject ID (optional)" })
      .fill(fixture.employeeId);
    await page
      .getByRole("textbox", { name: "Subject ID (optional)" })
      .press("Enter");
    await expectRow(
      employees,
      fixture.employeeId,
      "1 of 1 tasks",
      "100%",
      0,
      0,
    );
    // People are named from the user directory: full name, else email.
    await expect(deliveryRow(employees, fixture.employeeId)).toContainText(
      /(Robin Doer|member@e2e\.test) · Employee/,
    );

    // Presets end with the current EAT month; one month is a single bar.
    await page.getByRole("button", { name: "1M", exact: true }).click();
    await expect(page).toHaveURL(/period=1M/);
    await expect(
      page.locator(
        "ul[aria-label='Tasks created and completed by month'] > li",
      ),
    ).toHaveCount(1);
    await page.getByRole("button", { name: "12M", exact: true }).click();
    await expect(
      page.locator(
        "ul[aria-label='Tasks created and completed by month'] > li",
      ),
    ).toHaveCount(12);
  });

  test("an empty period says so instead of drawing zero bars", async ({
    page,
  }) => {
    await page.goto("/analytics?from=1999-01&to=1999-03");
    await expect(page.getByText("No activity in this period")).toBeVisible();
    await expect(
      page.getByText("No eligible tasks in this period yet"),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Completion rate not available" }),
    ).toBeVisible();
    await expectKpis(page, { total: 0, completed: 0, pending: 0, overdue: 0 });
    await expectNoWcag22AaViolations(page, "ANA-06 empty period");
  });

  test("invalid inputs never become broad reads and server bounds return Problem Details", async ({
    page,
  }) => {
    // A hand-edited link with a 24-month range falls back to the default.
    await page.goto(
      "/analytics?from=2000-01&to=2001-12&department=everything&page=-4&size=9999",
    );
    await expect(page.getByRole("button", { name: "6M" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      page.getByRole("combobox", { name: "Department" }),
    ).toHaveValue("");
    for (const query of [
      { from: "2001-09-02", toExclusive: "2001-10-01" },
      { from: "2000-01-01", toExclusive: "2001-02-01" },
      { from: "2001-10-01", toExclusive: "2001-09-01" },
      { ...analyticsPeriod, departmentId: "not-a-uuid" },
      { ...analyticsPeriod, employeeId: fixture.employeeId },
    ]) {
      const response = await page.request.get(endpoint("overview", query));
      expect(response.status(), JSON.stringify(query)).toBe(400);
      expect(response.headers()["content-type"]).toContain(
        "application/problem+json",
      );
    }
    expect(
      (
        await page.request.get(
          endpoint("departments", {
            ...analyticsPeriod,
            timeZone: "Europe/Paris",
          }),
        )
      ).status(),
    ).toBe(400);
    // The custom range picker refuses more than 12 months.
    await page.getByRole("button", { name: /Date range/ }).click();
    await page.getByLabel("From", { exact: true }).fill("2000-01");
    await page.getByLabel("To", { exact: true }).fill("2001-06");
    await expect(
      page.getByRole("alert").filter({ hasText: "at most 12" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  test("a real source timeout shows a failure and recovers without synthetic zeroes", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto(SEPTEMBER);
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
    const db = analyticsDatabaseUrl(),
      schema = schemaOf(db);
    assertSchemaName(schema);
    const lock = new Client({ connectionString: db });
    await lock.connect();
    try {
      await lock.query(`SET search_path TO "${schema}"`);
      await lock.query("BEGIN");
      await lock.query("SET LOCAL lock_timeout = '2s'");
      await lock.query("LOCK TABLE tasks IN ACCESS EXCLUSIVE MODE");
      const failed = page.waitForResponse(
        (response) =>
          response.url().includes("/analytics/overview") &&
          response.status() === 503,
      );
      await page
        .getByRole("button", { name: "Refresh monthly activity" })
        .click();
      expect(await (await failed).json()).toMatchObject({
        code: "ANALYTICS_UNAVAILABLE",
      });
      await expect(
        page.getByRole("alert").filter({ hasText: "temporarily unavailable" }),
      ).toBeVisible();
      await expect(kpis(page)).toHaveCount(0);
    } finally {
      await lock.query("ROLLBACK");
      await lock.end();
    }
    await page
      .getByRole("alert")
      .filter({ hasText: "temporarily unavailable" })
      .getByRole("button", { name: "Try again" })
      .click();
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
    await expectNoWcag22AaViolations(page, "ANA-06 timeout recovery");
  });

  test("migrations and the page's warm HTTP reads satisfy the quality gate", async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const migrationCount = readdirSync(
      `${repositoryRoot}/apps/api/prisma/migrations`,
      { withFileTypes: true },
    ).filter((entry) => entry.isDirectory()).length;
    expect(await countAppliedMigrations(analyticsDatabaseUrl())).toBe(
      migrationCount,
    );
    const eat = { ...analyticsPeriod, timeZone: "Africa/Addis_Ababa" };
    const timings: Record<string, { samples: number[]; p95: number }> = {};
    for (const [path, query] of [
      ["overview", { from: "2001-01-01", toExclusive: "2002-01-01" }],
      ["overview", { ...analyticsPeriod, departmentId: fixture.departmentA }],
      ["departments", { ...eat, pageSize: 25 }],
      ["employees", { ...eat, pageSize: 25 }],
    ] as const) {
      const url = endpoint(path, query);
      expect((await page.request.get(url)).ok()).toBe(true);
      const samples: number[] = [];
      for (let n = 0; n < 20; n++) {
        const started = performance.now();
        expect((await page.request.get(url)).ok()).toBe(true);
        samples.push(performance.now() - started);
      }
      const p95 = [...samples].sort((a, b) => a - b)[18]!;
      timings[url] = { samples, p95 };
      expect(
        p95,
        `${path} warm p95; samples ${JSON.stringify(samples)}`,
      ).toBeLessThanOrEqual(750);
    }
    await testInfo.attach("analytics-http-p95", {
      body: JSON.stringify(
        {
          fixture:
            "small authoritative ANA-06 fixture; not a capacity benchmark",
          timings,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  });
});

test.describe("ANA-06 Admin scope", () => {
  test.use({ storageState: authStatePath("admin") });
  test("an Admin reads the organization but not per-employee delivery", async ({
    page,
  }) => {
    const api = await overview(page);
    expect(api).toMatchObject({
      scope: "organization",
      counts: { total: 3, completed: 2 },
    });
    await page.goto(SEPTEMBER);
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
    await expect(
      page.getByRole("button", { name: "Departments" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Employees" })).toHaveCount(
      0,
    );
    expect(
      (
        await page.request.get(
          endpoint("employees", {
            ...analyticsPeriod,
            employeeId: fixture.employeeId,
          }),
        )
      ).status(),
    ).toBe(403);
    // A hand-edited link cannot open the employee table either.
    await page.goto(`${SEPTEMBER}&view=employees`);
    await expect(deliveryTable(page, "department")).toBeVisible();
    await expect(deliveryTable(page, "employee")).toHaveCount(0);
  });
});

test.describe("ANA-06 department boundary", () => {
  test.use({ storageState: authStatePath("deptManager") });
  test("own department only; other departments and employees are refused", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const api = await overview(page);
    expect(api).toMatchObject({
      scope: "department",
      departmentId: fixture.departmentA,
      counts: { total: 2, completed: 1, pending: 1, overdue: 1, percent: 50 },
      months: [
        {
          month: "2001-09",
          tasksCreated: 3,
          tasksCompleted: 1,
          eventsCreated: 0,
          projectsCreated: null,
          productionsCreated: 0,
          campaignsCreated: 0,
        },
      ],
    });
    for (const [path, query] of [
      ["overview", { ...analyticsPeriod, departmentId: fixture.departmentB }],
      ["employees", { ...analyticsPeriod, employeeId: fixture.employeeId }],
    ] as const)
      expect((await page.request.get(endpoint(path, query))).status()).toBe(
        403,
      );
    const other = await page.request.get(
      endpoint("departments", {
        ...analyticsPeriod,
        departmentId: fixture.departmentB,
      }),
    );
    expect(other.status()).toBe(200);
    expect(((await other.json()) as { items: unknown[] }).items).toEqual([]);

    await page.goto(`${SEPTEMBER}&department=${fixture.departmentB}`);
    // No organization grant: the header filter is absent and the URL's
    // department is ignored rather than requested.
    await expect(
      page.getByRole("combobox", { name: "Department" }),
    ).toHaveCount(0);
    await expectKpis(page, { total: 2, completed: 1, pending: 1, overdue: 1 });
    await expect(
      page.getByText(/One department only: Marketing/),
    ).toBeVisible();
    await expect(page.getByText("Projects created")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Employees" })).toHaveCount(
      0,
    );
    const departments = deliveryTable(page, "department");
    await expect(departments.getByRole("row")).toHaveCount(2);
    await expectRow(
      departments,
      fixture.departmentA,
      "1 of 2 tasks",
      "50%",
      1,
      1,
    );
    const idField = page.getByRole("textbox", {
      name: "Department ID (optional)",
    });
    await idField.fill(fixture.departmentB);
    await idField.press("Enter");
    await expect(
      page.getByText(/No authorized departments match/),
    ).toBeVisible();

    // Membership changes are read from committed state, never stale claims.
    await fixture.setManagerDepartment(fixture.departmentB);
    try {
      await page.goto(SEPTEMBER);
      await expectKpis(page, {
        total: 1,
        completed: 1,
        pending: 0,
        overdue: 0,
      });
      await expectRow(
        departments,
        fixture.departmentB,
        "1 of 1 tasks",
        "100%",
        0,
        0,
      );
      await expect(deliveryRow(departments, fixture.departmentA)).toHaveCount(
        0,
      );
      await fixture.setManagerDepartment(null);
      expect(
        (
          await page.request.get(endpoint("overview", analyticsPeriod))
        ).status(),
      ).toBe(403);
      await page.goto(SEPTEMBER);
      await expect(
        page.getByRole("alert").filter({ hasText: "do not have access" }),
      ).toBeVisible();
      await expect(kpis(page)).toHaveCount(0);
    } finally {
      await fixture.setManagerDepartment(fixture.departmentA);
    }
    await page.goto(SEPTEMBER);
    await expectNoWcag22AaViolations(page, "ANA-06 department-scoped access");
  });
});

test.describe("ANA-06 member boundary", () => {
  test.use({ storageState: authStatePath("member") });
  test("a member sees only their own assigned tasks; every wider read is refused", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const api = await overview(page);
    expect(api).toMatchObject({
      scope: "self",
      departmentId: null,
      counts: { total: 1, completed: 1, pending: 0, overdue: 0, percent: 100 },
      months: [
        {
          month: "2001-09",
          tasksCreated: 1,
          tasksCompleted: 1,
          eventsCreated: null,
          projectsCreated: null,
          productionsCreated: null,
          campaignsCreated: null,
        },
      ],
    });
    const requested: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/analytics/"))
        requested.push(new URL(request.url()).pathname);
    });
    await page.goto("/");
    await page
      .getByRole("link", { name: "Analytics", exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/analytics/);
    await page.goto(
      `${SEPTEMBER}&view=employees&department=${fixture.departmentA}`,
    );
    await expectKpis(page, { total: 1, completed: 1, pending: 0, overdue: 0 });
    await expect(page.getByText(/Your own assigned tasks only/)).toBeVisible();
    const own = deliveryTable(page, "employee");
    await expectRow(own, fixture.employeeId, "1 of 1 tasks", "100%", 0, 0);
    await expect(deliveryRow(own, fixture.employeeId)).toContainText(
      "You · Employee",
    );
    await expect(page.getByText("Events created")).toHaveCount(0);
    await expect(page.getByRole("search")).toHaveCount(0);
    await expect(
      page.getByRole("combobox", { name: "Department" }),
    ).toHaveCount(0);
    // Only the member's own overview was requested; the page never asks for
    // tables or another department.
    expect(new Set(requested)).toEqual(new Set(["/api/v1/analytics/overview"]));
    for (const [path, query] of [
      ["overview", { ...analyticsPeriod, departmentId: fixture.departmentA }],
      ["task-completion", analyticsPeriod],
      ["departments", analyticsPeriod],
      ["employees", { ...analyticsPeriod, employeeId: fixture.employeeId }],
      ["events", {}],
      ["campaigns", {}],
      ["promotion", { campaignId: fixture.promotion }],
      ["monthly-activity", analyticsPeriod],
    ] as const) {
      const response = await page.request.get(endpoint(path, query));
      expect(response.status(), path).toBe(403);
      expect(response.headers()["content-type"]).toContain(
        "application/problem+json",
      );
    }
    await expectNoWcag22AaViolations(page, "ANA-06 member own view");
    await page.context().clearCookies();
    expect(
      (await page.request.get(endpoint("overview", analyticsPeriod))).status(),
    ).toBe(401);
    await page.goto(SEPTEMBER);
    await expect(page).toHaveURL(/\/login\?next=%2Fanalytics/);
  });
});

test.describe("ANA-06 responsive and network release profiles", () => {
  test.use({
    storageState: authStatePath("manager"),
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
  });
  for (const profile of [
    {
      name: "Ethiopia mobile baseline",
      down: 1_600_000,
      up: 750_000,
      latency: 300,
      lcpLimit: 4000,
      inpLimit: 300,
    },
    {
      name: "Ethiopia mobile constrained",
      down: 400_000,
      up: 250_000,
      latency: 600,
      lcpLimit: 6000,
      inpLimit: 500,
    },
  ]) {
    test(`${profile.name}: cold page, keyboard refresh and useful recovery`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000);
      await page.addInitScript(() => {
        const readings = {
          lcp: 0,
          candidates: [] as {
            startTime: number;
            element: string;
            text: string;
          }[],
          interactions: [] as number[],
        };
        Object.defineProperty(window, "anaReleaseMetrics", { value: readings });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            readings.lcp = entry.startTime;
            const element = (entry as PerformanceEntry & { element?: Element })
              .element;
            readings.candidates.push({
              startTime: entry.startTime,
              element: element?.tagName ?? "",
              text: element?.textContent?.slice(0, 160) ?? "",
            });
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (
              (entry as PerformanceEntry & { interactionId: number })
                .interactionId > 0
            )
              readings.interactions.push(entry.duration);
          }
        }).observe({
          type: "event",
          buffered: true,
          durationThreshold: 16,
        } as PerformanceObserverInit);
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: profile.latency,
        downloadThroughput: profile.down / 8,
        uploadThroughput: profile.up / 8,
      });
      await page.goto("/analytics");
      await expect(
        kpis(page)
          .locator("dt", { hasText: "Eligible tasks" })
          .locator("xpath=..")
          .locator("dd")
          .first(),
      ).toHaveText(/^\d+$/);
      // A keyboard interaction proves refresh stays operable under the profile.
      const refreshed = page.waitForResponse(
        (response) =>
          response.url().includes("/analytics/overview") && response.ok(),
      );
      await page.getByRole("button", { name: "Refresh all" }).focus();
      await page.keyboard.press("Enter");
      await refreshed;
      await expect(page.getByText(/Refreshed \d{2}:\d{2} EAT/)).toBeVisible();
      const readings = await page.evaluate(
        () =>
          (
            window as unknown as {
              anaReleaseMetrics: {
                lcp: number;
                candidates: {
                  startTime: number;
                  element: string;
                  text: string;
                }[];
                interactions: number[];
              };
            }
          ).anaReleaseMetrics,
      );
      // Chromium Event Timing has a 16ms floor: no entries means <16ms.
      const inpUpperBound = Math.max(16, ...readings.interactions);
      await testInfo.attach("analytics-mobile-profile", {
        body: JSON.stringify(
          {
            ...profile,
            viewport: "360x800 DPR2",
            cache: "disabled",
            ...readings,
            sampledInpUpperBound: inpUpperBound,
          },
          null,
          2,
        ),
        contentType: "application/json",
      });
      expect(readings.lcp).toBeGreaterThan(0);
      expect(readings.lcp, `${profile.name} LCP`).toBeLessThanOrEqual(
        profile.lcpLimit,
      );
      expect(
        inpUpperBound,
        `${profile.name} sampled INP bound`,
      ).toBeLessThanOrEqual(profile.inpLimit);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await expectNoWcag22AaViolations(page, profile.name);
      await testInfo.attach("analytics-mobile-screen", {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
      await cdp.detach();
    });
  }

  test("the page reflows in light/dark and reduced-motion profiles", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(SEPTEMBER);
    await expectKpis(page, { total: 3, completed: 2, pending: 1, overdue: 1 });
    await openExactValues(page);
    for (const [width, height] of [
      [360, 800],
      [768, 1024],
      [1440, 900],
      [720, 900],
    ]) {
      await page.setViewportSize({ width: width!, height: height! });
      for (const dark of [false, true]) {
        await page.evaluate(
          (enabled) =>
            document.documentElement.classList.toggle("dark", enabled),
          dark,
        );
        await expect(
          page.getByRole("table", { name: "Exact monthly values" }),
        ).toBeVisible();
        await expect(
          page
            .getByRole("list", { name: "Period totals by measure" })
            .getByRole("listitem"),
        ).toHaveCount(6);
        const offenders = await page.evaluate(() => {
          const limit = window.innerWidth;
          return Array.from(document.querySelectorAll("body *"))
            .filter((element) => {
              const box = element.getBoundingClientRect();
              if (box.right <= limit + 1 || box.width === 0) return false;
              for (
                let parent = element.parentElement;
                parent && parent !== document.body;
                parent = parent.parentElement
              ) {
                if (getComputedStyle(parent).overflowX !== "visible")
                  return false;
              }
              return true;
            })
            .slice(0, 10)
            .map(
              (element) =>
                `${element.tagName.toLowerCase()} right=${Math.round(element.getBoundingClientRect().right)} text="${(element.textContent ?? "").trim().slice(0, 50)}"`,
            );
        });
        const pageFits = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        );
        expect(
          pageFits,
          `page overflows ${width}px ${dark ? "dark" : "light"}; offenders: ${offenders.join(" | ") || "none found outside scroll containers"}`,
        ).toBe(true);
        await expectNoWcag22AaViolations(
          page,
          `analytics ${width}px ${dark ? "dark" : "light"}`,
        );
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath(
            `analytics-${width}-${dark ? "dark" : "light"}.png`,
          ),
          fullPage: true,
        });
      }
    }
    // 720 CSS pixels models 200% desktop reflow. The wide delivery table
    // scrolls inside its own focusable region, by keyboard.
    await page.setViewportSize({ width: 720, height: 900 });
    const region = page.getByRole("region", {
      name: "Delivery by department, scrollable",
    });
    await region.focus();
    await expect(region).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(() => region.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(0);
  });
});
