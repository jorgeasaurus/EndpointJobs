import { collectJobs, type FailurePolicy, type SourceCandidate } from "./collect";
import { HttpError } from "./http";
import { formatProviderError } from "./shared";

/** Terms short enough for boards that match any word of the query. */
export const remoteBoardQueries = [
  "intune",
  "jamf",
  "mdm",
  "uem",
  "euc",
  "sccm",
  "tanium",
  "autopilot",
  "endpoint engineer"
];

export type SearchPage = { query: string; page: number };

type PagedSearch = {
  label: string;
  fetchedAt: Date;
  queries: string[];
  maxPages: number;
  onFailure: FailurePolicy;
  load: (search: SearchPage) => Promise<{ candidates: SourceCandidate[]; hasMore: boolean }>;
};

/** Digits held within the limits, however many there are; the fallback when absent or not digits. */
export function clampDigits(value: string | undefined, fallback: number, minimum: number, maximum: number) {
  return /^\s*\d+\s*$/.test(value ?? "") ? Math.min(maximum, Math.max(minimum, Number(value))) : fallback;
}

/** Drops listings whose source says they have closed. */
export function openAfter(candidates: SourceCandidate[], fetchedAt: Date) {
  return candidates.filter(({ staleAfter }) => !staleAfter || new Date(staleAfter) > fetchedAt);
}

/** Boards that stop when throttled also stop on a failure that only mentions 429, such as a relayed gateway error. */
function rethrowThrottling(label: string, policy: FailurePolicy, error: unknown): never {
  const detail = formatProviderError(error);
  const known = policy.kind !== "skip-until-throttled" || (error instanceof HttpError && error.status === 429);
  throw !known && detail.includes("429") ? new HttpError(label, 429, "relayed", detail) : error;
}

/** Runs every query page by page, treating each page as its own target so a failed page keeps the ones before it. */
export function collectSearchPages({ queries, maxPages, load, ...collection }: PagedSearch) {
  const targets = queries.map((query): SearchPage => ({ query, page: 1 }));
  return collectJobs({
    ...collection,
    targets,
    describe: ({ query, page }) => `query ${query} page ${page}`,
    load: async (target) => {
      const { candidates, hasMore } = await load(target)
        .catch((error: unknown) => rethrowThrottling(collection.label, collection.onFailure, error));
      // collectJobs walks this array as it grows, so the next page runs before the next query.
      if (hasMore && target.page < maxPages) {
        targets.splice(targets.indexOf(target) + 1, 0, { query: target.query, page: target.page + 1 });
      }
      return candidates;
    }
  });
}
