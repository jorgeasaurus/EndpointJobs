import { isSourceFreshnessExpired } from "../../src/lib/job-exclusions";
import { serpApiJobSourceName } from "../../src/lib/job-sources";
import type { Job, JobsFeed } from "../../src/types/job";
import { validateFeed } from "./feed-safety";

export function getValidatedPreviousSourceJobs(feed: JobsFeed, source: string) {
  // A feed read from disk is only checked as far as its job list, so an entry can still be null.
  const jobs = feed.jobs.filter((job) => job?.source === source);
  validateFeed({ ...feed, jobs });
  return jobs;
}

export function mergeRetainedSerpApiJobs(currentJobs: Job[], previousJobs: Job[], now: Date) {
  const currentJobIds = new Set(currentJobs.map(({ id }) => id));
  return [...currentJobs, ...previousJobs.filter((job) => (
    job.source === serpApiJobSourceName && !currentJobIds.has(job.id) && !isSourceFreshnessExpired(job, now)
  ))];
}
