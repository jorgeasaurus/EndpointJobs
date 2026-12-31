import type { BoardListing, BoardMapJob, BoardMetrics, BoardPage } from "@/lib/board-page";
import { fieldsOf } from "@/lib/json";
import { endpointToolOptions, platformOptions, roleFamilyOptions, seniorityOptions } from "@/lib/job-taxonomy";
import { metroAreaOptions } from "@/lib/metro-areas";
import type { VisaSponsorship } from "@/lib/visa-sponsorship";

// Each reader returns the typed value or throws, and the board answers a throw with its retry alert.
// They are written out because zod would add 8 KB to the board's script for one same-origin response.

function refuse(): never {
  throw new TypeError("The board answered with an unexpected payload");
}

const fields = (value: unknown) => fieldsOf(value) ?? refuse();
const text = (value: unknown) => (typeof value === "string" ? value : refuse());
const number = (value: unknown) => (typeof value === "number" ? value : refuse());
const flag = (value: unknown) => (typeof value === "boolean" ? value : refuse());

function list<Item>(value: unknown, read: (item: unknown) => Item): Item[] {
  return Array.isArray(value) ? value.map((item) => read(item)) : refuse();
}

function known<Option extends string>(options: readonly Option[], value: unknown) {
  return options.find((option) => option === value);
}

function oneOf<const Option extends string>(options: readonly Option[], value: unknown): Option {
  return known(options, value) ?? refuse();
}

/** Skips the entries this build does not know: a deploy can add a tool while a tab stays open. */
function knownItems<Option extends string>(value: unknown, options: readonly Option[]) {
  return list(value, (item) => known(options, item) ?? []).flat();
}

/** Reads an optional field, and leaves it out of the object when it is absent. */
function optional<Name extends string, Value>(name: Name, value: unknown, read: (value: unknown) => Value) {
  const entry: { [Key in Name]?: Value } = {};
  if (value !== undefined) entry[name] = read(value);
  return entry;
}

function readSalary(value: unknown) {
  const { currency, currencySource, label, max, min } = fields(value);
  return {
    ...optional("min", min, number),
    ...optional("max", max, number),
    currency: text(currency),
    label: text(label),
    ...optional("currencySource", currencySource, (source) => oneOf(["source", "default"], source))
  };
}

function readSponsorship(value: unknown): VisaSponsorship {
  const { evidence, sourceUrl, status } = fields(value);
  if (status === "not-stated") return { status };
  return {
    status: oneOf(["available", "case-by-case", "unavailable"], status),
    evidence: text(evidence),
    sourceUrl: text(sourceUrl)
  };
}

function readListing(value: unknown): BoardListing {
  const job = fields(value);
  return {
    ...optional("applyUrl", job.applyUrl, text),
    ...optional("language", job.language, text),
    ...optional("postedAtEvidence", job.postedAtEvidence, text),
    ...optional("salary", job.salary, readSalary),
    ...optional("visaSponsorship", job.visaSponsorship, readSponsorship),
    attributionLabel: text(job.attributionLabel),
    company: text(job.company),
    employmentType: text(job.employmentType),
    fetchedAt: text(job.fetchedAt),
    hasDescription: flag(job.hasDescription),
    id: text(job.id),
    location: text(job.location),
    matchReasons: list(job.matchReasons, text),
    platforms: knownItems(job.platforms, platformOptions),
    postedAt: text(job.postedAt),
    roleFamily: oneOf(roleFamilyOptions, job.roleFamily),
    seniority: oneOf(seniorityOptions, job.seniority),
    source: text(job.source),
    summary: text(job.summary),
    tags: list(job.tags, text),
    title: text(job.title),
    tools: knownItems(job.tools, endpointToolOptions),
    workplace: oneOf(["Remote", "Hybrid", "On-site", "Unknown"], job.workplace)
  };
}

function readMetrics(value: unknown): BoardMetrics {
  const metrics = fields(value);
  const seniority = fields(metrics.seniorityCounts);
  return {
    mappedJobsCount: number(metrics.mappedJobsCount),
    remoteJobsCount: number(metrics.remoteJobsCount),
    salaryJobsCount: number(metrics.salaryJobsCount),
    leadershipJobsCount: number(metrics.leadershipJobsCount),
    seniorityCounts: {
      Associate: number(seniority.Associate),
      Mid: number(seniority.Mid),
      Senior: number(seniority.Senior),
      Staff: number(seniority.Staff),
      Lead: number(seniority.Lead),
      Manager: number(seniority.Manager)
    },
    topLocations: list(metrics.topLocations, fields).flatMap(({ count, metroArea: name }) => {
      const metroArea = known(metroAreaOptions, name);
      return metroArea ? [{ metroArea, count: number(count) }] : [];
    }),
    toolCounts: list(metrics.toolCounts, fields).flatMap(({ count, tool: name }) => {
      const tool = known(endpointToolOptions, name);
      return tool ? [{ tool, count: number(count) }] : [];
    })
  };
}

export function readBoardPage(value: unknown): BoardPage {
  const page = fields(value);
  const workplaces = fields(page.workplaceCounts);
  return {
    jobs: list(page.jobs, readListing),
    metrics: readMetrics(page.metrics),
    page: number(page.page),
    pageSize: number(page.pageSize),
    total: number(page.total),
    totalPages: number(page.totalPages),
    trackedJobsCount: number(page.trackedJobsCount),
    updatedAt: text(page.updatedAt),
    workplaceCounts: {
      Any: number(workplaces.Any),
      Remote: number(workplaces.Remote),
      Hybrid: number(workplaces.Hybrid),
      "On-site": number(workplaces["On-site"])
    }
  };
}

function readMapJob(value: unknown): BoardMapJob {
  const job = fields(value);
  return {
    ...optional("applyUrl", job.applyUrl, text),
    ...optional("salary", job.salary, readSalary),
    ...optional("mapLocation", job.mapLocation, (location) => {
      const { label, latitude, longitude } = fields(location);
      return { label: text(label), latitude: number(latitude), longitude: number(longitude) };
    }),
    attributionLabel: text(job.attributionLabel),
    company: text(job.company),
    id: text(job.id),
    title: text(job.title)
  };
}

export function readBoardMap(value: unknown) {
  return { jobs: list(fields(value).jobs, readMapJob) };
}
