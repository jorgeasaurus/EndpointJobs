import { expect, test, type Locator, type Page } from "@playwright/test";

const fixtureCardId = "job-e2e-platform-chip-fixture";

type ChipBox = {
  height: number;
  label: string;
  top: number;
};

async function chipBoxes(chips: Locator) {
  await expect(chips.first()).toBeVisible();
  return chips.evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        height: rect.height,
        label: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
        top: rect.top
      };
    })
  );
}

function rowsOf(boxes: ChipBox[]) {
  const rows: ChipBox[][] = [];

  for (const box of boxes) {
    const row = rows.find((entry) => entry.some((other) => verticalOverlap(other, box)));
    if (row) row.push(box);
    else rows.push([box]);
  }

  return rows.filter((row) => row.length > 1);
}

function verticalOverlap(a: ChipBox, b: ChipBox) {
  return a.top < b.top + b.height && b.top < a.top + a.height;
}

function expectUniformRow(row: ChipBox[]) {
  const tops = row.map((box) => box.top);
  const heights = row.map((box) => box.height);
  const topSpread = Math.max(...tops) - Math.min(...tops);
  const heightSpread = Math.max(...heights) - Math.min(...heights);
  expect(topSpread, row.map((box) => box.label).join(", ")).toBeLessThanOrEqual(1);
  expect(heightSpread, row.map((box) => `${box.label}:${box.height}`).join(", ")).toBeLessThanOrEqual(1);
}

async function openFixtureCard(page: Page) {
  await page.goto("/board");
  const card = page.locator(`#${fixtureCardId}`);
  await expect(
    card,
    "Fixture job missing: start the dev server with E2E_FIXTURES=1 or let Playwright start it"
  ).toBeVisible();
  return card;
}

test("card tools share the metadata row height", async ({ page }) => {
  const card = await openFixtureCard(page);
  await expect(card.locator(".tool-chip--platform")).toHaveCount(0);
  const boxes = await chipBoxes(card.locator(".metadata-row > span, .metadata-row .tool-chip"));
  expect(boxes.some((box) => box.label === "Intune")).toBe(true);
  for (const row of rowsOf(boxes)) expectUniformRow(row);
});

test("job detail platform chips in one row share height and top offset", async ({ page }) => {
  const card = await openFixtureCard(page);
  const href = await card.locator("a.job-title-link").getAttribute("href");
  expect(href).toBe("/jobs/e2e-platform-chip-fixture");
  await page.goto(href!);
  const chips = page.locator(".job-context-card--stack .tool-chips").first();
  await chips.scrollIntoViewIfNeeded();
  const rows = rowsOf(await chipBoxes(chips.locator(".tool-chip--platform")));
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expectUniformRow(row);
});
