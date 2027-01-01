import assert from "node:assert/strict";
import test from "node:test";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import feedData from "@/data/jobs.json";
import { getActiveBoardFeed, queryBoardMap, queryBoardPage, type BoardListing } from "@/lib/board-page";
import { parsePublishedJobsFeed } from "@/lib/feed-snapshot";
import type { JobsFeed } from "@/types/job";
import { fixedAuditNow, makeJob } from "../../../scripts/audits/shared";
import { readBoardMap, readBoardPage } from "./board-payload";
import { initialFilterState } from "./filter-model";
import { JobCard } from "./job-card";
import { CommandStatusRail } from "./status-rail";

const feed = feedData as JobsFeed;
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const everyJob = wire(queryBoardPage(feed, initialFilterState, 1, { pageSize: feed.jobs.length })) as Record<string, unknown>;
const firstPage = { ...everyJob, jobs: (everyJob.jobs as unknown[]).slice(0, 1) };
const accepts = (read: (value: unknown) => unknown, value: unknown) => {
  try {
    read(value);
    return true;
  } catch {
    return false;
  }
};

test("every published listing and map pin passes unchanged", () => {
  assert.ok((everyJob.jobs as unknown[]).length > 1_000);
  assert.deepEqual(readBoardPage(everyJob), everyJob);
  const map = wire({ jobs: queryBoardMap(feed, initialFilterState) });
  assert.deepEqual(readBoardMap(map), map);
});

test("a payload with a null or missing part is refused", () => {
  assert.equal(accepts(readBoardPage, firstPage), true);
  for (const field of Object.keys(everyJob)) {
    assert.equal(accepts(readBoardPage, { ...firstPage, [field]: null }), false, `${field}: null`);
    assert.equal(accepts(readBoardPage, { ...firstPage, [field]: undefined }), false, `${field}: missing`);
  }
  assert.equal(accepts(readBoardPage, { ...firstPage, jobs: [{}] }), false);
  assert.equal(accepts(readBoardPage, { ...firstPage, metrics: {} }), false);
  assert.equal(accepts(readBoardMap, { jobs: [null] }), false);
  assert.equal(accepts(readBoardMap, null), false);
});

const salary = { min: 100_000, max: 120_000, currency: "USD", label: "$100k-$120k" };

// A deploy can add a value while a tab stays open, and the published feed is checked by its envelope only.
for (const [name, odd, shown] of [
  ["a new role family", { roleFamily: "Platform Reliability" }, "<span>Platform Reliability</span>"],
  ["a new seniority", { seniority: "Principal" }, "<span>Principal</span>"],
  ["a new workplace", { workplace: "Flexible" }, '<span class="workplace">Flexible</span>'],
  ["a new tool", { tools: ["Intune", "Tool of 2030"] }, 'aria-label="Tool: Tool of 2030"'],
  ["a new sponsorship status", { visaSponsorship: { status: "transfer-only", evidence: "Transfers" } }, "Transfers"],
  ["sponsorship without evidence", { visaSponsorship: { status: "available" } }, "Visa sponsorship: "],
  ["a new currency source", { salary: { ...salary, currencySource: "inferred" } }, "Salary $100k-$120k"],
  ["a null salary", { salary: null }, "Odd engineer"],
  ["a salary without amounts", { salary: { ...salary, min: null, max: null, label: "Competitive" } }, "Salary Competitive"],
  ["salary amounts as text", { salary: { ...salary, min: "100000", max: "120000" } }, "Salary $100k-$120k"],
  ["a tag that is a number", { tags: ["Full-time", 5] }, "Odd engineer"],
  ["a numeric post date", { postedAt: Date.parse("2026-06-26T12:00:00Z") }, ">Jun 26<"],
  ["no employment type", { employmentType: undefined }, "Odd engineer"]
] as const) {
  test(`${name} in the feed reaches the card`, () => {
    const listing = makeJob({ id: "odd", title: "Odd engineer", sourceUrl: "https://example.com/odd" });
    const odds = parsePublishedJobsFeed(JSON.stringify({ updatedAt: feed.updatedAt, jobs: [{ ...listing, ...odd }] }));
    assert.ok(odds);
    const answer = wire(queryBoardPage(getActiveBoardFeed(odds, fixedAuditNow), initialFilterState, 1));
    const page = readBoardPage(answer);
    assert.deepEqual(page, answer);
    assert.equal(page.jobs.length, 1);
    assert.ok(cardMarkup(page.jobs).includes(shown), `${shown} is missing from the card`);
  });
}

test("a map pin with an odd salary is kept", () => {
  const map = { jobs: [{ id: "odd", title: "Odd engineer", salary: { min: null, label: "Competitive" } }] };
  assert.deepEqual(readBoardMap(map), map);
});

test("the status rail shows a tool and a metro that only a newer deploy knows", () => {
  const { metrics } = readBoardPage({
    ...firstPage,
    metrics: {
      ...readBoardPage(firstPage).metrics,
      toolCounts: [{ tool: "Tool of 2030", count: 2 }],
      topLocations: [{ metroArea: "Atlantis, Sea", count: 2 }]
    }
  });
  const rail = { activeJobsCount: 2, filters: initialFilterState, metrics, onFilter() {}, visibleJobsCount: 2 };
  const markup = routedMarkup(createElement(CommandStatusRail, rail));
  assert.match(markup, /Filter by Tool of 2030, 2 of 2 jobs/);
  assert.match(markup, /Filter by Atlantis, Sea, 2 of 2 jobs/);
});

function cardMarkup(jobs: BoardListing[]) {
  return routedMarkup(jobs.map((job) => createElement(JobCard, {
    key: job.id, compareDisabled: false, isCompared: false, job, onToggleComparison() {}, query: ""
  })));
}

function routedMarkup(content: ReactNode) {
  const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router }, content));
}
