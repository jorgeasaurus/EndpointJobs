import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";

import { noAccount, type AccountSource } from "@/lib/auth/session";
import { queryBoardMap, queryBoardPage } from "@/lib/board-page";
import { bundleHarness, nextLinkStub } from "../../../scripts/audits/harness-bundle";
import { daysAgo, makeJob } from "../../../scripts/audits/shared";
import { initialFilterState } from "./filter-model";
import { filterStateFromSearchParams } from "./filter-url";

const origin = "http://harness.test";
const fixture = (path: string) => new URL(`../../../scripts/audits/fixtures/${path}`, import.meta.url);
const harness = bundleHarness(fixture("job-board-harness.tsx"), {
  "next/link": nextLinkStub,
  "next/navigation": fixture("stubs/next-navigation.ts"),
  "@/components/auth/sign-in-session": fixture("stubs/switchable-account.ts"),
  "@/components/job-board/job-map": fixture("stubs/job-map.tsx"),
  "@/lib/supabase/client": fixture("stubs/switchable-account.ts")
});

const names = ["Alpha", "Bravo", "Charlie", "Delta"];
const manyJobs = Array.from({ length: 41 }, (_, index) => {
  const id = `job-${String(index).padStart(2, "0")}`;
  return makeJob({
    id,
    title: `${names[index] ?? "Filler"} engineer ${index}`,
    company: `Company ${index}`,
    platforms: index < 4 ? ["macOS"] : ["Windows"],
    postedAt: daysAgo(index + 1),
    sourceUrl: `https://example.com/${id}`,
    applyUrl: `https://example.com/${id}/apply`
  });
});
const smallFeed = {
  updatedAt: "2026-10-27T00:00:00.000Z",
  source: { name: "Audit", url: "https://example.com/audit" },
  jobs: manyJobs.slice(0, 24)
};
const signedIn: AccountSource = {
  kind: "fixture",
  userId: "e2e-user",
  email: "fixture@example.com",
  fixture: { savedIds: [], viewedIds: [], hideViewed: false, savedOnly: false }
};

let browser: Browser;
before(async () => {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: "chrome" }) });
});
after(() => browser.close());

test("a filter shows loading again when it comes back, not its earlier outcome", { timeout: 60_000 }, async () => {
  const board = await openBoard();
  const macOS = board.page.locator(".quick-filters").getByRole("button", { name: "macOS", exact: true });
  await macOS.click();
  await board.waitForTotal(4);
  await macOS.click();
  await board.waitForTotal(24);

  board.api.hold = true;
  await macOS.click();
  await board.waitForRequests(2);
  assert.deepEqual(await board.resultsState(), { busy: "true", hint: "Loading results", alert: "" });
  await board.release();
  await board.waitForTotal(4);
  assert.deepEqual(await board.resultsState(), { busy: "false", hint: "", alert: "" });
});

test("a filter that failed drops its error while it loads again", { timeout: 60_000 }, async () => {
  const board = await openBoard();
  const macOS = board.page.locator(".quick-filters").getByRole("button", { name: "macOS", exact: true });
  board.api.failing = true;
  await macOS.click();
  await board.page.getByRole("button", { name: "Try again" }).waitFor();
  await macOS.click();
  await board.page.getByRole("button", { name: "Try again" }).waitFor({ state: "detached" });

  Object.assign(board.api, { failing: false, hold: true });
  await macOS.click();
  await board.waitForRequests(2);
  assert.deepEqual(await board.resultsState(), { busy: "true", hint: "Loading results", alert: "" });
});

test("returning to the last results before the next ones arrive shows loading", { timeout: 60_000 }, async () => {
  const board = await openBoard({ path: "/board?q=engineer" });
  await board.waitForRequests(1);
  await board.page.waitForFunction(() => document.querySelector("#open-roles")?.ariaBusy === "false");
  const macOS = board.page.locator(".quick-filters").getByRole("button", { name: "macOS", exact: true });
  board.api.hold = true;
  await macOS.click();
  await board.waitForRequests(2);
  await macOS.click();
  await board.waitForRequests(3);
  assert.deepEqual(await board.resultsState(), { busy: "true", hint: "Loading results", alert: "" });
});

