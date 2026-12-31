import { isDirectSource } from "@/lib/job-sources";
import { normalizeText } from "@/lib/text";
import type { Job } from "@/types/job";

// Descriptions shorter than this are too short to form a reliable cluster key,
// so non-direct jobs below the floor stay canonical (no direct twin to defer to).
const clusterDescriptionFloor = 1000;

function clusterKey(job: Job) {
  const description = normalizeText(job.description ?? "").toLowerCase();
  if (description.length < clusterDescriptionFloor) return undefined;
  return `${normalizeText(job.company).toLowerCase()} ${description}`;
}

/**
 * Maps every job id in `jobs` to the id of its canonical, crawlable
 * representative. A job is canonical when it comes from a direct ATS source;
 * otherwise it defers to a direct-source twin sharing its company and
 * description. The representative per cluster is deterministic (smallest id),
 * so resolution is order-independent and stable across feed reordering.
 */
export function getCanonicalSeoIndex(jobs: readonly Job[]): Map<string, string> {
  const clustered = jobs.map((job) => ({
    id: job.id,
    key: clusterKey(job),
    direct: Boolean(job.description) && isDirectSource(job)
  }));
  const directIds = new Set(clustered.filter(({ direct }) => direct).map(({ id }) => id));
  const representatives = new Map<string | undefined, string>();
  for (const { id, key, direct } of clustered) {
    const current = representatives.get(key);
    if (key && direct && (!current || id < current)) representatives.set(key, id);
  }
  return new Map(clustered.map(({ id, key }) => [id, directIds.has(id) ? id : representatives.get(key) ?? id]));
}

export function getCanonicalSeoJobs(jobs: readonly Job[]) {
  const index = getCanonicalSeoIndex(jobs);
  return jobs.filter((job) => index.get(job.id) === job.id);
}
