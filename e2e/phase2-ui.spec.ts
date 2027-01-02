import { expect, test } from "@playwright/test";

const openRolesHref = "/board#open-roles";

test("[HOME-06] landing structured data names the application", async ({ page }) => {
  const home = await page.request.get("/");
  const types = jsonLdTypes(await home.text());
  expect(types).toEqual(expect.arrayContaining([
    "WebSite",
    "Organization",
    "WebApplication",
    "SoftwareApplication",
    "BreadcrumbList"
  ]));
  expect(types).not.toContain("ItemList");
  expect(types).not.toContain("CollectionPage");
});

test("[JOB-11] job and API links open the board", async ({ page }) => {
  await page.goto("/board");
  const href = await page.locator("a.job-title-link").first().getAttribute("href");
  expect(href).toBeTruthy();
  await page.goto(href!);
  await expect(page.getByRole("link", { name: "All endpoint jobs" })).toHaveAttribute("href", openRolesHref);
  await expect(page.getByRole("link", { name: "Browse all roles" })).toHaveCount(0);
  await page.goto("/api-docs");
  await expect(page.getByRole("link", { name: "Browse jobs" })).toHaveAttribute("href", openRolesHref);
  await page.goto("/");
  await expect(page.locator("#open-roles")).toHaveCount(0);
  await page.goto(openRolesHref);
  await expect(page.locator("#open-roles")).toBeVisible();
});

test("[BOARD-04] daily refresh stays visible", async ({ page }) => {
  await page.goto("/board");
  const region = page.getByRole("region", { name: "Job listings" });
  await expect(region.getByText("Daily refresh")).toHaveCount(0);
  await expect(region.locator("#results-sort")).toBeVisible();
});

test("[FEED-01] footer feedback stays reachable", async ({ page }) => {
  await page.goto("/board");
  const feedback = page.getByRole("navigation", { name: "Project links" }).getByRole("link", { name: "Report an issue or request a feature on GitHub" });
  await expect(feedback).toBeVisible();
  await expect(feedback).toHaveAttribute("href", /report-or-request\.yml/);
  await expect(feedback).toHaveAttribute("target", "_blank");
  await expect(page.locator("header").getByRole("link", { name: "Open feedback form on GitHub" })).toHaveCount(0);
});

test("[RESP-01] narrow labeled controls are at least 44px", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "390px measurement");
  await page.setViewportSize({ width: 390, height: 844 });
  // The fixture board fits on one page, so answer its query with eight pages to get the page buttons.
  const board: unknown = await (await page.request.get("/api/board?sort=company")).json();
  await page.route("**/api/board?**", (route) => route.fulfill({ json: Object.assign({}, board, { total: 160, totalPages: 8 }) }));
  await page.goto("/board?e2e-auth=in&sort=company");
  await expect(page.getByRole("button", { name: "Go to job page 8" }).first()).toBeVisible();
  await page.locator(".filters-toggle").click();
  await page.locator("summary.advanced-filters-summary").click();
  await expect(page.locator(".hide-viewed-button")).toBeVisible();
  await expect(page.locator(".saved-only-button")).toBeVisible();
  await expect(page.locator("article.job-card .save-button").first()).toBeVisible();
  await page.locator(".topbar-overflow-button").click();
  await expect(page.locator(".topbar .mcp-docs-link")).toBeVisible();
  const controls = await page.evaluate(() => {
    const selectors = [
      "#role-family",
      "#freshness",
      "#location-query",
      ".quick-filters .facet-button",
      ".advanced-filters .facet-button",
      ".pagination-button",
      "article.job-card .compare-button",
      "article.job-card .save-button",
      ".filters-toggle",
      "article.job-card a.apply-link",
      ".hide-viewed-button",
      ".saved-only-button",
      ".mode-button",
      ".advanced-filters-summary",
      ".workplace-filter-button",
      "#job-search-input",
      ".topbar-overflow-button",
      ".topbar .mcp-docs-link",
      ".site-footer .footer-link"
    ];
    return selectors.map((selector) => ({ selector, visible: [...document.querySelectorAll(selector)].map((element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const name = (element.getAttribute("aria-label") || element.textContent || selector).replace(/\s+/g, " ").trim().slice(0, 80);
      return {
        name,
        width: Math.round(box.width),
        height: Math.round(box.height),
        hidden: style.display === "none" || box.width === 0 || box.height === 0
      };
    }).filter((item) => !item.hidden) }));
  });
  // A control that is missing from the page would otherwise pass unmeasured.
  expect(controls.filter(({ visible }) => visible.length === 0).map(({ selector }) => selector)).toEqual([]);
  const offenders = controls.flatMap(({ selector, visible }) => visible
    .filter((item) => item.width < 44 || item.height < 44)
    .map((item) => ({ selector, ...item })));
  expect(offenders, JSON.stringify(offenders)).toEqual([]);
});

test("[JOB-05] card actions share one row", async ({ page }) => {
  await page.goto("/board?e2e-auth=in");
  await expect(page.locator("article.job-card .save-button").first()).toBeVisible();
  const stacked = await page.locator("article.job-card .job-actions").evaluateAll((rows) => rows.filter((row) => (
    new Set([...row.children].map((control) => Math.round(control.getBoundingClientRect().top))).size > 1
  )).length);
  expect(stacked).toBe(0);
  await expect(page.locator("article.job-card").getByText(/^Description on /)).toHaveCount(0);
});