test("saving a job refreshes filtered results and leaves the open map in place", { timeout: 60_000 }, async () => {
  const board = await openBoard({ account: signedIn, path: "/board?q=engineer" });
  await board.waitForRequests(1);
  await board.page.getByRole("button", { name: "Show map" }).click();
  await board.waitForRequests(2);
  await board.page.waitForFunction(() => window.mapStatuses.at(-1) === "ready");
  board.api.requests.length = 0;

  await board.page.locator("article.job-card .save-button").first().click();
  await board.waitForRequests(2);
  assert.deepEqual([...board.api.requests].sort(), ["/api/board/map?q=engineer", "/api/board?q=engineer"]);
  await board.page.waitForTimeout(300);
  assert.equal(board.api.requests.length, 2);
  assert.deepEqual(await board.page.evaluate(() => window.mapStatuses), ["idle", "loading", "ready"]);
});

test("Next stays within the saved jobs when unsaving one has just emptied the last page", { timeout: 60_000 }, async () => {
  const savedIds = manyJobs.map(({ id }) => id);
  const board = await openBoard({
    account: { ...signedIn, fixture: { ...signedIn.fixture, savedIds, savedOnly: true } },
    feed: { ...smallFeed, jobs: manyJobs }
  });
  await board.page.getByRole("button", { name: "Go to job page 3" }).click();
  await board.page.locator("article.job-card").nth(1).waitFor({ state: "detached" });

  board.api.hold = true;
  await board.page.locator("article.job-card .save-button").click();
  const before = board.api.requests.length;
  await board.page.getByRole("button", { name: "Go to next job page" }).click();
  await board.waitForRequests(before + 1);
  assert.match(board.api.requests.at(-1) ?? "", /[?&]page=2(?:&|$)/);
  await board.release();
});

test("after a retry the first page is requested, not taken from the server render", { timeout: 60_000 }, async () => {
  const board = await openBoard();
  board.api.failing = true;
  const search = board.page.locator("#job-search-input");
  await search.fill("alpha");
  const retry = board.page.getByRole("button", { name: "Try again" });
  await retry.waitFor();
  board.api.failing = false;
  await retry.click();
  await board.waitForTotal(1);
  board.api.requests.length = 0;

  await search.fill("");
  await board.waitForTotal(24);
  assert.deepEqual(board.api.requests, ["/api/board"]);
});

test("compared jobs show the newest details seen, even after they leave the list", { timeout: 60_000 }, async () => {
  const board = await openBoard();
  await board.page.locator(".compare-button").nth(0).click();
  await board.page.locator(".compare-button").nth(1).click();
  assert.deepEqual(await board.comparedTitles(), ["Alpha engineer 0", "Bravo engineer 1"]);

  board.api.titleSuffix = " (updated)";
  const search = board.page.locator("#job-search-input");
  await search.fill("alpha");
  await board.waitForTotal(1);
  assert.deepEqual(await board.comparedTitles(), ["Alpha engineer 0 (updated)", "Bravo engineer 1"]);
  await search.fill("charlie");
  await board.waitForTotal(1);
  await board.page.getByRole("heading", { name: "Charlie engineer 2 (updated)" }).waitFor();
  assert.deepEqual(await board.comparedTitles(), ["Alpha engineer 0 (updated)", "Bravo engineer 1"]);
});

test("comparing several jobs in one task keeps every one of them", { timeout: 60_000 }, async () => {
  const board = await openBoard();
  await board.page.evaluate(() => {
    for (const button of [...document.querySelectorAll<HTMLElement>(".compare-button")].slice(0, 3)) button.click();
  });
  await board.page.locator(".comparison-job-heading").first().waitFor();
  assert.deepEqual(await board.comparedTitles(), ["Alpha engineer 0", "Bravo engineer 1", "Charlie engineer 2"]);
});

