import { expect, type Page } from "@playwright/test";

/**
 * Opens a task the way a person does: the Tasks page, search for its title,
 * then follow the title link to the task's own page. Searching first keeps it
 * on the first page whatever the list's sort order and the suite's data.
 */
export async function openTaskFromList(page: Page, title: string) {
  await page.goto("/tasks");
  await expect(
    page.getByRole("heading", { level: 1, name: "Tasks" }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.getByLabel("Search tasks").fill(title);
  await page.getByRole("link", { name: title, exact: true }).first().click();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}/);
  await expect(
    page.getByRole("heading", { level: 1, name: title }),
  ).toBeVisible();
}