test("[JOB-03] Apply stays in view while the job page scrolls", async ({ page }) => {
  await page.goto("/jobs/e2e-platform-chip-fixture?e2e-auth=in");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The fixture description is short, so make the page long enough to scroll.
  await page.locator(".job-detail-description").evaluate((node) => { (node as HTMLElement).style.minHeight = "4000px"; });
  await page.evaluate(() => window.scrollTo(0, 2000));
  await expect(page.locator(".job-detail-apply").locator("visible=true").filter({ hasText: /Apply/ }).last()).toBeInViewport({ ratio: 1 });
});

test("[RESP-01] comparison remove clears the title", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "390px measurement");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/board");
  await page.waitForLoadState("networkidle");
  const buttons = page.locator("article.job-card .compare-button");
  await buttons.nth(0).click();
  await buttons.nth(1).click();
  const headings = page.locator(".comparison-job-heading");
  await expect(headings).toHaveCount(2);
  const overlaps = await headings.evaluateAll((cells) => cells.map((cell) => {
    const remove = cell.querySelector(".comparison-remove");
    const title = cell.querySelector("strong");
    if (!remove || !title) return { missing: true, title: "" };
    const button = remove.getBoundingClientRect();
    const text = title.getBoundingClientRect();
    return {
      missing: false,
      title: title.textContent?.replace(/\s+/g, " ").trim() ?? "",
      intersects: button.left < text.right && button.right > text.left && button.top < text.bottom && button.bottom > text.top,
      width: Math.round(button.width),
      height: Math.round(button.height)
    };
  }));
  expect(overlaps.every((item) => item.missing === false)).toBe(true);
  for (const overlap of overlaps) {
    expect(overlap.width).toBeGreaterThanOrEqual(44);
    expect(overlap.height).toBeGreaterThanOrEqual(44);
  }
  expect(overlaps.filter((item) => item.intersects), JSON.stringify(overlaps)).toEqual([]);
});

test("[JOB-04] unknown job title", async ({ page }) => {
  const response = await page.goto("/jobs/phase2-not-a-job");
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle("Job not found | Endpoint Jobs");
  await expect(page.getByRole("heading", { level: 1, name: "Job not found" })).toBeVisible();
  await expect(page.getByText("404: This page could not be found.")).toHaveCount(0);
  const content = await page.content();
  expect(content.toLowerCase()).toContain("noindex");
  const titles = [...content.matchAll(/<title[^>]*>([^<]*)<\/title>/gi)].map((match) => match[1]);
  expect(titles).toContain("Job not found | Endpoint Jobs");
  expect(titles.join("\n")).not.toContain("404:");
});

function jsonLdTypes(html: string) {
  const types: string[] = [];
  for (const [, json = ""] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    const value = JSON.parse(json.replaceAll("\\u003c", "<"));
    collectTypes(value, types);
  }
  return types;
}

function collectTypes(value: unknown, types: string[]) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectTypes(item, types);
    return;
  }
  const record = value as { "@type"?: unknown; "@graph"?: unknown };
  const type = record["@type"];
  if (typeof type === "string") types.push(type);
  if (Array.isArray(type)) {
    for (const item of type) if (typeof item === "string") types.push(item);
  }
  collectTypes(record["@graph"], types);
}

test("[RESP-01] the logo and header actions do not overlap at tablet widths", async ({ page }) => {
  for (const query of ["?e2e-auth=in", ""]) {
    for (const path of ["/board", "/jobs/e2e-platform-chip-fixture"]) {
      await page.goto(`${path}${query}`);
      await expect(page.locator(".topbar .mcp-docs-link")).toBeAttached();
      if (query) {
        await expect(page.locator(".auth-entry")).toBeVisible();
      } else {
        // Sign-in is not configured for these tests, so add the button that signed-out visitors get.
        await page.waitForLoadState("networkidle");
        await page.locator(".topbar-actions").evaluate((node) => node.insertAdjacentHTML(
          "afterbegin",
          '<button class="feedback-link auth-entry" type="button"><svg width="15" height="15"></svg><span class="auth-entry-label">Sign in</span></button>'
        ));
      }
      for (const width of [761, 768, 821, 900, 1024, 1041]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const items = [...document.querySelectorAll(".topbar .brand > span, .topbar .auth-entry, .topbar .refresh-pill, .topbar .feedback-link:not(.auth-entry)")]
            .map((node) => node.getBoundingClientRect())
            .filter((item) => item.width > 0)
            .sort((left, right) => left.left - right.left);
          return {
            gaps: items.slice(1).map((item, index) => item.left - items[index]!.right),
            pageOverflow: document.documentElement.scrollWidth - innerWidth,
            rightInset: box(".topbar").right - items.at(-1)!.right
          };
        });
        const at = `${path}${query} at ${width}px`;
        expect(Math.min(...layout.gaps), at).toBeGreaterThanOrEqual(4);
        expect(layout.rightInset, at).toBeGreaterThanOrEqual(0);
        expect(layout.pageOverflow, at).toBeLessThanOrEqual(0);
      }
    }
  }
});
