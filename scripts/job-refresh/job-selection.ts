import { normalizeJobSourceUrl } from "../../src/lib/job-exclusions";
import { requisitionKeys } from "../../src/lib/workday-requisition";
import type { Job } from "../../src/types/job";
import { normalizeSearchText } from "./shared";

const directJobSources = new Set([
  "Activate",
  "Amazon Jobs",
  "Ashby",
  "Greenhouse",
  "Jibe",
  "Lever",
  "Oracle HCM",
  "Recruitee",
  "SchoolJobs",
  "SmartRecruiters",
  "USAJOBS",
  "Workable",
  "Workday"
]);

type Rank = (job: Job) => number;

const publicationRanks: readonly Rank[] = [
  // Providers without a publication date report the fetch time instead.
  (job) => Number(Date.parse(job.postedAt) !== Date.parse(job.fetchedAt)),
  (job) => Date.parse(job.postedAt)
];

/** Keeps one listing per source URL, then one per role, newest first. */
export function selectFeedJobs(jobs: Job[], reservedJobIds: ReadonlySet<string> = new Set()) {
  const preference: readonly Rank[] = [
    (job) => Number(reservedJobIds.has(job.id)),
    (job) => Number(directJobSources.has(job.source)),
    ...publicationRanks
  ];
  const uniqueUrls = keepPreferred(
    jobs,
    jobs.map((job) => normalizeJobSourceUrl(job.sourceUrl) ?? job.sourceUrl),
    preference
  );
  const roleKeys = requisitionKeys(uniqueUrls, (job) =>
    normalizeSearchText([job.title, job.company, job.location].join("|")));
  return keepPreferred(uniqueUrls, roleKeys, preference).sort(byPublication);
}

/** Caps the feed. Reserved listings keep their place ahead of regular ones. */
export function limitFeedJobs(jobs: Job[], limit: number, reservedJobIds: ReadonlySet<string>) {
  if (jobs.length <= limit) return jobs;
  const reserved = jobs.filter((job) => reservedJobIds.has(job.id));
  const regular = jobs.filter((job) => !reservedJobIds.has(job.id));
  return [...regular.slice(0, Math.max(0, limit - reserved.length)), ...reserved]
    .sort(byPublication)
    .slice(0, limit);
}

function keepPreferred(jobs: Job[], keys: readonly string[], preference: readonly Rank[]) {
  const kept = new Map<string | undefined, Job>();
  for (const [index, job] of jobs.entries()) {
    const existing = kept.get(keys[index]);
    if (!existing || compareRanks(existing, job, preference) > 0) kept.set(keys[index], job);
  }
  return [...kept.values()];
}

function byPublication(first: Job, second: Job) {
  return compareRanks(first, second, publicationRanks);
}

/** Positive when `second` ranks higher. Ties and unreadable dates keep the original order. */
function compareRanks(first: Job, second: Job, ranks: readonly Rank[]) {
  return ranks.map((rank) => rank(second) - rank(first)).find(Boolean) ?? 0;
}
