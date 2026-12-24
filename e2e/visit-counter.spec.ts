import { expect, test } from "@playwright/test";

test("[FEED-03] the footer counts one visit per browser session", async ({ page }) => {
  const methods: string[] = [];
  let total = 1203;
  await page.route("**/api/visits", async (route) => {
    const method = route.request().method();
    methods.push(method);
    if (method === "POST") total += 1;
    await route.fulfill({ json: { count: total } });
  });

  await page.goto("/privacy");
  const counter = page.locator(".site-footer .footer-visits");
  await expect(counter).toHaveText("1,204 visits");
  expect(methods).toEqual(["POST"]);

  await page.getByRole("link", { name: "Endpoint Jobs home" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(counter).toHaveText("1,204 visits");
  expect(methods).toEqual(["POST"]);

  await page.reload();
  await expect(counter).toHaveText("1,204 visits");
  expect(methods).toEqual(["POST", "GET"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("[FEED-03] the footer has no visit counter when no store is connected", async ({ page }) => {
  const response = page.waitForResponse("**/api/visits");
  await page.goto("/privacy");
  expect(await (await response).json()).toEqual({ count: null });
  await expect(page.locator(".site-footer")).toBeVisible();
  await expect(page.locator(".footer-visits")).toHaveCount(0);
});
