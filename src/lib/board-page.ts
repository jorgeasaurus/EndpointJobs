import type { FilterState } from "@/components/job-board/filter-model";
import { measureBoardStats, type BoardStats } from "@/lib/board-stats";
import { filterJobs } from "@/lib/job-filters";
import {
  dedupeJobs,
  dedupeWorkplaceJobs,
  dedupedWorkplaceCounts,
  filterWorkplaceJobs,
  listingLanguage,
  prepareBoardFeed
} from "@/lib/job-trust";
import { seedPlatformChipFixture } from "@/lib/platform-chip-fixture";
import type { JobMapRecord } from "@/lib/job-map";
import { isActiveJob } from "@/lib/jobs";
import { withResolvedWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed } from "@/types/job";

export const boardPageSize = 20;

const boardCacheControl = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";

export const boardCacheHeaders = {
  "Cache-Control": boardCacheControl,
  "Vercel-CDN-Cache-Control": boardCacheControl
} as const;

export type BoardListing = Pick<
  Job,
  | "applyUrl"
  | "attributionLabel"
  | "company"
  | "employmentType"
  | "fetchedAt"
  | "id"
  | "location"
  | "matchReasons"
  | "platforms"
  | "postedAt"
  | "postedAtEvidence"
  | "roleFamily"
  | "salary"
  | "seniority"
  | "source"
  | "summary"
  | "tags"
  | "title"
  | "tools"
  | "visaSponsorship"
  | "workplace"
> & {
  hasDescription: boolean;
  language?: string;
};

export type BoardMetrics = BoardStats;

export type BoardPage = {
  jobs: BoardListing[];
  metrics: BoardMetrics;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  trackedJobsCount: number;
  updatedAt: string;
  workplaceCounts: ReturnType<typeof dedupedWorkplaceCounts>;
};

export type BoardMapJob = JobMapRecord;

export function getActiveBoardFeed(feed: JobsFeed, now = new Date()): JobsFeed {
  return { ...feed, jobs: seedPlatformChipFixture(prepareBoardFeed(feed, now).jobs, now) };
}

export function getActiveSourceFeed(feed: JobsFeed, now = new Date()): JobsFeed {
  return { ...feed, jobs: seedPlatformChipFixture(feed.jobs.filter((job) => isActiveJob(job, now)), now) };
}

/** Reads a `page` query value. Anything but a positive whole number is page 1. */
export function readPageNumber(value: string | null) {
  const page = /^[1-9]\d*$/.test(value ?? "") ? Number(value) : 1;
  return Number.isSafeInteger(page) ? page : 1;
}

type SavedIds = ReadonlySet<string> | null;

export function queryBoardPage(
  feed: JobsFeed,
  filters: FilterState,
  requestedPage: number,
  { pageSize: requestedSize = boardPageSize, savedIds }: { pageSize?: number; savedIds?: SavedIds } = {}
): BoardPage {
  const { matchedJobs, visibleJobs, inWorkplace } = selectVisibleJobs(feed.jobs, filters, savedIds);
  const pageSize = requestedSize > 0 ? requestedSize : boardPageSize;
  const totalPages = Math.max(1, Math.ceil(visibleJobs.length / pageSize));
  const page = Math.min(Math.max(Number.isFinite(requestedPage) ? Math.floor(requestedPage) : 1, 1), totalPages);
  const start = (page - 1) * pageSize;

  return {
    updatedAt: feed.updatedAt,
    trackedJobsCount: dedupeJobs(feed.jobs).length,
    workplaceCounts: dedupedWorkplaceCounts(matchedJobs, inWorkplace),
    total: visibleJobs.length,
    page,
    pageSize,
    totalPages,
    metrics: measureBoardStats(visibleJobs),
    jobs: visibleJobs.slice(start, start + pageSize).map(toBoardListing)
  };
}

export function queryBoardMap(feed: JobsFeed, filters: FilterState, savedIds: SavedIds = null): BoardMapJob[] {
  return selectVisibleJobs(feed.jobs, filters, savedIds).visibleJobs.flatMap((job) => {
    const { id, title, company, attributionLabel, mapLocation, applyUrl, salary } = job;
    if (!mapLocation) return [];
    return [{ id, title, company, attributionLabel, mapLocation, ...withoutEmpty({ applyUrl, salary }) }];
  });
}

/**
 * Jobs that match the filters, before and after the workplace filter. The board lists one copy of an
 * opening. Saved copies all stay listed: each was saved by ID, and each can be unsaved.
 */
export function selectVisibleJobs(jobs: readonly Job[], filters: FilterState, savedIds: SavedIds = null) {
  const inWorkplace = savedIds ? filterWorkplaceJobs : dedupeWorkplaceJobs;
  const scopedJobs = jobs.filter((job) => !savedIds || savedIds.has(job.id));
  const matchedJobs = filterJobs(scopedJobs, { ...filters, workplace: "Any" });
  return { matchedJobs, visibleJobs: inWorkplace(matchedJobs, filters.workplace), inWorkplace };
}

export function toBoardListing(job: Job): BoardListing {
  const resolved = withResolvedWorkplace(job);
  const { visaSponsorship, postedAtEvidence, applyUrl, salary } = resolved;
  return {
    id: resolved.id,
    title: resolved.title,
    company: resolved.company,
    location: resolved.location,
    workplace: resolved.workplace,
    postedAt: resolved.postedAt,
    fetchedAt: resolved.fetchedAt,
    source: resolved.source,
    attributionLabel: resolved.attributionLabel,
    summary: resolved.summary,
    tags: resolved.tags,
    matchReasons: resolved.matchReasons,
    tools: resolved.tools,
    platforms: resolved.platforms,
    roleFamily: resolved.roleFamily,
    seniority: resolved.seniority,
    employmentType: resolved.employmentType,
    hasDescription: Boolean(resolved.description?.trim()),
    ...withoutEmpty({ visaSponsorship, postedAtEvidence, applyUrl, salary, language: listingLanguage(resolved) })
  };
}

/** Leaves empty fields out, so the page payload does not carry an `undefined` for each. */
function withoutEmpty<T extends object>(fields: T): Partial<T> {
  const kept: Partial<T> = { ...fields };
  for (const key in kept) {
    if (!kept[key]) delete kept[key];
  }
  return kept;
}
