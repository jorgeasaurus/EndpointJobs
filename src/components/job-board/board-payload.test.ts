import assert from "node:assert/strict";
import test from "node:test";

import feedData from "@/data/jobs.json";
import { queryBoardMap, queryBoardPage } from "@/lib/board-page";
import type { JobsFeed } from "@/types/job";
import { readBoardMap, readBoardPage } from "./board-payload";
import { initialFilterState } from "./filter-model";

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

test("a tool from a newer deploy is left out instead of failing the page", () => {
  const { jobs, metrics } = readBoardPage(firstPage);
  const page = {
    ...firstPage,
    jobs: jobs.map((job) => ({ ...job, tools: ["Intune", "Tool of 2030"] })),
    metrics: { ...metrics, toolCounts: [{ tool: "Tool of 2030", count: 1 }, { tool: "Intune", count: 1 }] }
  };
  const parsed = readBoardPage(page);
  assert.deepEqual(parsed.jobs[0]?.tools, ["Intune"]);
  assert.deepEqual(parsed.metrics.toolCounts, [{ tool: "Intune", count: 1 }]);
});
