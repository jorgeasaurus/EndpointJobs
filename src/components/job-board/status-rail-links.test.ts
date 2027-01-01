import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readFileSync } from "node:fs";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { chromium } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { BoardMetrics } from "@/lib/board-page";
import { initialFilterState, filterReducer, type FilterState } from "./filter-model";
import { filterStateFromLocation } from "./filter-url";
import { CommandStatusRail } from "./status-rail";
import {
  boardStatFilterAction,
  boardStatFilterHref,
  type BoardStatFilter
} from "./status-rail-links";
import { defined } from "../../../scripts/audits/defined";
import { bundleHarness, nextLinkStub } from "../../../scripts/audits/harness-bundle";

const router = {
  bfcacheId: "audit",
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {}
};

const metrics: BoardMetrics = {
  mappedJobsCount: 2,
  remoteJobsCount: 3,
  salaryJobsCount: 1,
  leadershipJobsCount: 1,
  seniorityCounts: {
    Associate: 0,
    Mid: 2,
    Senior: 1,
    Staff: 0,
    Lead: 0,
    Manager: 1
  },
  topLocations: [
    { metroArea: "Austin, TX", count: 2 },
    { metroArea: "Seattle, WA", count: 1 }
  ],
  toolCounts: [
    { tool: "Intune", count: 2 },
    { tool: "Workspace ONE", count: 1 },
    { tool: "Kandji", count: 1 }
  ]
};

function assertHrefMapsToFilter(filters: FilterState, stat: BoardStatFilter, currentSearch = "") {
  const href = boardStatFilterHref(filters, stat, currentSearch);
  const url = new URL(href, "https://endpointjobs.dev");
  const parsed = filterStateFromLocation(url.pathname, url.searchParams);
  const expected = filterReducer(filters, boardStatFilterAction(filters, stat));

  assert.deepEqual(parsed, expected);
  return url;
}

test("stat links apply and clear the existing board filters", () => {
  const searching: FilterState = { ...initialFilterState, query: "jamf" };

  const salary = assertHrefMapsToFilter(initialFilterState, { type: "salary" });
  assert.equal(salary.pathname, "/board");
  assert.equal(salary.searchParams.get("salary"), "1");

  const salaryOff = assertHrefMapsToFilter(
    { ...initialFilterState, salaryOnly: true },
    { type: "salary" }
  );
  assert.equal(salaryOff.searchParams.get("salary"), null);

  const leadership = assertHrefMapsToFilter(searching, { type: "leadership" });
  assert.equal(leadership.searchParams.get("q"), "jamf");
  assert.equal(leadership.searchParams.get("leadership"), "1");

  const seniority = assertHrefMapsToFilter(searching, { type: "seniority", seniority: "Senior" });
  assert.equal(seniority.searchParams.get("seniority"), "Senior");
  assert.equal(seniority.searchParams.get("q"), "jamf");

  const seniorityOff = assertHrefMapsToFilter(
    { ...initialFilterState, seniority: "Senior" },
    { type: "seniority", seniority: "Senior" }
  );
  assert.equal(seniorityOff.searchParams.get("seniority"), null);

  const metro = assertHrefMapsToFilter(initialFilterState, { type: "metro", metroArea: "Austin, TX" });
  assert.equal(metro.searchParams.get("metroAreas"), "Austin, TX");

  const metroOff = assertHrefMapsToFilter(
    { ...initialFilterState, selectedMetroAreas: ["Austin, TX"] },
    { type: "metro", metroArea: "Austin, TX" }
  );
  assert.equal(metroOff.searchParams.get("metroAreas"), null);

  const addedMetro = assertHrefMapsToFilter(
    { ...initialFilterState, selectedMetroAreas: ["Austin, TX"] },
    { type: "metro", metroArea: "Seattle, WA" }
  );
  assert.equal(addedMetro.searchParams.get("metroAreas"), "Austin, TX|Seattle, WA");

  const tool = assertHrefMapsToFilter(searching, { type: "tool", tool: "Intune" });
  assert.equal(tool.pathname, "/intune");
  assert.equal(tool.searchParams.get("tools"), null);
  assert.equal(tool.searchParams.get("q"), "jamf");

  const workspace = assertHrefMapsToFilter(initialFilterState, { type: "tool", tool: "Workspace ONE" });
  assert.equal(workspace.pathname, "/workspace-one");

  const secondTool = assertHrefMapsToFilter(
    { ...initialFilterState, selectedTools: ["Intune"] },
    { type: "tool", tool: "Jamf" }
  );
  assert.equal(secondTool.pathname, "/board");
  assert.equal(secondTool.searchParams.get("tools"), "Intune,Jamf");

  const toolOff = assertHrefMapsToFilter(
    { ...initialFilterState, selectedTools: ["Intune"] },
    { type: "tool", tool: "Intune" }
  );
  assert.equal(toolOff.pathname, "/board");
  assert.equal(toolOff.search, "");

  const preserved = assertHrefMapsToFilter(
    initialFilterState,
    { type: "leadership" },
    "utm_source=test&remote=1"
  );
  assert.equal(preserved.searchParams.get("utm_source"), "test");
  assert.equal(preserved.searchParams.get("leadership"), "1");
  assert.equal(preserved.searchParams.get("remote"), null);
});

