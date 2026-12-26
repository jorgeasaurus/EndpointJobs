import { expect, test } from "@playwright/test";

test("[NAV-01] the MCP guide is in the header and API docs are in the footer", async ({ page }, info) => {
  await page.goto("/board");
  const header = page.locator("header");
  const footer = page.getByRole("navigation", { name: "Project links" });
  await expect(footer.getByRole("link", { name: "Open API documentation" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Open API documentation" })).toHaveCount(0);

  const guide = header.getByRole("link", { name: "MCP guide" });
  if (info.project.name === "mobile") {
    const more = page.getByRole("button", { name: "More links" });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(guide).toBeVisible();
    const box = await guide.boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  }
  await guide.click();
  await expect(page).toHaveURL(/\/mcp$/);
});
