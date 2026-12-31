import assert from "node:assert/strict";
import test from "node:test";

import { dedupeJobs } from "../../src/lib/job-trust";
import { workdayRequisitionKey } from "../../src/lib/workday-requisition";
import type { Job } from "../../src/types/job";
import { selectFeedJobs } from "../job-refresh/job-selection";
import { makeJob } from "./shared";

const base = "https://assetmark.wd5.myworkdayjobs.com/AssetMark_Careers/job/Charlotte-NC/Product-Manager";

function posting(id: string, url: string, overrides: Partial<Job> = {}) {
  return makeJob({
    id,
    company: "AssetMark",
    title: "Product Manager",
    location: "Charlotte, NC",
    sourceUrl: url,
    applyUrl: url,
    ...overrides
  });
}

// The refresh and the board each collapse duplicates, so both must agree.
const dedupers: Array<[string, (jobs: Job[]) => Job[]]> = [
  ["dedupeJobs", (jobs) => dedupeJobs(jobs)],
  ["selectFeedJobs", (jobs) => selectFeedJobs(jobs)]
];

for (const [name, dedupe] of dedupers) {
  const ids = (jobs: Job[]) => dedupe(jobs).map((job) => job.id).sort();
  const first = posting("req-4118", `${base}_Req-004118`, { source: "Workday" });
  const second = posting("req-4119", `${base}_Req-004119`, { source: "Workday" });

  test(`${name} keeps different Workday requisitions with the same role details`, () => {
    assert.deepEqual(ids([first, second]), ["req-4118", "req-4119"]);
  });

  test(`${name} does not let a listing without a requisition join two requisitions`, () => {
    const copy = posting("copy", "https://aggregator.example/product-manager");
    for (const jobs of [[copy, first, second], [first, copy, second], [first, second, copy]]) {
      assert.equal(dedupe(jobs).length, 2);
    }
    assert.equal(dedupe([copy, first]).length, 1);
  });

  test(`${name} collapses repeat postings of one requisition`, () => {
    const repost = posting("repost", `${base}_Req-004118-1`);
    const applyLink = posting("apply-link", "https://aggregator.example/4118", {
      applyUrl: `${base}_Req-004118/apply?utm_source=google_jobs_apply`
    });
    assert.equal(dedupe([first, repost, applyLink]).length, 1);
  });

  test(`${name} still collapses matching roles without requisition IDs`, () => {
    assert.equal(dedupe([
      posting("a", "https://aggregator.example/a"),
      posting("b", "https://aggregator.example/b")
    ]).length, 1);
  });
}

test("Workday requisition keys read the tenant and ID", () => {
  const key = (url: string) => workdayRequisitionKey({ sourceUrl: url });

  assert.equal(key(`${base}_Req-004118`), "assetmark|req-004118");
  assert.equal(key(`${base}_R-12`), "assetmark|r-12");
  assert.equal(key(`${base}_R231713-1/apply/applyManually`), "assetmark|r231713");
  assert.equal(key(base), undefined);
  assert.equal(key("https://jobs.example.com/job/Product-Manager_Req-004118"), undefined);
  assert.equal(key("not a url"), undefined);
  // URL lowercases the host of http and https only.
  assert.equal(key("custom://ACME.MYWORKDAYJOBS.COM/Site_R1"), "acme|r1");
});

test("dedupeJobs keeps requisitions apart when they share an apply link", () => {
  const applyUrl = "https://careers.example.com/apply";
  const first = posting("req-4118", `${base}_Req-004118`, { applyUrl });
  const second = posting("req-4119", `${base}_Req-004119`, { applyUrl });
  const copy = posting("copy", "https://aggregator.example/pm", { applyUrl, location: "Charlotte" });

  assert.equal(dedupeJobs([first, second]).length, 2);
  assert.equal(dedupeJobs([copy, first, second]).length, 2);
});

test("dedupeJobs keeps requisitions apart when a copy matches one by role and one by link", () => {
  const applyUrl = "https://careers.example.com/apply/4119";
  const first = posting("req-4118", `${base}_Req-004118`);
  const second = posting("req-4119", `${base}_Req-004119`, { applyUrl });
  const copy = posting("copy", "https://aggregator.example/pm", { applyUrl });

  for (const jobs of [[copy, first, second], [first, copy, second], [first, second, copy]]) {
    assert.equal(dedupeJobs(jobs).length, 2);
  }
});
