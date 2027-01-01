import type { Job } from "../types/job";

export const serpApiJobSourceName = "SerpAPI Google Jobs";

/** Sources that publish the employer's own posting, so their copy of a listing wins over an aggregator's. */
const directJobSources: ReadonlySet<Job["source"]> = new Set([
  "Amazon Jobs",
  "Ashby",
  "Greenhouse",
  "Lever",
  "Oracle HCM",
  "Recruitee",
  "SmartRecruiters",
  "USAJOBS",
  "Workday"
]);

export function isDirectSource(job: Pick<Job, "source">) {
  return directJobSources.has(job.source);
}
