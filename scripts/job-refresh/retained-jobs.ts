import { isSourceFreshnessExpired } from "../../src/lib/job-exclusions";
import { serpApiJobSourceName } from "../../src/lib/job-sources";
import type { Job, JobsFeed } from "../../src/types/job";
import { validateFeed } from "./feed-safety";

/** A feed read from disk is only checked as far as its job list, so an entry can still be null. */
type StoredFeed = Omit<JobsFeed, "jobs"> & { jobs: ReadonlyArray<Job | null> };

export function getValidatedPreviousSourceJobs(feed: StoredFeed, source: string) {
  const jobs = feed.jobs.filter((job) => job !== null).filter((job) => job.source === source);
  validateFeed({ ...feed, jobs });
  // validateFeed only checks that a URL is present. Workday matches its text.
  for (const { id, sourceUrl } of jobs) {
    if (typeof sourceUrl !== "string") throw new Error(`Job ${id} has a malformed sourceUrl`);
  }
  return jobs;
}

/** Longer than a refresh takes, so no retained job expires before the feed is published. */
const minRemainingMs = 60 * 60 * 1000;

export function mergeRetainedSerpApiJobs(currentJobs: Job[], previousJobs: Job[], now: Date) {
  const publishedBy = new Date(now.getTime() + minRemainingMs);
  const currentJobIds = new Set(currentJobs.map(({ id }) => id));
  return [...currentJobs, ...previousJobs.filter((job) => (
    job.source === serpApiJobSourceName && !currentJobIds.has(job.id) && !isSourceFreshnessExpired(job, publishedBy)
  ))];
}
