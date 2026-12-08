import { departmentIdFor } from "../fixtures/test-data.js";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { expectNoWcag22AaViolations } from "../fixtures/accessibility.js";
import { authStatePath, signInThroughUi } from "../fixtures/auth.js";
import { queryInSchema } from "../fixtures/database.js";
import { apiBaseUrl } from "../fixtures/environment.js";
import { TEST_USER_PASSWORD } from "../fixtures/test-users.js";

type ReportType = "DAILY" | "WEEKLY" | "MONTHLY";
type ReportStatus = "DRAFT" | "SUBMITTED" | "CHANGES_REQUESTED" | "REVIEWED";
interface Report {
  id: string;
  title: string;
  type: ReportType;
  status: ReportStatus;
  authorId: string;
  periodStart: string;
  periodEnd: string;
  workspaceIds: string[];
  facts?: {
    completedTasksInPeriod: number;
    inProgressTasksNow: number;
    pendingTasksNow: number;
    overdueTasksNow: number;
    totalProjectsNow: number | null;
  };
}

const reportsUrl = `${apiBaseUrl}/api/v1/reports`;

function databaseUrl(): string {
  if (!process.env.DATABASE_URL) throw new Error("E2E database URL is missing");
  return process.env.DATABASE_URL;
}

/** The author chooses who receives the report; nothing is pre-selected. This
 * picks the Department Manager option from the "Submit to" list. */
async function chooseDepartmentManager(page: Page): Promise<void> {
  const picker = page.getByLabel("Submit to");
  const value = await picker
    .locator('optgroup[label="Department Manager"] option')
    .first()
    .getAttribute("value");
  await picker.selectOption(value ?? "");
}

async function csrfToken(page: Page): Promise<string> {
  const token = (await page.context().cookies()).find(
    (cookie) => cookie.name === "csrf_token",
  )?.value;
  expect(token).toBeTruthy();
  return token!;
}

async function createReportUser(
  admin: Page,
  roleName:
    "Department Manager" | "Department Member" | "Admin" = "Department Member",
  departmentId?: string,
) {
  const suffix = randomUUID().slice(0, 8);
  const email = `report-${suffix}@e2e.test`;
  const rolesResponse = await admin.request.get(`${apiBaseUrl}/api/v1/roles`);
  expect(rolesResponse.ok()).toBe(true);
  const roles = (await rolesResponse.json()) as { id: string; name: string }[];
  const roleId = roles.find((role) => role.name === roleName)?.id;
  expect(roleId).toBeTruthy();
  const response = await admin.request.post(`${apiBaseUrl}/api/v1/users`, {
    headers: { "x-csrf-token": await csrfToken(admin) },
    data: {
      email,
      firstName: "Report",
      lastName: suffix,
      temporaryPassword: TEST_USER_PASSWORD,
      roleId,
      departmentId: departmentId ?? (await departmentIdFor(admin.request)),
    },
  });
  expect(response.status()).toBe(201);
  return {
    id: ((await response.json()) as { id: string }).id,
    user: {
      key: `report-${suffix}`,
      email,
      password: TEST_USER_PASSWORD,
      role: roleName,
      firstName: "Report",
      lastName: suffix,
    },
  };
}

async function reportByTitle(
  page: Page,
  title: string,
  authorId: string,
): Promise<Report> {
  const response = await page.request.get(`${reportsUrl}?authorId=${authorId}`);
  expect(response.ok()).toBe(true);
  const list = (await response.json()) as { items: Report[] };
  const report = list.items.find((item) => item.title === title);
  expect(
    report,
    `Report ${title} should be in the authoritative list`,
  ).toBeTruthy();
  return report!;
}

