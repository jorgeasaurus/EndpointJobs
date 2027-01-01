import assert from "node:assert/strict";
import test from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";

import { bundleHarness } from "../../../scripts/audits/harness-bundle";

const origin = "http://harness.test";
const signedInAccount = new URL("../../../scripts/audits/fixtures/stubs/signed-in-account.ts", import.meta.url);
const harness = bundleHarness(new URL("../../../scripts/audits/fixtures/account-board-harness.tsx", import.meta.url), {
  "@/components/auth/sign-in-session": signedInAccount,
  "@/lib/supabase/client": signedInAccount
});
const switchableAccount = new URL("../../../scripts/audits/fixtures/stubs/switchable-account.ts", import.meta.url);
const switchHarness = bundleHarness(
  new URL("../../../scripts/audits/fixtures/account-switch-harness.tsx", import.meta.url),
  { "@/components/auth/sign-in-session": switchableAccount, "@/lib/supabase/client": switchableAccount }
);
/** Outlasts the pause before preferences are saved. */
const pastSaveDelayMs = 700;

test("a filter change saves the preferences once and does not reload the account", { timeout: 60_000 }, async () => {
  await withBrowser(async (browser) => {
    const { page, bodies } = await openHarness(browser);
    const save = page.waitForRequest(`${origin}/api/account/preferences`, { timeout: 5_000 }).catch(() => null);
    await page.getByRole("button", { name: "Search Intune" }).click();
    assert.ok(await save, "the filter change was never saved");
    // Outlast another save delay, so a reload or a second save would have landed.
    await page.waitForTimeout(1_000);

    const reads = await page.evaluate(() => (window as Window & { accountReads?: string[] }).accountReads);
    assert.deepEqual(reads, ["user_preferences", "job_views", "saved_jobs"], "the filter change reloaded the account");
    const saves = bodies("/api/account/preferences");
    assert.equal(saves.length, 1);
    assert.equal(saves[0]?.q, "Intune");
  });
});

test("an opened job records one view through the views route", { timeout: 60_000 }, async () => {
  await withBrowser(async (browser) => {
    const { page, bodies } = await openHarness(browser);
    await page.waitForTimeout(500);
    assert.deepEqual(bodies("/api/account/views"), [{ jobId: "job-3" }]);
  });
});

test("a signed-out visitor cannot mark a job as saved", { timeout: 60_000 }, async () => {
  await withBrowser(async (browser) => {
    const { page, requests } = await openSwitchHarness(browser);
    const afterToggles = await page.evaluate(() => {
      window.account.toggleBoardJob("job-9");
      window.account.toggleOpenJob();
      return window.account.read();
    });
    assert.deepEqual(afterToggles, emptyAccount);
    assert.deepEqual(requests, []);
  });
});

test("signing out in place clears the account and stores nothing", { timeout: 60_000 }, async () => {
  await withBrowser(async (browser) => {
    const { page, requests } = await openSwitchHarness(browser);
    await signInAsFirstUser(page);
    const signedOut = await page.evaluate(() => {
      window.account.search("Jamf");
      window.account.signOut();
      return window.account.read();
    });
    assert.deepEqual(signedOut, emptyAccount);
    await page.waitForTimeout(pastSaveDelayMs);
    assert.deepEqual(requests, []);
  });
});

test("a second account starts empty and never receives the first one's view", { timeout: 60_000 }, async () => {
  await withBrowser(async (browser) => {
    const { page, requests } = await openSwitchHarness(browser);
    await signInAsFirstUser(page);
    const switched = await page.evaluate(() => {
      window.release = window.account.holdAccountReads();
      window.account.signIn("user-b");
      return window.account.read();
    });
    assert.deepEqual(switched, emptyAccount);
    await page.evaluate(() => window.account.search("Jamf"));
    await page.waitForTimeout(pastSaveDelayMs);
    assert.deepEqual(requests, [], "a view was saved before the second account loaded");

    await page.evaluate(() => window.release());
    await page.waitForFunction(() => window.account.read().savedIds.includes("job-3"));
    assert.deepEqual(await page.evaluate(() => window.account.read()), { ...emptyAccount, savedIds: ["job-3"] });
  });
});

