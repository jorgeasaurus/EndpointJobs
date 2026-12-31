import type { Job, Workplace } from "../types/job";
import { normalizeText } from "./text";

const explicitOnsiteWorkplacePattern = new RegExp(`\\b(?:${[
  "not a remote or hybrid",
  "not a hybrid or remote",
  "not a remote (?:position|role|job)",
  "this (?:position|role|job) is not (?:a )?(?:remote|hybrid)",
  "work location:\\s*in[ -]?person"
].join("|")})\\b(?!-(?:only|first))`, "i");

export function hasExplicitOnsiteWorkplace(text: string): boolean {
  return explicitOnsiteWorkplacePattern.test(normalizeText(text));
}

/** The listed workplace, unless the listing text says that the job is on site. */
export function getJobWorkplace(
  job: Pick<Job, "workplace" | "location" | "summary" | "description">
): Workplace {
  if (job.workplace === "On-site") return "On-site";
  const text = `${job.location} ${job.summary} ${job.description ?? ""}`;
  return hasExplicitOnsiteWorkplace(text) ? "On-site" : job.workplace;
}

export function withResolvedWorkplace<T extends Job>(job: T): T {
  const workplace = getJobWorkplace(job);
  return workplace === job.workplace ? job : { ...job, workplace };
}
