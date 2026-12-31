import type { Job } from "../../src/types/job";
import { HttpError } from "./http";
import { formatProviderError, toEndpointJob, type JobCandidate } from "./shared";

/** What a failed target does to the rest of the provider's run. */
export type FailurePolicy =
  /** Reject the provider: a partial snapshot would be misleading. */
  | { kind: "abort" }
  /** Drop the target; reject only when every attempted target failed. */
  | { kind: "skip" }
  /** Like `skip`, but the first HTTP 429 ends the run and keeps what was collected. */
  | { kind: "skip-until-throttled" };

export type SourceCandidate = Omit<JobCandidate, "fetchedAt"> & {
  /** Last edit to the normalized job, for fields the shared rules cannot derive. */
  finish?: (job: Job) => Job;
};

type Collection<Target> = {
  label: string;
  fetchedAt: Date;
  targets: readonly Target[];
  describe: (target: Target) => string;
  onFailure: FailurePolicy;
  load: (target: Target) => Promise<SourceCandidate[]>;
};

export function publish({ finish, ...candidate }: SourceCandidate, fetchedAt: Date) {
  const job = toEndpointJob({ ...candidate, fetchedAt });
  return job && finish ? finish(job) : job;
}

export async function collectJobs<Target>(
  { label, fetchedAt, targets, describe, onFailure, load }: Collection<Target>
): Promise<Array<Job | null>> {
  const jobs: Array<Job | null> = [];
  const failures: string[] = [];
  let succeeded = 0;

  for (const target of targets) {
    try {
      const candidates = await load(target);
      jobs.push(...candidates.map((candidate) => publish(candidate, fetchedAt)));
      succeeded += 1;
      console.log(`Fetched ${candidates.length} raw jobs from ${label}/${describe(target)}`);
    } catch (error) {
      if (onFailure.kind === "abort") throw error;
      failures.push(`${describe(target)}: ${formatProviderError(error)}`);
      console.warn(`Skipping ${label}/${failures.at(-1)}`);
      if (onFailure.kind === "skip-until-throttled" && error instanceof HttpError && error.status === 429) break;
    }
  }

  if (failures.length > 0 && succeeded === 0) throw new Error(`All ${label} requests failed: ${failures.join("; ")}`);
  return jobs;
}
