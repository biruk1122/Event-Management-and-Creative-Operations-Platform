import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { authStatePath } from "../fixtures/auth.js";
import { queryInSchema } from "../fixtures/database.js";
import { apiBaseUrl } from "../fixtures/environment.js";

/**
 * Events and Talent for each of the four roles: everyone can open and read
 * both pages, and only Super Admin and Admin get the create and edit actions.
 * The API enforces the same rule for the read-only roles.
 */
const ROLES = [
  { key: "superAdmin", label: "Super Admin", manages: true },
  { key: "admin", label: "Admin", manages: true },
  { key: "deptManager", label: "Department Manager", manages: false },
  // `restrictedMember`, not the shared `member`: auth-session.spec signs that
  // account out mid-run.
  { key: "restrictedMember", label: "Department Member", manages: false },
] as const;

function runDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "global setup should have exported the per-run DATABASE_URL",
    );
  }
  return url;
}

async function csrfToken(page: Page): Promise<string> {
  const token = (await page.context().cookies()).find(
    (cookie) => cookie.name === "csrf_token",
  )?.value;
  expect(token, "csrf_token cookie should be present").toBeTruthy();
  return token!;
}

for (const role of ROLES) {
  test.describe(`Events and Talent for a ${role.label}`, () => {
    test.use({ storageState: authStatePath(role.key) });

    test(`${role.manages ? "views and manages" : "views but cannot create or edit"} events and talent`, async ({
      page,
    }) => {
      const primary = page.getByRole("navigation", { name: "Primary" });
      await page.goto("/");
      await expect(
        primary.getByRole("link", { name: "Events", exact: true }),
      ).toBeVisible();
      await expect(
        primary.getByRole("link", { name: "Talent", exact: true }),
      ).toBeVisible();

      await page.goto("/events");
      await expect(
        page.getByRole("heading", { level: 1, name: "Events" }),
      ).toBeVisible();
      await expect(
        page.getByText("You do not have access to this area."),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Create event" }),
      ).toHaveCount(role.manages ? 1 : 0);

      await page.goto("/talent");
      await expect(
        page.getByText("Talent profiles", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("You do not have access to this area."),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Add talent", exact: true }),
      ).toHaveCount(role.manages ? 1 : 0);

      expect(
        (await page.request.get(`${apiBaseUrl}/api/v1/events`)).status(),
      ).toBe(200);
      expect(
        (await page.request.get(`${apiBaseUrl}/api/v1/talents`)).status(),
      ).toBe(200);

      if (role.manages) return;

      // The API refuses the same changes the screen hides, and writes nothing.
      const marker = `E2E ${role.key} ${randomUUID().slice(0, 8)}`;
      const headers = { "x-csrf-token": await csrfToken(page) };
      const eventAttempt = await page.request.post(
        `${apiBaseUrl}/api/v1/events`,
        { headers, data: { name: marker, eventType: "CONCERT" } },
      );
      expect(eventAttempt.status()).toBe(403);
      const talentAttempt = await page.request.post(
        `${apiBaseUrl}/api/v1/talents`,
        { headers, data: { fullName: marker, type: "MUSICIAN" } },
      );
      expect(talentAttempt.status()).toBe(403);
      await expect(
        queryInSchema(
          runDatabaseUrl(),
          `SELECT id FROM events WHERE name = $1
           UNION ALL SELECT id FROM talents WHERE full_name = $1`,
          [marker],
        ),
      ).resolves.toEqual([]);
    });
  });
}
