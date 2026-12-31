import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";

import feedData from "../../src/data/jobs.json";
import { isExcludedJobSourceUrl } from "../../src/lib/job-exclusions";
import { queryJobs } from "../../src/lib/jobs-api";
import type { JobsFeed } from "../../src/types/job";

test("default and extra URLs are excluded, with or without tracking parameters", () => {
  const extra = ["https://example.com/closed-role?utm_source=test"];
  assert.equal(isExcludedJobSourceUrl("https://example.com/closed-role", extra), true);
  assert.equal(isExcludedJobSourceUrl("https://example.com/closed-role?utm_source=test", extra), true);
  assert.equal(isExcludedJobSourceUrl("https://example.com/closed-role"), false);
  assert.equal(isExcludedJobSourceUrl("https://www.adzuna.com/details/5763079616"), true);
  assert.equal(isExcludedJobSourceUrl("https://example.com/still-open"), false);
});

test("exclusion checks do not consume a single-use iterator before reading it", () => {
  function* extras() {
    yield "https://example.com/iterator-only";
  }

  const iterator = extras();
  assert.equal(isExcludedJobSourceUrl("https://example.com/iterator-only", iterator), true);
  assert.equal(isExcludedJobSourceUrl("https://example.com/set-only", new Set(["https://example.com/set-only"]).values()), true);
});

test("a list of extra URLs is read once for all the listings checked against it", () => {
  let reads = 0;
  const extra: Iterable<string> = {
    * [Symbol.iterator]() {
      reads += 1;
      yield "https://example.com/first";
      yield "https://example.com/second?utm_source=test";
    }
  };
  for (let index = 0; index < 50; index += 1) {
    assert.equal(isExcludedJobSourceUrl(`https://example.com/open/${index}`, extra), false);
    assert.equal(isExcludedJobSourceUrl("https://example.com/open"), false);
  }
  assert.equal(isExcludedJobSourceUrl("https://example.com/second", extra), true);
  assert.equal(reads, 1);

  const iterator = ["https://example.com/first", "https://example.com/second"].values();
  assert.equal(isExcludedJobSourceUrl("https://example.com/second", iterator), true);
  assert.equal(isExcludedJobSourceUrl("https://example.com/first", iterator), true);
});

test("querying the published feed stays cheap with the exclusion list", () => {
  const feed = feedData as JobsFeed;
  queryJobs(feed, new URLSearchParams());
  const started = performance.now();
  for (let index = 0; index < 20; index += 1) queryJobs(feed, new URLSearchParams("q=intune"));
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 2_000, `20 feed queries took ${elapsed.toFixed(0)}ms`);
});
