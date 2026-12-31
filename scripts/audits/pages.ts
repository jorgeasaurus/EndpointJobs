import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { mock } from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Job } from "../../src/types/job";
import { feed, fixedAuditNow } from "./shared";

const auditAppRouter = {
  bfcacheId: "audit",
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {}
};

export function renderPage(page: ReactNode) {
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: auditAppRouter }, page));
}

/** Runs `action` as if `jobs` were the published feed at the audit's fixed time. */
export async function withPublishedJobs(jobs: Job[], action: () => Promise<void>) {
  // The app imports the same array, so replacing its jobs here changes what the pages read.
  const published = feed.jobs;
  const original = published.splice(0, published.length, ...jobs);
  mock.timers.enable({ apis: ["Date"], now: fixedAuditNow });
  try {
    await action();
  } finally {
    published.splice(0, published.length, ...original);
    mock.timers.reset();
  }
}

/** The message Next throws for `notFound()` or a redirect. */
export async function navigationError(page: Promise<unknown>) {
  try {
    await page;
    return "rendered";
  } catch (error) {
    return error instanceof Error && "digest" in error ? String(error.digest) : String(error);
  }
}
