import { expect, test } from "@playwright/test";

test("[BOARD-04] the heading names the tool behind the listed jobs, not a filter that failed to load", async ({ page }) => {
  await page.route("**/api/board?**", (route) => route.fulfill({ status: 500, body: "board failed" }));
  await page.goto("/intune?tools=Jamf");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator(".results-heading h1")).toContainText("Intune job");
});

test("[BOARD-04] a loaded multi-tool query returns to the general heading", async ({ page }) => {
  await page.goto("/intune?tools=Jamf");
  await expect(page.locator(".results-heading h1")).toContainText("endpoint opportunities");
});
