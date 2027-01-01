import type { Job } from "../../src/types/job";
import { formatProviderError } from "./shared";

export type ProviderFetchContext = {
  url: string;
  fetchedAt: Date;
  /**
   * This provider's jobs from the last published feed, when it could be
   * loaded. Providers may carry these forward for a part of their snapshot
   * that is temporarily unreachable; undefined means no fallback exists.
   */
  previousJobs?: readonly Job[];
};

export type ProviderAdapter<Id extends string = string> = {
  id: Id;
  displayName: string;
  defaultUrl: string;
  reserveFeedSlots?: boolean;
  fetchJobs: (context: ProviderFetchContext) => Promise<Array<Job | null>>;
};

/**
 * Stops the whole refresh. Publishing without part of a strict employer's jobs would look like the employer
 * closed them.
 */
export class IncompleteSnapshotError extends Error {
  constructor(operation: string, cause: unknown) {
    super(`${operation}: ${formatProviderError(cause)}`, { cause });
    this.name = new.target.name;
  }
}
