import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { isExcludedJobSourceUrl } from "../../src/lib/job-exclusions";
import type { Job, JobMapLocation, JobsFeed } from "../../src/types/job";

const requiredFields = [
  "source",
  "sourceUrl",
  "applyUrl",
  "fetchedAt",
  "postedAt",
  "staleAfter",
  "attributionLabel",
  "termsProfile"
] as const;

type WriteOptions = {
  path: string;
  allowEmpty: boolean;
  excludedSourceUrls: Iterable<string>;
};

/** Rejects an invalid feed and leaves the previous file alone when there is nothing to publish. */
export async function writeFeed(feed: JobsFeed, { path, allowEmpty, excludedSourceUrls }: WriteOptions) {
  validateFeed(feed, excludedSourceUrls);
  if (feed.jobs.length === 0 && !allowEmpty) return false;

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(feed, null, 2)}\n`, "utf8");
  return true;
}

export function validateFeed(feed: JobsFeed, additionalExcludedSourceUrls: Iterable<string> = []) {
  const seenIds = new Set<string>();

  for (const job of feed.jobs) {
    if (seenIds.has(job.id)) throw new Error(`Duplicate job id in feed: ${job.id}`);
    seenIds.add(job.id);
    assertComplete(job);
    if (job.source === "Adzuna") assertAdzunaTerms(job, additionalExcludedSourceUrls);
  }
}

function assertComplete(job: Job) {
  const missing = requiredFields.find((field) =>
    !job[field] && !(field === "applyUrl" && job.termsProfile === "seed"));
  if (missing) throw new Error(`Job ${job.id} is missing ${missing}`);
  if (job.matchReasons.length === 0) throw new Error(`Job ${job.id} is missing matchReasons`);
  if (job.mapLocation && !isOnEarth(job.mapLocation)) {
    throw new Error(`Job ${job.id} has invalid mapLocation coordinates`);
  }
}

function isOnEarth({ latitude, longitude }: JobMapLocation) {
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

function assertAdzunaTerms(job: Job, additionalExcludedSourceUrls: Iterable<string>) {
  if (isExcludedJobSourceUrl(job.sourceUrl, additionalExcludedSourceUrls)) {
    throw new Error(`Excluded job ${job.id} is still present in feed`);
  }
  if (job.description) throw new Error(`Adzuna job ${job.id} stores a snippet as description`);
  if (job.summary.trim().endsWith("...")) {
    throw new Error(`Adzuna job ${job.id} summary appears to be a clipped API snippet`);
  }
}