test("status rail links the filterable figures and leaves the others static", () => {
  const html = renderRail(initialFilterState);

  assert.match(html, /<div class="status-tile"><strong>2<\/strong><span>Mapped · 50%<\/span><\/div>/);
  assert.match(html, /<div class="status-tile"><strong>3<\/strong><span>Remote \/ hybrid · 75%<\/span><\/div>/);
  assert.equal(html.includes("Filter by Mapped"), false);
  assert.equal(html.includes("Filter by Remote / hybrid"), false);

  assert.match(html, /href="\/board\?salary=1"/);
  assert.match(html, /aria-label="Filter by Salary shown, 1 of 4 jobs"/);
  assert.match(html, /aria-label="Filter by Leadership, 1 of 4 jobs"/);
  assert.match(html, /href="\/board\?leadership=1"/);
  assert.match(html, /href="\/board\?seniority=Mid"/);
  assert.match(html, /href="\/board\?seniority=Senior"/);
  assert.match(html, /href="\/board\?seniority=Manager"/);
  assert.equal(html.includes("seniority=Associate"), false);
  assert.equal(html.includes(">Staff<"), false);
  assert.match(html, /href="\/board\?metroAreas=Austin%2C\+TX"/);
  assert.match(html, /aria-label="Filter by Austin, TX, 2 of 4 jobs"/);
  assert.match(html, /href="\/intune"/);
  assert.match(html, /href="\/workspace-one"/);
  assert.match(html, /aria-label="Filter by Kandji\/Iru, 1 of 4 jobs"/);

  const active = renderRail({ ...initialFilterState, seniority: "Senior", salaryOnly: true });
  assert.equal(active.match(/aria-current="true"/g)?.length, 2);
  assert.match(active, /aria-label="Remove Senior filter, 1 of 4 jobs"/);
  assert.match(active, /aria-label="Remove Salary shown filter, 1 of 4 jobs"/);
  assert.match(active, /href="\/board\?salary=1&amp;seniority=Mid"/);
});

test("the four totals come before the breakdowns, which are all in view", () => {
  const html = renderRail(initialFilterState);
  const [summary, ...sections] = html.split('<section class="status-breakdown"');

  assert.equal(summary?.match(/class="status-tile"/g)?.length, 4);
  assert.deepEqual(
    sections.map((section) => section.match(/class="status-breakdown-title"[^>]*>([^<]+)</)?.[1]),
    ["Seniority", "Top metros", "Jobs per tool"]
  );
  assert.equal(html.includes(' hidden=""'), false);
});

test("breakdown rows run from the largest count, which fills its row", () => {
  const seniorityCounts = { Associate: 5, Mid: 2, Senior: 10, Staff: 0, Lead: 0, Manager: 0 };
  const rows = rowsOf(renderRail(initialFilterState, { ...metrics, seniorityCounts, topLocations: [], toolCounts: [] }));
  assert.deepEqual(rows, [["Senior", "100%"], ["Associate", "50%"], ["Mid", "20%"]]);
});

test("a breakdown without rows is left out", () => {
  const html = renderRail(initialFilterState, { ...metrics, topLocations: [], toolCounts: [] });
  assert.match(html, />Seniority<\/div>/);
  assert.equal(html.includes("Top metros"), false);
  assert.equal(html.includes("Jobs per tool"), false);
});

test("a long tool list is shortened to five rows and a button that counts the rest", () => {
  const tools = ["Intune", "PowerShell", "SCCM", "Autopilot", "Jamf", "Okta", "Tanium"] as const;
  const withTools = (count: number, filters = initialFilterState) => renderRail(filters, {
    ...metrics,
    seniorityCounts: { Associate: 0, Mid: 0, Senior: 0, Staff: 0, Lead: 0, Manager: 0 },
    topLocations: [],
    toolCounts: tools.slice(0, count).map((tool) => ({ tool, count: 1 }))
  });

  const seven = withTools(7);
  assert.equal(rowsOf(seven).length, 5);
  const [, attributes, label] = defined(seven.match(/<button\b([^>]*)>([^<]+)<\/button>/), "button");
  assert.equal(label, "Show 2 more tools");
  assert.match(defined(attributes, "attributes"), /type="button".*aria-expanded="false"/);
  const controlled = defined(attributes?.match(/aria-controls="([^"]+)"/)?.[1], "aria-controls");
  assert.ok(seven.includes(`<div class="status-rows" id="${controlled}"`));

  const six = withTools(6);
  assert.equal(rowsOf(six).length, 6);
  assert.equal(six.includes("<button"), false);

  const oktaApplied = withTools(7, { ...initialFilterState, selectedTools: ["Okta"] });
  assert.ok(rowsOf(oktaApplied).some(([label]) => label === "Okta"), "an applied filter stays in view");
});

