import assert from "node:assert/strict";
import test from "node:test";

import { toDescriptionBlocks } from "../../src/lib/job-description";
import { dedupeJobs } from "../../src/lib/job-trust";

import { makeJob } from "./shared";

test("20,000 copies of one listing collapse to one without slowing down with each copy", () => {
  const copies = Array.from({ length: 20_000 }, (_, index) => makeJob({
    id: `copy-${index}`,
    sourceUrl: `https://source-${index}.example/jobs/${index}`
  }));

  const start = performance.now();
  const kept = dedupeJobs(copies);
  const elapsed = performance.now() - start;

  assert.equal(kept.length, 1);
  // About 0.1 s. Walking the whole chain of merged copies for each one takes over 5 s.
  assert.ok(elapsed < 2_000, `took ${Math.round(elapsed)} ms`);
});

test("a description of 20,000 separate bullets becomes one list without rereading the list for each bullet", () => {
  const start = performance.now();
  const blocks = toDescriptionBlocks("- a\n\n".repeat(20_000));
  const elapsed = performance.now() - start;

  assert.deepEqual(blocks.map((block) => block.type), ["list"]);
  // About 0.01 s. Testing the whole list again for each bullet takes over 3 s.
  assert.ok(elapsed < 1_000, `took ${Math.round(elapsed)} ms`);
});
