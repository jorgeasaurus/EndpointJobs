import { collectJobs, type FailurePolicy, type SourceCandidate } from "./collect";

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

/** Runs every query page by page, treating each page as its own target so a failed page keeps the ones before it. */
export function collectSearchPages({ queries, maxPages, load, ...collection }: PagedSearch) {
  const targets = queries.map((query): SearchPage => ({ query, page: 1 }));
  return collectJobs({
    ...collection,
    targets,
    describe: ({ query, page }) => `query ${query} page ${page}`,
    load: async (target) => {
      const { candidates, hasMore } = await load(target);
      // collectJobs walks this array as it grows, so the next page runs before the next query.
      if (hasMore && target.page < maxPages) {
        targets.splice(targets.indexOf(target) + 1, 0, { query: target.query, page: target.page + 1 });
      }
      return candidates;
    }
  });
}