test("opening another job does not show the previous job as saved", { timeout: 60_000 }, async () => {
  await withBrowser(async (browser) => {
    const { page } = await openSwitchHarness(browser);
    await signInAsFirstUser(page);
    const saved = await page.evaluate(() => {
      const before = window.account.read().jobSaved;
      window.account.openJob("job-3");
      return [before, window.account.read().jobSaved];
    });
    assert.deepEqual(saved, [true, false]);
  });
});

test("hiding viewed jobs on a shared link keeps the stored search until the visitor changes it", {
  timeout: 60_000
}, async () => {
  await withBrowser(async (browser) => {
    const { page, requests } = await openSwitchHarness(browser);
    await page.evaluate(() => {
      window.history.replaceState(null, "", "?q=Jamf");
      window.account.search("Jamf");
      window.account.signIn("user-with-search");
    });
    await page.waitForFunction(() => window.account.read().savedIds.includes("job-4"));

    await page.evaluate(() => window.account.toggleHideViewed());
    await page.waitForTimeout(pastSaveDelayMs);
    await page.evaluate(() => window.account.search("Defender"));
    await page.waitForTimeout(pastSaveDelayMs);
    assert.deepEqual(requests.map(({ body }) => [body.q, body.hideViewed]), [["Intune", true], ["Defender", true]]);
  });
});

type AccountView = {
  hideViewed: boolean;
  savedOnly: boolean;
  savedIds: string[];
  viewedIds: string[];
  jobSaved: boolean;
};

declare global {
  interface Window {
    account: {
      holdAccountReads: () => () => void;
      openJob: (jobId: string) => void;
      read: () => AccountView;
      search: (value: string) => void;
      signIn: (userId: string) => void;
      signOut: () => void;
      toggleBoardJob: (jobId: string) => void;
      toggleHideViewed: () => void;
      toggleOpenJob: () => void;
    };
    release: () => void;
  }
}

const emptyAccount: AccountView = {
  hideViewed: false,
  savedOnly: false,
  savedIds: [],
  viewedIds: [],
  jobSaved: false
};

async function signInAsFirstUser(page: Page) {
  await page.evaluate(() => window.account.signIn("user-a"));
  await page.waitForFunction(() => window.account.read().jobSaved);
  assert.deepEqual(await page.evaluate(() => window.account.read()), {
    hideViewed: true,
    savedOnly: true,
    savedIds: ["job-1"],
    viewedIds: ["job-2"],
    jobSaved: true
  });
}

async function openSwitchHarness(browser: Browser) {
  const { page, requests } = await openPage(browser);
  await page.addScriptTag({ content: await switchHarness });
  await page.waitForFunction(() => "account" in window);
  return { page, requests };
}

async function withBrowser(run: (browser: Browser) => Promise<void>) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
      : { channel: "chrome" })
  });
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}

async function openHarness(browser: Browser) {
  const { page, requests } = await openPage(browser);
  await page.addScriptTag({ content: await harness });
  await page.getByText("1 saved, 1 viewed").waitFor();
  const bodies = (path: string) => requests.filter((request) => request.path === path).map(({ body }) => body);
  return { page, bodies };
}

/** An empty page on a real origin, so the hooks' relative `/api/account/*` calls can be intercepted. */
async function openPage(browser: Browser) {
  const page = await browser.newPage();
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  await page.route(`${origin}/api/account/**`, async (route) => {
    requests.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    await route.fulfill({ json: {} });
  });
  const body = "<!doctype html><html><body><div id=\"root\"></div></body></html>";
  await page.route(`${origin}/board`, (route) => route.fulfill({ contentType: "text/html", body }));
  await page.goto(`${origin}/board`);
  return { page, requests };
}