test.describe("Reporting — end to end", () => {
  test.use({ storageState: authStatePath("superAdmin") });

  test("an employee authors all periods and management reviews an authorized report", async ({
    page: admin,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const csrf = await csrfToken(admin);
    // The task below is assigned to this author, and task assignment
    // requires the assignee to share the task's own department - use the
    // same fixture "Production" department for both (a freshly created
    // department isn't one of the four supported platform departments, so
    // a user can't be assigned to it).
    const departmentId = await departmentIdFor(admin.request);
    const { id: authorId, user } = await createReportUser(
      admin,
      "Department Member",
      departmentId,
    );
    const taskResponse = await admin.request.post(
      `${apiBaseUrl}/api/v1/tasks`,
      {
        headers: { "x-csrf-token": csrf },
        data: {
          title: `E2E report task ${user.lastName}`,
          departmentId,
          dueAt: "2024-01-01T00:00:00.000Z",
        },
      },
    );
    expect(taskResponse.status()).toBe(201);
    const taskId = ((await taskResponse.json()) as { id: string }).id;
    const assignment = await admin.request.put(
      `${apiBaseUrl}/api/v1/tasks/${taskId}/assignees/${authorId}`,
      { headers: { "x-csrf-token": csrf } },
    );
    expect(assignment.ok()).toBe(true);
    // A Department Member's report is submitted to their department's
    // manager, so the department needs one before the member can submit.
    const { id: managerId, user: managerUser } = await createReportUser(
      admin,
      "Department Manager",
      departmentId,
    );
    const managerAssigned = await admin.request.put(
      `${apiBaseUrl}/api/v1/departments/${departmentId}/manager`,
      { headers: { "x-csrf-token": csrf }, data: { managerId } },
    );
    expect(managerAssigned.ok()).toBe(true);
    const employeeContext = await browser.newContext();
    const employee = await employeeContext.newPage();
    // The manager who receives the member's report reviews it: a report is
    // read by its author and the person it is sent to.
    const management = await browser.newContext({ acceptDownloads: true });
    const manager = await management.newPage();
    try {
      await signInThroughUi(employee, user);
      await signInThroughUi(manager, managerUser);
      await employee.goto("/reports");
      await expect(
        employee.getByRole("heading", { name: "All reports" }),
      ).toBeVisible();
      await expect(employee.getByText("No reports to show")).toBeVisible();
      await expectNoWcag22AaViolations(employee, "empty employee reports");

      const cases = [
        {
          type: "DAILY" as const,
          label: "Daily",
          start: "2024-02-01",
          end: "2024-02-01",
          sections: {
            "Problems encountered": "E2E daily blocker",
            "Next day's plan": "E2E daily plan",
          },
        },
        {
          type: "WEEKLY" as const,
          label: "Weekly",
          start: "2024-02-05",
          end: "2024-02-11",
          sections: {
            "Department activities": "E2E weekly activities",
            "Major achievements": "E2E weekly result",
            Challenges: "E2E weekly challenge",
            "Next week's plan": "E2E weekly plan",
          },
        },
        {
          type: "MONTHLY" as const,
          label: "Monthly",
          start: "2024-02-01",
          end: "2024-02-29",
          sections: {
            "Department performance": "E2E monthly department",
            "Employee performance": "E2E monthly employee",
            "Major achievements": "E2E monthly result",
            Challenges: "E2E monthly challenge",
          },
        },
      ];
      const created: Report[] = [];
      for (const item of cases) {
        const title = `E2E ${item.label} ${user.lastName}`;
        await employee.getByRole("button", { name: "New report" }).click();
        const form = employee.getByRole("form", { name: "Report draft" });
        await expectNoWcag22AaViolations(
          employee,
          `${item.label} report draft`,
        );
        await form.getByLabel("Title").fill(title);
        await form
          .getByLabel("Description")
          .fill(`E2E ${item.label.toLowerCase()} summary`);
        await form
          .getByRole("radio", { name: new RegExp(`^${item.label}`) })
          .check();
        // The end of a daily, weekly or monthly period follows its start.
        if (item.type === "MONTHLY")
          await form.getByLabel("Month (EAT)").fill(item.start.slice(0, 7));
        else await form.getByLabel("Period start (EAT)").fill(item.start);
        for (const [label, value] of Object.entries(item.sections)) {
          await form.getByLabel(label).fill(value);
        }
        await form.getByRole("button", { name: "Save draft" }).click();
        await expect(form).toBeHidden();
        await expect(
          employee.getByRole("heading", { name: title }),
        ).toBeVisible();
        const report = await reportByTitle(employee, title, authorId);
        expect(report).toMatchObject({
          title,
          type: item.type,
          status: "DRAFT",
          authorId,
          periodStart: item.start,
          periodEnd: item.end,
        });
        created.push(report);
        await expect(
          employee.getByRole("heading", { name: title }),
        ).toBeVisible();
        for (const value of Object.values(item.sections)) {
          await expect(
            employee.getByText(value, { exact: true }),
          ).toBeVisible();
        }
        // A new draft opens full-page at its own address; Close goes back.
        await expect(employee).toHaveURL(
          new RegExp(`/reports\\?report=${report.id}$`),
        );
        await employee.getByRole("link", { name: "Close" }).click();
        await expect(
          employee.getByRole("heading", { name: "All reports" }),
        ).toBeVisible();
      }

      const rows = await queryInSchema<{
        id: string;
        type: ReportType;
        status: ReportStatus;
        author_id: string;
      }>(
        databaseUrl(),
        `SELECT id, type, status, author_id FROM reports WHERE author_id = $1 ORDER BY type`,
        [authorId],
      );
      expect(rows).toHaveLength(3);
      expect(rows.map((row) => row.type).sort()).toEqual([
        "DAILY",
        "MONTHLY",
        "WEEKLY",
      ]);
      expect(
        rows.every(
          (row) => row.status === "DRAFT" && row.author_id === authorId,
        ),
      ).toBe(true);

      const filters = employee.getByRole("region", { name: "Report filters" });
      await filters.getByLabel("Type").selectOption("MONTHLY");
      await expect(
        employee.getByText("1 report", { exact: true }),
      ).toBeVisible();
      // Every listed report links to its own page.
      await expect(
        employee.getByRole("link", { name: created[2]!.title }).first(),
      ).toBeVisible();
      await expect(
        employee.getByRole("link", { name: created[0]!.title }),
      ).toHaveCount(0);
      await filters.getByRole("button", { name: "Clear filters" }).click();
      await expect(
        employee.getByText("3 reports", { exact: true }),
      ).toBeVisible();
      // The page-wide date range refuses a range the API would reject.
      await employee.getByRole("button", { name: /Choose dates/ }).click();
      const rangeForm = employee.locator("form").filter({
        has: employee.getByLabel("From (EAT)"),
      });
      await rangeForm.getByLabel("From (EAT)").fill("2024-01-01");
      await rangeForm.getByLabel("To (EAT)").fill("2025-02-01");
      await rangeForm.getByRole("button", { name: "Apply" }).click();
      await expect(rangeForm.getByRole("alert")).toHaveText(
        "Choose a range of at most 366 days.",
      );
      await rangeForm.getByRole("button", { name: "Cancel" }).click();
      await expect(
        employee.getByText("3 reports", { exact: true }),
      ).toBeVisible();

      // A direct link (as a notification sends) opens the report full-page.
      await employee.goto(`/reports?report=${created[0]!.id}`);
      await expect(
        employee.getByRole("heading", { level: 1, name: created[0]!.title }),
      ).toBeVisible();
      await expect(
        employee.getByRole("heading", { name: "All reports" }),
      ).toHaveCount(0);
      const detailResponse = await employee.request.get(
        `${reportsUrl}/${created[0]!.id}`,
      );
      expect(detailResponse.ok()).toBe(true);
      const detail = (await detailResponse.json()) as Report;
      expect(detail.facts).toMatchObject({
        completedTasksInPeriod: 0,
        inProgressTasksNow: 0,
        pendingTasksNow: 1,
        overdueTasksNow: 1,
        totalProjectsNow: null,
      });
      await expectNoWcag22AaViolations(employee, "employee report detail");
      await chooseDepartmentManager(employee);
      await employee.getByRole("button", { name: "Submit for review" }).click();
      await expect
        .poll(async () => {
          const response = await employee.request.get(
            `${reportsUrl}/${created[0]!.id}`,
          );
          return ((await response.json()) as Report).status;
        })
        .toBe("SUBMITTED");
      // The author stays on the report, now shown as sent.
      await expect(employee.getByText(/^Report submitted to /)).toBeVisible();

      await manager.goto("/reports");
      await expect(
        manager.getByRole("heading", { name: "All reports" }),
      ).toBeVisible();
      // The reviewer opens the report from the listing, full-page.
      await manager
        .getByRole("link", { name: created[0]!.title })
        .first()
        .click();
      await expect(manager).toHaveURL(
        new RegExp(`/reports\\?report=${created[0]!.id}$`),
      );
      await expect(
        manager.getByRole("heading", { level: 1, name: created[0]!.title }),
      ).toBeVisible();
      await expect(manager.getByText("Awaiting your review")).toBeVisible();
      await expectNoWcag22AaViolations(manager, "management report review");
      for (const viewport of [
        { width: 360, height: 800 },
        { width: 768, height: 1024 },
        { width: 1440, height: 900 },
        { width: 720, height: 900 },
      ]) {
        for (const [role, surface] of [
          ["employee", employee],
          ["manager", manager],
        ] as const) {
          await surface.setViewportSize(viewport);
          await surface.emulateMedia({ reducedMotion: "reduce" });
          expect(
            await surface.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await expectNoWcag22AaViolations(
            surface,
            `${role} reports ${viewport.width}`,
          );
          await surface.screenshot({
            path: testInfo.outputPath(`reports-${role}-${viewport.width}.png`),
            fullPage: true,
          });
        }
      }
      await manager.getByRole("radio", { name: "Approve" }).check();
      await manager.getByLabel(/^Comment/).fill("E2E reviewed");
      await manager.getByLabel(/^Comment/).press("Tab");
      await expect(
        manager.getByRole("button", { name: "Approve report" }),
      ).toBeFocused();
      await manager
        .getByRole("button", { name: "Approve report" })
        .press("Enter");
      await expect(
        manager.getByRole("heading", { name: "Report approved" }),
      ).toBeVisible();
      await expect
        .poll(async () => {
          const response = await manager.request.get(
            `${reportsUrl}/${created[0]!.id}`,
          );
          return ((await response.json()) as Report).status;
        })
        .toBe("REVIEWED");
      const [review] = await queryInSchema<{ outcome: string; note: string }>(
        databaseUrl(),
        `SELECT outcome, note FROM report_reviews WHERE report_id = $1`,
        [created[0]!.id],
      );
      expect(review).toEqual({ outcome: "REVIEWED", note: "E2E reviewed" });

      // The reviewer exports the report from its page.
      await manager.goto(`/reports?report=${created[0]!.id}`);
      const downloadEvent = manager.waitForEvent("download");
      await manager.getByRole("button", { name: "Export JSON" }).click();
      const download = await downloadEvent;
      const exported = JSON.parse(
        await readFile(await download.path(), "utf8"),
      ) as Report;
      expect(exported).toMatchObject({
        id: created[0]!.id,
        title: created[0]!.title,
        status: "REVIEWED",
        authorId,
      });
      // The author's page shows the approval and the reviewer's note.
      await employee.reload();
      await expect(employee.getByText(/^Approved by /)).toBeVisible();
      await expect(
        employee.getByText("E2E reviewed", { exact: true }).first(),
      ).toBeVisible();
      await employee.setViewportSize({ width: 360, height: 800 });
      await employee.reload();
      await expect(
        employee.getByText("E2E reviewed", { exact: true }).first(),
      ).toBeVisible();
      await expectNoWcag22AaViolations(employee, "employee report on mobile");
      expect(
        await employee.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      for (const report of created.slice(1)) {
        // From the listing, a draft opens full-page and is submitted there;
        // the author stays on it.
        await employee.goto("/reports");
        await employee
          .getByRole("link", { name: report.title })
          .first()
          .click();
        await expect(employee).toHaveURL(
          new RegExp(`/reports\\?report=${report.id}$`),
        );
        await expect(
          employee.getByRole("heading", { level: 1, name: report.title }),
        ).toBeVisible();
        await chooseDepartmentManager(employee);
        await employee
          .getByRole("button", { name: "Submit for review" })
          .click();
        await expect(employee.getByText(/^Report submitted to /)).toBeVisible();
        await expect
          .poll(
            async () =>
              (
                (await (
                  await employee.request.get(`${reportsUrl}/${report.id}`)
                ).json()) as Report
              ).status,
          )
          .toBe("SUBMITTED");
        await manager.goto("/reports");
        await manager.getByRole("link", { name: report.title }).first().click();
        await expect(
          manager.getByRole("radio", { name: "Approve" }),
        ).toBeVisible();
        await expectNoWcag22AaViolations(
          manager,
          `${report.type} management review`,
        );
        if (report.type === "WEEKLY") {
          await manager.getByRole("radio", { name: "Request changes" }).check();
          await manager.getByLabel(/^Comment/).fill("Clarify weekly narrative");
          await manager
            .getByRole("button", { name: "Send back for changes" })
            .click();
          await expect(
            manager.getByRole("heading", { name: "Changes requested" }),
          ).toBeVisible();
          await expect
            .poll(
              async () =>
                (
                  (await (
                    await manager.request.get(`${reportsUrl}/${report.id}`)
                  ).json()) as Report
                ).status,
            )
            .toBe("CHANGES_REQUESTED");
          // The author sees the request on the report's page and revises it.
          await employee.reload();
          await expect(
            employee.getByText("Clarify weekly narrative").first(),
          ).toBeVisible();
          await employee.getByRole("button", { name: "Revise report" }).click();
          const editForm = employee.getByRole("form", { name: "Report draft" });
          await expect(editForm.getByLabel("Challenges")).toHaveValue(
            "E2E weekly challenge",
          );
          await editForm
            .getByLabel("Challenges")
            .fill("E2E revised weekly challenge");
          await expectNoWcag22AaViolations(
            employee,
            "weekly changes-requested edit",
          );
          await employee.screenshot({
            path: testInfo.outputPath("reports-weekly-edit-360.png"),
            fullPage: true,
          });
          await editForm.getByRole("button", { name: "Save draft" }).click();
          await expect(editForm).toBeHidden();
          await chooseDepartmentManager(employee);
          await employee
            .getByRole("button", { name: "Submit for review" })
            .click();
          await expect
            .poll(
              async () =>
                (
                  (await (
                    await employee.request.get(`${reportsUrl}/${report.id}`)
                  ).json()) as Report
                ).status,
            )
            .toBe("SUBMITTED");
          // The resubmitted report is back in review on the same page.
          await manager.reload();
          await expect(
            manager.getByRole("radio", { name: "Approve" }),
          ).toBeVisible();
        }
        await manager.getByRole("radio", { name: "Approve" }).check();
        await manager.getByRole("button", { name: "Approve report" }).click();
        await expect
          .poll(
            async () =>
              (
                (await (
                  await manager.request.get(`${reportsUrl}/${report.id}`)
                ).json()) as Report
              ).status,
          )
          .toBe("REVIEWED");
      }
    } finally {
      await management.close();
      await employeeContext.close();
    }
  });

  test("a self-scoped employee cannot list, read, or export another author's report", async ({
    page: admin,
    browser,
  }) => {
    const outsider = await createReportUser(admin);
    const author = await createReportUser(admin);
    const authorContext = await browser.newContext();
    const authorPage = await authorContext.newPage();
    const employeeContext = await browser.newContext();
    const employee = await employeeContext.newPage();
    try {
      await signInThroughUi(authorPage, author.user);
      const title = `E2E private report ${randomUUID().slice(0, 8)}`;
      const response = await authorPage.request.post(reportsUrl, {
        headers: { "x-csrf-token": await csrfToken(authorPage) },
        data: {
          title,
          type: "DAILY",
          periodStart: "2023-01-01",
          periodEnd: "2023-01-01",
          problemsEncountered: "Private problem",
          nextDayPlan: "Private plan",
        },
      });
      expect(response.status()).toBe(201);
      const own = (await response.json()) as Report;
      await signInThroughUi(employee, outsider.user);
      await employee.goto("/reports");
      await expect(
        employee.getByRole("heading", { name: "All reports" }),
      ).toBeVisible();
      await expect(employee.getByText("No reports to show")).toBeVisible();
      await expect(employee.getByText(title)).toHaveCount(0);
      const listResponse = await employee.request.get(
        `${reportsUrl}?authorId=${own.authorId}`,
      );
      expect(listResponse.ok()).toBe(true);
      expect(((await listResponse.json()) as { total: number }).total).toBe(0);
      expect(
        (await employee.request.get(`${reportsUrl}/${own.id}`)).status(),
      ).toBe(403);
      expect(
        (await employee.request.get(`${reportsUrl}/${own.id}/export`)).status(),
      ).toBe(403);
    } finally {
      await employeeContext.close();
      await authorContext.close();
    }
  });

  test("an author opens a draft on its own page, edits it, and submits it", async ({
    page: admin,
    browser,
  }, testInfo) => {
    test.setTimeout(120_000);
    const departmentId = await departmentIdFor(admin.request);
    const author = await createReportUser(
      admin,
      "Department Member",
      departmentId,
    );
    const outsider = await createReportUser(
      admin,
      "Department Member",
      departmentId,
    );
    // The member submits to their department's manager.
    const { id: managerId } = await createReportUser(
      admin,
      "Department Manager",
      departmentId,
    );
    const managerAssigned = await admin.request.put(
      `${apiBaseUrl}/api/v1/departments/${departmentId}/manager`,
      {
        headers: { "x-csrf-token": await csrfToken(admin) },
        data: { managerId },
      },
    );
    expect(managerAssigned.ok()).toBe(true);

    const authorContext = await browser.newContext();
    const page = await authorContext.newPage();
    const outsiderContext = await browser.newContext();
    const other = await outsiderContext.newPage();
    try {
      await signInThroughUi(page, author.user);
      await page.goto("/reports");
      const title = `E2E draft page ${randomUUID().slice(0, 8)}`;

      // 1. A new report is saved as a draft.
      await page.getByRole("button", { name: "New report" }).click();
      const form = page.getByRole("form", { name: "Report draft" });
      await form.getByLabel("Title").fill(title);
      await form.getByLabel("Description").fill("E2E draft page summary");
      await form.getByRole("radio", { name: /^Daily/ }).check();
      await form.getByLabel("Period start (EAT)").fill("2024-03-05");
      await form.getByRole("button", { name: "Save draft" }).click();
      await expect(form).toBeHidden();
      const saved = await reportByTitle(page, title, author.id);
      expect(saved).toMatchObject({ status: "DRAFT", type: "DAILY" });

      // 2-3. It is listed, and opens on its own page.
      await page.goto("/reports");
      await page.getByRole("link", { name: title }).click();
      await expect(page).toHaveURL(
        new RegExp(`/reports\\?report=${saved.id}$`),
      );

      // 4. The page shows the saved draft.
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      await expect(page.getByText("E2E draft page summary")).toBeVisible();
      await expect(page.getByText("Tuesday, March 5, 2024")).toBeVisible();
      await expect(page.getByText("Daily report")).toBeVisible();
      await expect(
        page.getByText("2 sections left before you can submit"),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Submit for review" }),
      ).toBeDisabled();
      await expectNoWcag22AaViolations(page, "draft details");
      await page.screenshot({
        path: testInfo.outputPath("report-draft-details.png"),
        fullPage: true,
      });

      // 5. Editing and saving keep it a draft.
      await page.getByRole("button", { name: "Add problems" }).click();
      const editor = page.getByRole("form", { name: "Report draft" });
      await expect(editor.getByLabel("Problems encountered")).toBeFocused();
      await editor
        .getByLabel("Problems encountered")
        .fill("E2E generator failed");
      await editor.getByLabel("Next day's plan").fill("E2E swap generator");
      await editor.getByLabel("Title").fill(`${title} edited`);
      await editor.getByRole("button", { name: "Save draft" }).click();
      await expect(editor).toBeHidden();
      await expect(page.getByText("Report draft saved.")).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`${reportsUrl}/${saved.id}`);
          return ((await response.json()) as Report).status;
        })
        .toBe("DRAFT");

      // 6. Reopening the page shows the saved changes.
      await page.reload();
      await expect(
        page.getByRole("heading", { level: 1, name: `${title} edited` }),
      ).toBeVisible();
      await expect(page.getByText("E2E generator failed")).toBeVisible();
      await expect(page.getByText("E2E swap generator")).toBeVisible();
      await expect(page.getByText("2 of 2 filled")).toBeVisible();
      // The page fits a phone and a tablet.
      for (const width of [360, 768]) {
        await page.setViewportSize({ width, height: 900 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: testInfo.outputPath(`report-draft-details-${width}.png`),
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 1280, height: 900 });

      // 8. Nobody else can open the draft, by link or by API.
      await signInThroughUi(other, outsider.user);
      await other.goto(`/reports?report=${saved.id}`);
      await expect(
        other.getByRole("heading", { name: "This report isn't available" }),
      ).toBeVisible();
      await expect(other.getByText("E2E generator failed")).toHaveCount(0);
      expect(
        (await other.request.get(`${reportsUrl}/${saved.id}`)).status(),
      ).toBe(403);

      // 7. Submitting sends it to the chosen reviewer; the page stays open
      // and shows it as sent.
      await chooseDepartmentManager(page);
      await expect(page.getByText("Ready to submit")).toBeVisible();
      await page.getByRole("button", { name: "Submit for review" }).click();
      await expect(page.getByText(/^Report submitted to /)).toBeVisible();
      await expect(page).toHaveURL(
        new RegExp(`/reports\\?report=${saved.id}$`),
      );
      const [row] = await queryInSchema<{
        status: string;
        report_to_id: string | null;
      }>(
        databaseUrl(),
        `SELECT status, report_to_id FROM reports WHERE id = $1`,
        [saved.id],
      );
      expect(row).toEqual({ status: "SUBMITTED", report_to_id: managerId });
      // Saving and submitting reused the one record.
      const counted = await queryInSchema<{ count: string }>(
        databaseUrl(),
        `SELECT count(*)::text AS count FROM reports WHERE author_id = $1`,
        [author.id],
      );
      expect(counted).toEqual([{ count: "1" }]);
      // The old address forwards to the report's page, which no longer
      // offers draft editing.
      await page.goto(`/reports/${saved.id}`);
      await expect(page).toHaveURL(
        new RegExp(`/reports\\?report=${saved.id}$`),
      );
      await expect(
        page.getByRole("button", { name: "Continue editing" }),
      ).toHaveCount(0);
    } finally {
      await outsiderContext.close();
      await authorContext.close();
    }
  });

  test("each assigned reviewer reviews a submitted report on its review page", async ({
    page: superAdmin,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const departmentId = await departmentIdFor(superAdmin.request);
    const member = await createReportUser(
      superAdmin,
      "Department Member",
      departmentId,
    );
    const outsider = await createReportUser(
      superAdmin,
      "Department Member",
      departmentId,
    );
    const manager = await createReportUser(
      superAdmin,
      "Department Manager",
      departmentId,
    );
    const admin = await createReportUser(superAdmin, "Admin", departmentId);
    const assigned = await superAdmin.request.put(
      `${apiBaseUrl}/api/v1/departments/${departmentId}/manager`,
      {
        headers: { "x-csrf-token": await csrfToken(superAdmin) },
        data: { managerId: manager.id },
      },
    );
    expect(assigned.ok()).toBe(true);
    const me = await superAdmin.request.get(
      `${apiBaseUrl}/api/v1/auth/me/permissions`,
    );
    const superAdminId = ((await me.json()) as { userId: string }).userId;

    const contexts = await Promise.all(
      [member, outsider, manager, admin].map(() => browser.newContext()),
    );
    const [memberPage, outsiderPage, managerPage, adminPage] =
      await Promise.all(contexts.map((context) => context.newPage()));
    /** Writes a complete daily report and submits it to `reportToId`. */
    async function submitted(
      page: Page,
      title: string,
      reportToId: string,
      day = "2024-04-02",
    ) {
      const csrf = await csrfToken(page);
      const created = await page.request.post(reportsUrl, {
        headers: { "x-csrf-token": csrf },
        data: {
          title,
          type: "DAILY",
          description: `${title} summary`,
          periodStart: day,
          periodEnd: day,
          problemsEncountered: `${title} problems`,
          nextDayPlan: `${title} plan`,
        },
      });
      expect(created.status()).toBe(201);
      const { id } = (await created.json()) as Report;
      const sent = await page.request.post(`${reportsUrl}/${id}/submit`, {
        headers: { "x-csrf-token": csrf },
        data: { reportToId },
      });
      expect(sent.ok()).toBe(true);
      return id;
    }
    async function statusOf(page: Page, id: string) {
      return (
        (await (await page.request.get(`${reportsUrl}/${id}`)).json()) as Report
      ).status;
    }
    try {
      await signInThroughUi(memberPage!, member.user);
      await signInThroughUi(outsiderPage!, outsider.user);
      await signInThroughUi(managerPage!, manager.user);
      await signInThroughUi(adminPage!, admin.user);
      const suffix = randomUUID().slice(0, 8);

      // Department Manager reviews a member's report.
      const memberTitle = `E2E member report ${suffix}`;
      const memberReport = await submitted(
        memberPage!,
        memberTitle,
        manager.id,
      );
      await managerPage!.goto("/reports");
      await managerPage!.getByRole("link", { name: memberTitle }).click();
      await expect(managerPage!).toHaveURL(
        new RegExp(`/reports\\?report=${memberReport}$`),
      );
      await expect(
        managerPage!.getByRole("heading", { level: 1, name: memberTitle }),
      ).toBeVisible();
      await expect(
        managerPage!.getByText("Awaiting your review"),
      ).toBeVisible();
      await expect(
        managerPage!.getByText(`${memberTitle} problems`),
      ).toBeVisible();
      await expect(
        managerPage!.getByText(`${memberTitle} summary`),
      ).toBeVisible();
      await expect(
        managerPage!.getByText(`Report ${member.user.lastName}`).first(),
      ).toBeVisible();
      await expect(
        managerPage!.getByText("All sections complete"),
      ).toBeVisible();
      await expectNoWcag22AaViolations(managerPage!, "report review page");
      for (const width of [1280, 768, 360]) {
        await managerPage!.setViewportSize({ width, height: 900 });
        expect(
          await managerPage!.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await managerPage!.screenshot({
          path: testInfo.outputPath(`report-review-${width}.png`),
          fullPage: true,
        });
      }
      await managerPage!.setViewportSize({ width: 1280, height: 900 });
      // Returning for revision needs a comment.
      await managerPage!
        .getByRole("radio", { name: "Request changes" })
        .check();
      await managerPage!
        .getByRole("button", { name: "Send back for changes" })
        .click();
      await expect(
        managerPage!.getByText(
          "Add a comment so the author knows what to change.",
        ),
      ).toHaveAttribute("role", "alert");
      await managerPage!.getByLabel(/^Comment/).fill("E2E add the costs");
      await managerPage!
        .getByRole("button", { name: "Send back for changes" })
        .click();
      await expect(
        managerPage!.getByRole("heading", { name: "Changes requested" }),
      ).toBeVisible();
      await expect(
        managerPage!.getByText("Returned to the author"),
      ).toBeVisible();
      await managerPage!.screenshot({
        path: testInfo.outputPath("report-review-returned.png"),
        fullPage: true,
      });
      const [returned] = await queryInSchema<{
        outcome: string;
        note: string;
        reviewer_id: string;
      }>(
        databaseUrl(),
        `SELECT outcome, note, reviewer_id FROM report_reviews WHERE report_id = $1`,
        [memberReport],
      );
      expect(returned).toEqual({
        outcome: "CHANGES_REQUESTED",
        note: "E2E add the costs",
        reviewer_id: manager.id,
      });

      // Admin reviews a Department Manager's report.
      const managerTitle = `E2E manager report ${suffix}`;
      const managerReport = await submitted(
        managerPage!,
        managerTitle,
        admin.id,
      );
      await adminPage!.goto("/reports");
      await adminPage!.getByRole("link", { name: managerTitle }).click();
      await expect(
        adminPage!.getByRole("heading", { level: 1, name: managerTitle }),
      ).toBeVisible();
      await adminPage!.getByRole("radio", { name: "Approve" }).check();
      await adminPage!.getByRole("button", { name: "Approve report" }).click();
      await expect(
        adminPage!.getByRole("heading", { name: "Report approved" }),
      ).toBeVisible();
      await expect
        .poll(() => statusOf(adminPage!, managerReport))
        .toBe("REVIEWED");
      await adminPage!.screenshot({
        path: testInfo.outputPath("report-review-approved.png"),
        fullPage: true,
      });

      // Super Admin reviews an Admin's report.
      const adminTitle = `E2E admin report ${suffix}`;
      const adminReport = await submitted(adminPage!, adminTitle, superAdminId);
      await superAdmin.goto("/reports");
      const saFilters = superAdmin.getByRole("region", {
        name: "Report filters",
      });
      await saFilters.getByLabel("Search titles").fill(adminTitle);
      await saFilters.getByRole("button", { name: "Search" }).click();
      await superAdmin.getByRole("link", { name: adminTitle }).click();
      await expect(
        superAdmin.getByRole("heading", { level: 1, name: adminTitle }),
      ).toBeVisible();
      await superAdmin.getByRole("radio", { name: "Approve" }).check();
      await superAdmin.getByRole("button", { name: "Approve report" }).click();
      await expect(
        superAdmin.getByRole("heading", { name: "Report approved" }),
      ).toBeVisible();
      await expect
        .poll(() => statusOf(superAdmin, adminReport))
        .toBe("REVIEWED");

      // Nobody else can open or decide a report.
      const pendingTitle = `E2E pending report ${suffix}`;
      // One report per author, type and period: this one covers another day.
      const pending = await submitted(
        memberPage!,
        pendingTitle,
        manager.id,
        "2024-04-03",
      );
      await outsiderPage!.goto(`/reports?report=${pending}`);
      await expect(
        outsiderPage!.getByRole("heading", {
          name: "This report isn't available",
        }),
      ).toBeVisible();
      await expect(outsiderPage!.getByRole("radio")).toHaveCount(0);
      for (const [page, csrf] of [
        [outsiderPage!, await csrfToken(outsiderPage!)],
        [adminPage!, await csrfToken(adminPage!)],
      ] as const) {
        const refused = await page.request.post(
          `${reportsUrl}/${pending}/reviews`,
          { headers: { "x-csrf-token": csrf }, data: { outcome: "REVIEWED" } },
        );
        expect(refused.status()).toBe(403);
      }
      // The author can't review their own report; the old review address
      // forwards to the report's page, which shows the author's own view.
      await memberPage!.goto(`/reports/${pending}/review`);
      await expect(memberPage!).toHaveURL(
        new RegExp(`/reports\\?report=${pending}$`),
      );
      await expect(
        memberPage!.getByRole("heading", { level: 1, name: pendingTitle }),
      ).toBeVisible();
      await expect(memberPage!.getByRole("radio")).toHaveCount(0);
      expect(await statusOf(memberPage!, pending)).toBe("SUBMITTED");
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });

  test("workspace relations and the second page come from the authorized store", async ({
    page: admin,
    browser,
  }) => {
    test.setTimeout(90_000);
    // An Admin: Super Admin receives reports and never writes one.
    const author = await createReportUser(admin, "Admin");
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await signInThroughUi(page, author.user);
      const csrf = await csrfToken(page);
      const eventResponse = await page.request.post(
        `${apiBaseUrl}/api/v1/events`,
        {
          headers: { "x-csrf-token": csrf },
          data: {
            name: `E2E report event ${randomUUID().slice(0, 8)}`,
            eventType: "CORPORATE_EVENT",
          },
        },
      );
      expect(eventResponse.status()).toBe(201);
      const workspaceId = (
        (await eventResponse.json()) as { workspaceId: string }
      ).workspaceId;
      // UUIDv7 prefixes are time-based, so another event can share the visible
      // short label. Exercise selection with more than one event workspace.
      const otherEvent = await page.request.post(
        `${apiBaseUrl}/api/v1/events`,
        {
          headers: { "x-csrf-token": csrf },
          data: {
            name: `E2E other report event ${randomUUID().slice(0, 8)}`,
            eventType: "CORPORATE_EVENT",
          },
        },
      );
      expect(otherEvent.status()).toBe(201);

      await page.goto("/reports");
      const workspaceFilter = page.getByLabel("Workspace", { exact: true });
      await expect(
        workspaceFilter.locator(`option[value="${workspaceId}"]`),
      ).toHaveCount(1);
      const workspaceLabel = `EVENT workspace ${workspaceId.slice(0, 8)}`;
      // Resolve the full ID through the filter values rather than assuming
      // short labels are unique.
      const matchingIds = await workspaceFilter
        .locator("option")
        .evaluateAll(
          (options, label) =>
            options
              .filter((option) => option.textContent === label)
              .map((option) => (option as HTMLOptionElement).value),
          workspaceLabel,
        );
      expect(matchingIds).toContain(workspaceId);
      // The draft form no longer links workspaces; links made through the
      // API are still stored, listed and filtered.
      await page.getByRole("button", { name: "New report" }).click();
      const form = page.getByRole("form", { name: "Report draft" });
      await expect(
        form.getByRole("heading", { name: "Related workspaces" }),
      ).toHaveCount(0);
      await expect(
        form.getByLabel(workspaceLabel, { exact: true }),
      ).toHaveCount(0);
      await form.getByRole("button", { name: "Close" }).click();
      await expect(form).toBeHidden();
      const title = `E2E linked report ${randomUUID().slice(0, 8)}`;
      const createdLinked = await page.request.post(reportsUrl, {
        headers: { "x-csrf-token": csrf },
        data: {
          title,
          type: "DAILY",
          description: "Linked fixture summary",
          periodStart: "2022-11-01",
          periodEnd: "2022-11-01",
          problemsEncountered: "Linked fixture",
          nextDayPlan: "Check relation",
          workspaceIds: [workspaceId],
        },
      });
      expect(createdLinked.status()).toBe(201);
      const linked = await reportByTitle(page, title, author.id);
      expect(linked.workspaceIds).toEqual([workspaceId]);
      const [relation] = await queryInSchema<{ workspace_id: string }>(
        databaseUrl(),
        `SELECT workspace_id FROM report_workspaces WHERE report_id = $1`,
        [linked.id],
      );
      expect(relation).toEqual({ workspace_id: workspaceId });

      for (let day = 1; day <= 11; day += 1) {
        const date = `2022-12-${String(day).padStart(2, "0")}`;
        const response = await page.request.post(reportsUrl, {
          headers: { "x-csrf-token": csrf },
          data: {
            title: `E2E page ${day}`,
            type: "DAILY",
            periodStart: date,
            periodEnd: date,
          },
        });
        expect(response.status()).toBe(201);
      }
      await page.getByRole("button", { name: "Refresh reports" }).click();
      const filters = page.getByRole("region", { name: "Report filters" });
      await filters.getByLabel("Type").selectOption("DAILY");
      // The list shows every readable report; the title search keeps out
      // the linked report above.
      await filters.getByLabel("Search titles").fill("E2E page");
      await filters.getByRole("button", { name: "Search" }).click();
      await expect(page.getByText("11 reports", { exact: true })).toBeVisible();
      const pager = page.getByRole("navigation", {
        name: "Reports pagination",
      });
      await expect(pager).toContainText("Showing 1–10 of 11 reports");
      // Every listed report links to its own page.
      await expect(
        page.getByRole("link", { name: "E2E page 1", exact: true }),
      ).toHaveCount(0);
      await pager.getByRole("button", { name: "Next page" }).click();
      await expect(pager).toContainText("Showing 11–11 of 11 reports");
      await expect(
        page.getByRole("link", { name: "E2E page 1", exact: true }).first(),
      ).toBeVisible();
      const secondPage = await page.request.get(
        `${reportsUrl}?authorId=${author.id}&type=DAILY&q=${encodeURIComponent("E2E page")}&page=2&pageSize=10`,
      );
      expect(secondPage.ok()).toBe(true);
      expect(((await secondPage.json()) as { items: Report[] }).items).toEqual([
        expect.objectContaining({ title: "E2E page 1" }),
      ]);
    } finally {
      await context.close();
    }
  });

  test("report reads are bounded and meet the authenticated API regression budget", async ({
    page,
  }) => {
    const url = `${reportsUrl}?page=1&pageSize=25`;
    expect((await page.request.get(url)).ok()).toBe(true);
    const samples: number[] = [];
    for (let index = 0; index < 5; index += 1) {
      const started = performance.now();
      expect((await page.request.get(url)).ok()).toBe(true);
      samples.push(performance.now() - started);
    }
    const sorted = samples.toSorted((left, right) => left - right);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
    expect(
      p95,
      `Report list warm p95 ${p95.toFixed(1)} ms; samples ${samples.map((value) => value.toFixed(1)).join(", ")}`,
    ).toBeLessThanOrEqual(750);
    expect(
      (await page.request.get(`${reportsUrl}?pageSize=101`)).status(),
    ).toBe(400);
  });
});
