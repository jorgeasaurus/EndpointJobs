import type { Job } from "@/types/job";

import { repairJobDescription, toDescriptionBlocks, type DescriptionBlock } from "@/lib/job-description";
import { isExcludedJobSourceUrl, isSourceFreshnessExpired } from "./job-exclusions";

export {
  endpointToolOptions as toolOptions,
  platformOptions,
  roleFamilyOptions,
  seniorityOptions
} from "./job-taxonomy";

type PostedJob = Pick<Job, "postedAt" | "fetchedAt" | "tags" | "postedAtEvidence">;

const postedDateFormatter = new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "short", day: "numeric" });

const updatedAtFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "UTC",
  timeZoneName: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit"
});

const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
const dayMs = 24 * hourMs;

export function formatPostedDate(value: string) {
  return formatDate(postedDateFormatter, value) ?? "Fresh";
}

export function formatUpdatedAt(value: string) {
  return formatDate(updatedAtFormatter, value) ?? "Pending refresh";
}

function formatDate(formatter: Intl.DateTimeFormat, value: string) {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : formatter.format(time);
}

export function isPostedWithinDays(value: string, maximumAgeDays: number, now = new Date()) {
  return new Date(value).getTime() > now.getTime() - maximumAgeDays * dayMs;
}

const sourcePostedDatePattern =
  /(?:\b(?:today|yesterday|just posted)\b|\d+\+?\s+(?:minute|hour|day|week|month)s?\s+ago)/i;

export function findPostedAtEvidence(values: readonly (string | undefined)[]) {
  return values
    .map((value) => value?.replace(/\s+/g, " ").trim())
    .find((text) => text && sourcePostedDatePattern.test(text));
}

export function isPostedDateKnown(job: PostedJob) {
  return job.postedAt !== job.fetchedAt
    || [job.postedAtEvidence ?? "", ...job.tags].some((text) => sourcePostedDatePattern.test(text));
}

export function getJobFreshnessLabel(job: PostedJob) {
  return isPostedDateKnown(job) ? getFreshnessLabel(job.postedAt) : "Date unknown";
}

export function getJobPostedDateLabel(job: PostedJob) {
  return isPostedDateKnown(job) ? formatPostedDate(job.postedAt) : "Date unknown";
}

export function getCardPostedLabel(job: PostedJob, now = new Date()) {
  return formatRelativePosted(job, now) ?? "Date unknown";
}

export function getFreshnessLabel(value: string) {
  const age = Math.floor((Date.now() - new Date(value).getTime()) / dayMs);
  if (Number.isNaN(age)) return "Freshness unknown";
  if (age <= 0) return "Posted today";
  return age === 1 ? "1 day old" : `${age} days old`;
}

export function isActiveJob(job: Job, now = new Date()) {
  const isStale = new Date(job.staleAfter).getTime() < now.getTime();
  return !isStale && !isSourceFreshnessExpired(job, now) && !isExcludedJobSourceUrl(job.sourceUrl);
}

export function formatRelativeUpdated(value: string, now = new Date()) {
  const elapsed = now.getTime() - new Date(value).getTime();
  return Number.isNaN(elapsed) ? "Updated time unavailable" : `Updated ${formatElapsed(elapsed, 48 * hourMs)}`;
}

export function formatRelativePosted(job: PostedJob, now = new Date()) {
  const elapsed = now.getTime() - new Date(job.postedAt).getTime();
  if (!isPostedDateKnown(job) || Number.isNaN(elapsed)) return undefined;
  return elapsed < 14 * dayMs ? formatElapsed(elapsed, dayMs) : formatPostedDate(job.postedAt);
}

function formatElapsed(elapsed: number, countDaysFrom: number) {
  if (elapsed < minuteMs) return "just now";
  if (elapsed < hourMs) return `${Math.floor(elapsed / minuteMs)}m ago`;
  if (elapsed < countDaysFrom) return `${Math.floor(elapsed / hourMs)}h ago`;
  return `${Math.floor(elapsed / dayMs)}d ago`;
}

export function getSearchText(job: Job) {
  return [
    job.title,
    job.company,
    job.location,
    job.summary,
    job.description,
    job.seniority,
    job.employmentType,
    ...[job.tags, job.tools, job.platforms].map((values) => values.join(" "))
  ].join(" ").toLowerCase();
}

export function getSalarySortValue(job: Job) {
  return job.salary?.max ?? job.salary?.min ?? 0;
}

export function getExpandedDescriptionParagraphs(job: Pick<Job, "description">) {
  return getJobDescriptionBlocks(job).flatMap((block) => block.type === "list" ? block.items : [block.text]);
}

export function getJobDescriptionBlocks(job: Pick<Job, "description">): DescriptionBlock[] {
  return toDescriptionBlocks(repairJobDescription(job.description?.trim() ?? ""));
}