test("typing waits 200ms once, then the page and the map ask with the same filters", { timeout: 60_000 }, async () => {
  const board = await openBoard({ clock: true });
  await board.page.getByRole("button", { name: "Show map" }).click();
  await board.waitForRequests(1);
  board.api.requests.length = 0;

  await board.page.locator("#job-search-input").fill("alpha");
  await board.page.clock.runFor(199);
  await board.page.waitForTimeout(200);
  assert.deepEqual(board.api.requests, [], "a request left before the typing pause ended");
  await board.page.clock.runFor(1);
  // The page's clock is stopped, so a second timer in front of either request would hold it back for good.
  await board.waitForRequests(2);
  assert.deepEqual([...board.api.requests].sort(), ["/api/board/map?q=alpha", "/api/board?q=alpha"]);
});

test("typing keeps the current page until the pause, then opens on page 1", { timeout: 60_000 }, async () => {
  const board = await openBoard();
  await board.page.getByRole("button", { name: "Go to job page 2", exact: true }).click();
  await board.waitForRequests(1);
  await board.page.locator("#job-search-input").pressSequentially("alpha");
  await board.waitForTotal(1);
  assert.deepEqual(board.api.requests, ["/api/board?page=2", "/api/board?q=alpha"]);
});

declare global {
  interface Window {
    /** Every status the map was given, in order. */
    mapStatuses: string[];
  }
}

type BoardApi = {
  failing: boolean;
  held: (() => void)[];
  hold: boolean;
  requests: string[];
  titleSuffix: string;
};

/** The real board on a real origin, with `/api/board` answered from the same feed as the first page. */
async function openBoard({
  account = noAccount,
  clock = false,
  feed = smallFeed,
  path = "/board"
}: { account?: AccountSource; clock?: boolean; feed?: typeof smallFeed; path?: string } = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const api: BoardApi = { failing: false, held: [], hold: false, requests: [], titleSuffix: "" };
  const data = { initialPage: queryBoardPage(feed, initialFilterState, 1), session: { configured: true, account } };
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  const html = `<script type="application/json" id="board-page">${json}</script><div id="root"></div>`;

  await page.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/board") {
      return route.fulfill({ contentType: "text/html", body: `<!doctype html><html><body>${html}</body></html>` });
    }
    if (!url.pathname.startsWith("/api/board")) return route.fulfill({ json: {} });
    api.requests.push(`${url.pathname}${url.search}`);
    if (api.hold) await new Promise<void>((resolve) => api.held.push(resolve));
    if (api.failing) return route.fulfill({ status: 500, body: "failed" });
    const filters = filterStateFromSearchParams(url.searchParams);
    if (url.pathname.endsWith("/map")) return route.fulfill({ json: { jobs: queryBoardMap(feed, filters) } });
    const results = queryBoardPage(feed, filters, Number(url.searchParams.get("page") ?? 1));
    const listed = results.jobs.map((job) => ({ ...job, title: `${job.title}${api.titleSuffix}` }));
    return route.fulfill({ json: { ...results, jobs: listed } });
  });
  await page.goto(`${origin}${path}`);
  if (clock) {
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 60_000);
  }
  await page.addScriptTag({ content: await harness });
  if (clock) await page.clock.runFor(1_000);
  await page.locator("#open-roles").waitFor();

  return {
    api,
    page,
    comparedTitles: () => page.locator(".comparison-job-heading strong").allTextContents(),
    async release() {
      api.hold = false;
      for (const answer of api.held.splice(0)) answer();
    },
    resultsState: () => resultsState(page),
    async waitForRequests(count: number) {
      const deadline = Date.now() + 5_000;
      while (api.requests.length < count && Date.now() < deadline) await page.waitForTimeout(20);
      assert.ok(api.requests.length >= count, `expected ${count} requests, saw ${JSON.stringify(api.requests)}`);
    },
    waitForTotal: (total: number) =>
      page.locator(".results-heading h1 .sr-only").filter({ hasText: new RegExp(`^${total}\\s*$`) }).waitFor()
  };
}

function resultsState(page: Page) {
  return page.evaluate(() => {
    const section = document.querySelector("#open-roles");
    return {
      busy: section?.getAttribute("aria-busy"),
      hint: section?.querySelector(":scope > .sr-only")?.textContent ?? "",
      alert: section?.querySelector(".board-query-error")?.textContent ?? ""
    };
  });
}
