import { expect, test, type Locator, type Page } from "@playwright/test";

// The bundled jobs expire, so these tests only count on the E2E_FIXTURES listing: Mid, Intune, and one metro.

async function openInsights(page: Page, path = "/board") {
  await page.goto(path);
  await page.locator("details.search-coverage-mobile > summary").click();
  const rail = page.getByRole("complementary", { name: "Search coverage status" });
  await expect(rail).toBeVisible();
  return rail;
}

function edgesOf(boxes: Locator) {
  return boxes.evaluateAll((elements) => elements.map((element) => {
    const { top, left } = element.getBoundingClientRect();
    return { top: Math.round(top), left: Math.round(left) };
  }));
}

const distinct = (values: number[]) => new Set(values).size;

test("[STAT-01] totals sit above breakdowns that are all in view", async ({ page }, { project }) => {
  const rail = await openInsights(page);
  const tiles = await edgesOf(rail.locator(".status-tile"));
  const columns = await edgesOf(rail.getByRole("region"));
  const isMobile = project.name === "mobile";

  expect(tiles).toHaveLength(4);
  expect(distinct(tiles.map(({ top }) => top))).toBe(isMobile ? 2 : 1);
  expect(columns).toHaveLength(3);
  expect(distinct(columns.map(({ top }) => top))).toBe(isMobile ? 3 : 1);
  expect(distinct(columns.map(({ left }) => left))).toBe(isMobile ? 1 : 3);
  expect(Math.min(...columns.map(({ top }) => top))).toBeGreaterThan(Math.max(...tiles.map(({ top }) => top)));

  for (const name of [/^Filter by Leadership,/, /^Filter by Mid,/, /^Filter by Intune,/]) {
    await expect(rail.getByRole("link", { name })).toBeVisible();
  }
  await expect(rail.getByRole("region", { name: "Top metros" }).getByRole("link").first()).toBeVisible();
  const row = await rail.getByRole("link", { name: /^Filter by Mid,/ }).boundingBox();
  expect(row?.height).toBeGreaterThanOrEqual(isMobile ? 44 : 36);
});

test("[STAT-01] the keyboard applies and clears a filter from a row", async ({ page }) => {
  const rail = await openInsights(page);
  await rail.getByRole("link", { name: /^Filter by Mid,/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/seniority=Mid/);

  const active = rail.getByRole("link", { name: /^Remove Mid filter,/ });
  await expect(active).toHaveAttribute("aria-current", "true");
  await active.focus();
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/seniority=/);
  await expect(rail.getByRole("link", { name: /^Filter by Mid,/ })).toBeVisible();
});

test("[STAT-01] a second figure adds to the first filter", async ({ page }) => {
  const rail = await openInsights(page);
  await rail.getByRole("link", { name: /^Filter by Salary shown,/ }).click();
  await expect(page).toHaveURL(/salary=1/);
  await rail.getByRole("link", { name: /^Filter by Leadership,/ }).click();
  await expect(page).toHaveURL(/leadership=1/);
  await expect(page).toHaveURL(/salary=1/);
  await expect(rail.getByRole("link", { name: /^Remove Leadership filter,/ })).toBeVisible();
});

test("[STAT-01] stat links keep unrelated query parameters", async ({ page }) => {
  const rail = await openInsights(page, "/board?utm_source=newsletter");
  const salary = rail.getByRole("link", { name: /^Filter by Salary shown,/ });
  await expect(salary).toHaveAttribute("href", /utm_source=newsletter/);
  await expect(salary).toHaveAttribute("href", /salary=1/);
});

test("[STAT-01] a tool row opens that tool's page", async ({ page }) => {
  const rail = await openInsights(page);
  await rail.getByRole("link", { name: /^Filter by Intune,/ }).click();
  await expect(page).toHaveURL(/\/intune$/);
});