test("stat links and the tool button expose a visible focus style", () => {
  const css = readFileSync(new URL("../../app/job-board.css", import.meta.url), "utf8");
  assert.match(
    css,
    /a\.status-tile:focus-visible,\s*a\.status-row:focus-visible,\s*\.status-more:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--lime\)/
  );
});

/** The label and bar width of each breakdown row. */
function rowsOf(html: string) {
  return [...html.matchAll(/class="status-row-fill" style="width:([^"]+)"><\/span><span>([^<]+)</g)]
    .map(([, width, label]) => [label, width]);
}

function renderRail(filters: FilterState, shownMetrics = metrics) {
  return renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(CommandStatusRail, {
        activeJobsCount: 4,
        filters,
        metrics: shownMetrics,
        onFilter() {},
        visibleJobsCount: 4
      })
    )
  );
}

// An in-app link to /board keeps the filtered results until the next filter change, so its stat links stay too.
test("stat links follow filter changes, not a router navigation under the board", { timeout: 60_000 }, async (t) => {
  const page = await openHarness(t);
  const salaryLink = page.getByRole("link", { name: /Salary shown/ });
  const filtered = "/board?q=intune&page=2&salary=1";
  assert.deepEqual(paramsOf(await salaryLink.getAttribute("href")), paramsOf(filtered));

  await page.getByRole("button", { name: "Navigate to /board" }).click();
  await page.waitForFunction(() => window.location.search === "");
  await page.waitForTimeout(200);
  assert.deepEqual(paramsOf(await salaryLink.getAttribute("href")), paramsOf(filtered));

  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
  await page.waitForFunction(() => !document.querySelector('a[href*="page=2"]'));
});

test("the tool button shows every tool, then shortens the list again", { timeout: 60_000 }, async (t) => {
  const page = await openHarness(t);
  const tools = page.getByRole("region", { name: "Jobs per tool" });
  assert.equal(await tools.getByRole("link").count(), 5);

  await tools.getByRole("button", { name: "Show 3 more tools", expanded: false }).press("Enter");
  const fewer = tools.getByRole("button", { name: "Show fewer tools", expanded: true });
  await fewer.waitFor();
  assert.equal(await tools.getByRole("link").count(), 8);

  await fewer.press("Enter");
  await tools.getByRole("button", { name: "Show 3 more tools", expanded: false }).waitFor();
  assert.equal(await tools.getByRole("link").count(), 5);
});

test("a tool from the end of the list stays in view while applied, and keeps the focus when cleared", { timeout: 60_000 }, async (t) => {
  const page = await openHarness(t);
  const tools = page.getByRole("region", { name: "Jobs per tool" });
  await tools.getByRole("button", { name: "Show 3 more tools" }).click();
  await tools.getByRole("link", { name: /^Filter by Tanium,/ }).click();
  await tools.getByRole("button", { name: "Show fewer tools" }).click();
  await tools.getByRole("button", { name: "Show 2 more tools", expanded: false }).waitFor();

  await tools.getByRole("link", { name: /^Remove Tanium filter,/ }).press("Enter");
  const cleared = tools.getByRole("link", { name: /^Filter by Tanium,/ });
  await cleared.waitFor();
  assert.equal(await cleared.evaluate((link) => link === document.activeElement), true);
});

async function openHarness(t: TestContext) {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: "chrome" }) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("http://harness.test/**", (route) => (
    route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' })
  ));
  await page.goto("http://harness.test/board?q=intune&page=2");
  const fixtures = new URL("../../../scripts/audits/fixtures/", import.meta.url);
  await page.addScriptTag({
    content: await bundleHarness(new URL("status-rail-harness.tsx", fixtures), {
      "next/link": nextLinkStub,
      "next/navigation": new URL("stubs/next-navigation.ts", fixtures)
    })
  });
  await page.getByRole("complementary", { name: "Search coverage status" }).waitFor();
  return page;
}

function paramsOf(href: string | null) {
  return [...new URL(href ?? "", "http://harness.test").searchParams].sort();
}
