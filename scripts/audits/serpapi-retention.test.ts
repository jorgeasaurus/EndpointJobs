import assert from "node:assert/strict";
import test from "node:test";

import {
  getValidatedPreviousSourceJobs,
  mergeRetainedSerpApiJobs
} from "../job-refresh/retained-jobs";
import { serpApiJobSourceName } from "../../src/lib/job-sources";
import type { Job, JobsFeed } from "../../src/types/job";

test("refresh retains SerpAPI jobs with at least an hour left, without changing their timestamps", () => {
  const now = new Date("2026-07-16T12:00:00.000Z");
  const current = makeJob({
    id: "rediscovered",
    fetchedAt: now.toISOString(),
    sourceUrl: "https://example.com/jobs/rediscovered"
  });
  const jobs = mergeRetainedSerpApiJobs([
    current
  ], [
    makeJob({
      id: "rediscovered",
      fetchedAt: "2026-07-15T12:00:00.000Z",
      sourceUrl: "https://example.com/jobs/rediscovered"
    }),
    makeJob({
      id: "carried",
      fetchedAt: "2026-07-09T13:00:00.000Z",
      sourceUrl: "https://example.com/jobs/carried"
    }),
    makeJob({
      id: "expires-during-refresh",
      fetchedAt: "2026-07-09T12:59:59.999Z",
      sourceUrl: "https://example.com/jobs/expires-during-refresh"
    }),
    makeJob({
      id: "invalid-date",
      fetchedAt: "not-a-date",
      sourceUrl: "https://example.com/jobs/invalid-date"
    }),
    makeJob({
      id: "other-source",
      fetchedAt: "2026-07-15T12:00:00.000Z",
      source: "Adzuna",
      sourceUrl: "https://example.com/jobs/other-source"
    })
  ], now);

  assert.deepEqual(jobs.map((job) => job.id), ["rediscovered", "carried"]);
  assert.equal(jobs[0], current);
  assert.equal(jobs[1]?.fetchedAt, "2026-07-09T13:00:00.000Z");
});

test("retention validation ignores invalid jobs from unrelated providers", () => {
  const serpApiJob = makeJob({ id: "retained" });
  const previousJobs = getValidatedPreviousSourceJobs({
    updatedAt: "2026-07-16T12:00:00.000Z",
    source: { name: "Previous feed", url: "https://example.com/feed" },
    jobs: [
      serpApiJob,
      makeJob({
        id: "invalid-adzuna",
        source: "Adzuna",
        description: "Provider snippet that is invalid for Adzuna",
        sourceUrl: "https://example.com/jobs/invalid-adzuna"
      })
    ]
  }, serpApiJobSourceName);

  assert.deepEqual(previousJobs, [serpApiJob]);
});

test("retention validation rejects a job whose source URL is not text", () => {
  const feed: JobsFeed = {
    updatedAt: "2026-07-16T12:00:00.000Z",
    source: { name: "Previous feed", url: "https://example.com/feed" },
    jobs: [Object.assign(makeJob(), { sourceUrl: 5 })]
  };
  assert.throws(() => getValidatedPreviousSourceJobs(feed, serpApiJobSourceName), /serpapi-job has a malformed sourceUrl/);
});

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "serpapi-job",
    title: "Endpoint Engineer",
    company: "Example Company",
    location: "Remote",
    workplace: "Remote",
    postedAt: "2026-07-08T12:00:00.000Z",
    fetchedAt: "2026-07-10T12:00:00.000Z",
    staleAfter: "2026-08-20T12:00:00.000Z",
    source: serpApiJobSourceName,
    sourceUrl: "https://example.com/jobs/serpapi-job",
    applyUrl: "https://example.com/jobs/serpapi-job",
    attributionLabel: "Google Jobs via SerpAPI",
    termsProfile: "partner-terms",
    summary: "Manage Microsoft Intune and Windows endpoints.",
    tags: ["Endpoint", "Intune"],
    matchReasons: ["Endpoint engineering"],
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Endpoint Engineering",
    seniority: "Mid",
    employmentType: "Full-time",
    ...overrides
  };
}
