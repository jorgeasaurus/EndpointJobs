import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { chromium } from "@playwright/test";

import { bundleHarness } from "./harness-bundle";

async function openCounter(t: TestContext, blocksStorage: boolean) {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: "chrome" }) });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("http://harness.test/**", (route) => (
    route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div>' })
  ));
  await page.goto("http://harness.test/");
  await page.addScriptTag({ content: `
    window.methods = [];
    window.fetch = (url, init) => new Promise((resolve) => {
      window.methods.push(init.method);
      window.answerVisits = () => resolve({ ok: true, json: async () => ({ count: 1234 }) });
    });
    if (${blocksStorage}) Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error("blocked"); };
  ` });
  await page.addScriptTag({ content: await bundleHarness(new URL("./fixtures/visit-counter-harness.tsx", import.meta.url), {}) });
  await page.waitForFunction("window.methods.length === 1");
  return page;
}

test("a visit is counted and shown when the browser refuses storage reads", { timeout: 60_000 }, async (t) => {
  const page = await openCounter(t, true);
  await page.evaluate("window.answerVisits()");
  await page.getByText("1,234 visits").waitFor({ timeout: 5_000 });
  assert.deepEqual(await page.evaluate("window.methods"), ["POST"]);
});

test("a footer that mounts while the count arrives shows it", { timeout: 60_000 }, async (t) => {
  const page = await openCounter(t, false);
  await page.evaluate("window.mountSecondCounter()");
  await page.locator("#first").getByText("1,234 visits").waitFor({ timeout: 5_000 });
  await page.locator("#second").getByText("1,234 visits").waitFor({ timeout: 5_000 });
  assert.deepEqual(await page.evaluate("window.methods"), ["POST"]);
});
