import { expect, test, type Page } from "@playwright/test";

/** The workplace buttons. On a phone they sit behind the Filters button, which needs hydration. */
async function openWorkplaceFilter(page: Page) {
  const workplace = page.locator(".workplace-filter");
  await expect(async () => {
    if (!(await workplace.isVisible())) {
      await page.getByRole("button", { name: /^Filters/ }).click({ timeout: 1_000 });
    }
    await expect(workplace).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return workplace;
}

test("[FILT-20] /remote lists remote roles, keeps its URL while filtering, and leaves with the preset", async ({ page }) => {
  await page.goto("/remote");
  await expect(page).toHaveTitle(/^Remote Endpoint Engineering Jobs/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://endpointjobs.dev/remote");
  await expect(page.locator(".results-heading h1")).toContainText(/remote endpoint jobs?/);

  const workplace = await openWorkplaceFilter(page);
  await expect(workplace.getByRole("button", { name: /^Remote/ })).toHaveAttribute("aria-pressed", "true");
  const labels = await page.locator(".job-card .workplace").allTextContents();
  expect(labels.length).toBeGreaterThan(0);
  expect(new Set(labels)).toEqual(new Set(["Remote"]));

  // A change made before hydration is lost, so repeat it until the URL follows.
  await expect(async () => {
    await page.locator("#results-sort").selectOption("newest");
    await page.locator("#results-sort").selectOption("company");
    await expect(page).toHaveURL(/\/remote\?sort=company$/, { timeout: 1_000 });
  }).toPass();

  await workplace.getByRole("button", { name: /^Any/ }).click();
  await expect(page).toHaveURL(/\/board\?sort=company$/);
  await expect(page.locator(".results-heading h1")).toContainText("endpoint opportunities");
});

test("[FILT-20] turning Remote on from the board stays on the board", async ({ page }) => {
  await page.goto("/board");
  const remote = (await openWorkplaceFilter(page)).getByRole("button", { name: /^Remote/ });
  await expect(async () => {
    await remote.click();
    await expect(page).toHaveURL(/\/board\?workplace=Remote$/, { timeout: 1_000 });
  }).toPass();
  await expect(page.locator(".results-heading h1")).toContainText(/remote endpoint jobs?/);
});
