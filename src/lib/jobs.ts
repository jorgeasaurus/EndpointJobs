import type { Job } from "@/types/job";

import { repairJobDescription, toDescriptionBlocks, type DescriptionBlock } from "@/lib/job-description";
import {
  endpointToolOptions,
  platformOptions,
  roleFamilyOptions,
  seniorityOptions
} from "./job-taxonomy";
import {
  isExcludedJobSourceUrl,
  isSourceFreshnessExpired
} from "./job-exclusions";

export const toolOptions = endpointToolOptions;
export { platformOptions, roleFamilyOptions, seniorityOptions };

const postedDateFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "UTC",
  month: "short",
  day: "numeric"
});

const updatedAtFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "UTC",
  timeZoneName: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit"
});
const millisecondsPerDay = 1000 * 60 * 60 * 24;

export function formatPostedDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Fresh";
  }

  return postedDateFormatter.format(date);
}

function getPostedAgeDays(value: string, now = new Date()) {
  const posted = new Date(value);

  if (Number.isNaN(posted.getTime())) {
    return Number.POSITIVE_INFINITY;
  }

  return Math.max(
    0,
    Math.floor((now.getTime() - posted.getTime()) / millisecondsPerDay)
  );
}

export function isPostedWithinDays(
  value: string,
  maximumAgeDays: number,
  now = new Date()
) {
  const postedAt = new Date(value).getTime();
  return Number.isFinite(postedAt) && postedAt > now.getTime() - maximumAgeDays * millisecondsPerDay;
}

const sourcePostedDatePattern = /(?:\b(?:today|yesterday|just posted)\b|\d+\+?\s+(?:minute|hour|day|week|month)s?\s+ago)/i;

export function findPostedAtEvidence(values: readonly (string | undefined)[]) {
  for (const value of values) {
    const text = value?.replace(/\s+/g, " ").trim();
    if (text && sourcePostedDatePattern.test(text)) return text;
  }
  return undefined;
}

export function isPostedDateKnown(job: Pick<Job, "postedAt" | "fetchedAt" | "tags" | "postedAtEvidence">) {
  if (job.postedAt !== job.fetchedAt) return true;
  if (job.postedAtEvidence && sourcePostedDatePattern.test(job.postedAtEvidence)) return true;
  return job.tags.some((tag) => sourcePostedDatePattern.test(tag));
}

export function getJobFreshnessLabel(job: Pick<Job, "postedAt" | "fetchedAt" | "tags" | "postedAtEvidence">) {
  if (!isPostedDateKnown(job)) return "Date unknown";
  return getFreshnessLabel(job.postedAt);
}

export function getJobPostedDateLabel(job: Pick<Job, "postedAt" | "fetchedAt" | "tags" | "postedAtEvidence">) {
  if (!isPostedDateKnown(job)) return "Date unknown";
  return formatPostedDate(job.postedAt);
}

export function getCardPostedLabel(
  job: Pick<Job, "postedAt" | "fetchedAt" | "tags" | "postedAtEvidence">,
  now = new Date()
) {
  return formatRelativePosted(job, now) ?? "Date unknown";
}

export function getFreshnessLabel(value: string) {
  const age = getPostedAgeDays(value);

  if (!Number.isFinite(age)) {
    return "Freshness unknown";
  }

  if (age === 0) {
    return "Posted today";
  }

  if (age === 1) {
    return "1 day old";
  }

  return `${age} days old`;
}

function isStale(job: Job, now = new Date()) {
  const staleAfter = new Date(job.staleAfter);

  if (Number.isNaN(staleAfter.getTime())) {
    return false;
  }

  return staleAfter.getTime() < now.getTime();
}

export function isActiveJob(job: Job, now = new Date()) {
  return (
    !isStale(job, now) &&
    !isSourceFreshnessExpired(job, now) &&
    !isExcludedJobSourceUrl(job.sourceUrl)
  );
}

export function formatUpdatedAt(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Pending refresh";
  }

  return updatedAtFormatter.format(date);
}

export function formatRelativeUpdated(value: string, now = new Date()) {
  const updated = new Date(value).getTime();
  if (!Number.isFinite(updated)) return "Updated time unavailable";

  const elapsed = now.getTime() - updated;
  if (elapsed < 60_000) return "Updated just now";

  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) return `Updated ${minutes}m ago`;

  const hours = Math.floor(elapsed / 3_600_000);
  if (hours < 48) return `Updated ${hours}h ago`;

  return `Updated ${Math.floor(elapsed / 86_400_000)}d ago`;
}

export function formatRelativePosted(
  job: Pick<Job, "postedAt" | "fetchedAt" | "tags" | "postedAtEvidence">,
  now = new Date()
) {
  if (!isPostedDateKnown(job)) return undefined;

  const posted = new Date(job.postedAt).getTime();
  if (!Number.isFinite(posted)) return undefined;

  const elapsed = now.getTime() - posted;
  if (elapsed < 60_000) return "just now";

  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)}m ago`;

  const hours = Math.floor(elapsed / 3_600_000);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(elapsed / 86_400_000);
  if (days < 14) return `${days}d ago`;

  return formatPostedDate(job.postedAt);
}

export function getSearchText(job: Job) {
  return [
    job.title,
    job.company,
    job.location,
    job.summary,
    job.description ?? "",
    job.seniority,
    job.employmentType,
    job.tags.join(" "),
    job.tools.join(" "),
    job.platforms.join(" ")
  ]
    .join(" ")
    .toLowerCase();
}

export function getSalarySortValue(job: Job) {
  return job.salary?.max ?? job.salary?.min ?? 0;
}

export function getExpandedDescriptionParagraphs(job: Pick<Job, "description">) {
  return getJobDescriptionBlocks(job).flatMap((block) =>
    block.type === "list" ? block.items : [block.text]
  );
}

export function getJobDescriptionBlocks(job: Pick<Job, "description">): DescriptionBlock[] {
  return toDescriptionBlocks(repairJobDescription(job.description?.trim() ?? ""));
}
