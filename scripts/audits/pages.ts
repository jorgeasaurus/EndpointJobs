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

let snapshotCount = 0;

export function renderPage(page: ReactNode) {
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: auditAppRouter }, page));
}

/** Runs `action` as if `jobs` were the published feed at the audit's fixed time. */
export async function withPublishedJobs(jobs: Job[], action: () => Promise<void>) {
  // The app imports the same object, so editing it here changes what the pages read. Pages prepare a
  // snapshot once per update time, so each set of jobs needs its own, as a real publish has.
  const { jobs: published, updatedAt } = feed;
  const original = published.splice(0, published.length, ...jobs);
  feed.updatedAt = new Date(fixedAuditNow.getTime() - (snapshotCount += 1)).toISOString();
  mock.timers.enable({ apis: ["Date"], now: fixedAuditNow });
  try {
    await action();
  } finally {
    published.splice(0, published.length, ...original);
    feed.updatedAt = updatedAt;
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
