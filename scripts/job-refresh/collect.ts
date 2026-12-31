import type { Job } from "../../src/types/job";
import { HttpError } from "./http";
import type { ProviderAdapter } from "./provider";
import { formatProviderError, getCsvConfig, toEndpointJob, type JobCandidate } from "./shared";

/** What a failed target does to the rest of the provider's run. */
type FailurePolicy =
  /** Reject the provider: a partial snapshot would be misleading. */
  | "abort"
  /** Drop the target; reject only when every attempted target failed. */
  | "skip"
  /** Like `skip`, but throttling ends the run and keeps what was collected. */
  | "skip-until-throttled";

export type SourceCandidate = Omit<JobCandidate, "fetchedAt"> & {
  /** Last edit to the normalized job, for fields the shared rules cannot derive. */
  finish?: (job: Job) => Job;
};

type Collection<Target> = {
  label: string;
  fetchedAt: Date;
  /** Read lazily, so a source can decide its next target from the last one. */
  targets: Iterable<Target>;
  describe: (target: Target) => string;
  onFailure: FailurePolicy;
  load: (target: Target) => Promise<SourceCandidate[]>;
};

export type Page<Query> = { query: Query; page: number };

type PagedCollection<Query> = Omit<Collection<Query>, "targets" | "load"> & {
  queries: Iterable<Query>;
  load: (target: Page<Query>) => Promise<{ candidates: SourceCandidate[]; hasMore: boolean }>;
};

export function publish({ finish, ...candidate }: SourceCandidate, fetchedAt: Date) {
  const job = toEndpointJob({ ...candidate, fetchedAt });
  return job && finish ? finish(job) : job;
}

/** Also true when a source only mentions its limit, as a relayed gateway error or a paid quota message does. */
export function isThrottled(error: unknown) {
  return error instanceof HttpError && error.status === 429
    || /429|run out of searches|quota exhausted/i.test(formatProviderError(error));
}

export async function collectJobs<Target>(
  { label, fetchedAt, targets, describe, onFailure, load }: Collection<Target>
): Promise<Array<Job | null>> {
  const jobs: Array<Job | null> = [];
  const failures: string[] = [];
  let succeeded = 0;

  for (const target of targets) {
    const name = `${label}/${describe(target)}`;
    try {
      const candidates = await load(target);
      jobs.push(...candidates.map((candidate) => publish(candidate, fetchedAt)));
      succeeded += 1;
      console.log(`Fetched ${candidates.length} raw jobs from ${name}`);
    } catch (error) {
      if (onFailure === "abort") throw error;
      failures.push(`${name}: ${formatProviderError(error)}`);
      console.warn(`Skipping ${failures.at(-1)}`);
      if (onFailure === "skip-until-throttled" && isThrottled(error)) break;
    }
  }

  if (failures.length > 0 && succeeded === 0) throw new Error(`All ${label} requests failed: ${failures.join("; ")}`);
  return jobs;
}

/** Reads every query page by page. A failed page ends its query and keeps the pages before it. */
export function collectPages<Query>({ queries, describe, load, ...collection }: PagedCollection<Query>) {
  const unfinished = new Set<Page<Query>>();
  function* pages() {
    for (const query of queries) {
      let target = { query, page: 1 };
      yield target;
      while (unfinished.has(target)) {
        target = { query, page: target.page + 1 };
        yield target;
      }
    }
  }
  return collectJobs({
    ...collection,
    targets: pages(),
    describe: ({ query, page }) => `${describe(query)} page ${page}`,
    load: async (target) => {
      const { candidates, hasMore } = await load(target);
      if (hasMore) unfinished.add(target);
      return candidates;
    }
  });
}

/** Reads a list setting. One holding only separators is a mistake, not a request for nothing. */
export function requiredList(envKey: string, fallback: string[]) {
  const values = getCsvConfig(envKey, fallback);
  if (values.length === 0) throw new Error(`${envKey} is set but lists nothing`);
  return values;
}

type LoadBoard = (url: string, board: string, fetchedAt: Date) => Promise<SourceCandidate[]>;

/** Collects one public board per employer slug; a broken board never costs the others. */
export function eachBoard(
  label: string,
  envKey: string,
  boards: string[],
  load: LoadBoard
): ProviderAdapter["fetchJobs"] {
  return async ({ url, fetchedAt }) => collectJobs({
    label,
    fetchedAt,
    targets: requiredList(envKey, boards),
    describe: (board) => board,
    onFailure: "skip",
    load: (board) => load(url, board, fetchedAt)
  });
}
