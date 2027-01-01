import { filterStateFromSearchParams } from "@/components/job-board/filter-url";
import { filterJobs, type JobFilters } from "@/lib/job-filters";
import {
  jobsApiQueryContract as contract,
  jobsApiQueryDefinitions,
  type JobsApiQueryDefinition
} from "@/lib/jobs-api-contract";
import { isActiveJob } from "@/lib/jobs";
import type { Job, JobsFeed } from "@/types/job";

export type JobsApiAppliedFilters = ReturnType<typeof toAppliedFilters>;

type JobsApiError = {
  error: {
    code: "INVALID_QUERY" | "JOB_NOT_FOUND";
    details?: string[];
    message: string;
  };
};

export type JobsApiCollection = {
  data: Job[];
  filters: JobsApiAppliedFilters;
  meta: { limit: number; page: number; total: number; totalPages: number; updatedAt: string };
};

export type JobsApiQueryResult =
  | { ok: true; body: JobsApiCollection; query: JobFilters }
  | { ok: false; body: JobsApiError; status: 400 };

type JobsQuerySurface = { defaultLimit: number; unknownParams: "reject" | "ignore" };

export function queryJobs(feed: JobsFeed, searchParams: URLSearchParams, now = new Date()): JobsApiQueryResult {
  const surface: JobsQuerySurface = { defaultLimit: contract.limit.default, unknownParams: "reject" };
  return answerJobsQuery(searchParams, surface, feed.updatedAt, (filters) => (
    filterJobs(feed.jobs.filter((job) => isActiveJob(job, now)), filters, now)
  ));
}

/** Validates the query, then pages through the jobs that `select` returns for its filters. */
export function answerJobsQuery(
  searchParams: URLSearchParams,
  surface: JobsQuerySurface,
  updatedAt: string,
  select: (filters: JobFilters) => Job[]
): JobsApiQueryResult {
  const errors = [...new Set(searchParams.keys())].flatMap((key) => queryErrors(searchParams, key, surface));
  if (errors.length > 0) {
    const message = "One or more query parameters are invalid.";
    return { ok: false, status: 400, body: createJobsApiError("INVALID_QUERY", message, errors) };
  }

  const params = normalizedParams(searchParams);
  const filters = filterStateFromSearchParams(params);
  const page = Number(params.get("page") ?? contract.page.default);
  const limit = Number(params.get("limit") ?? surface.defaultLimit);
  const jobs = select(filters);
  return {
    ok: true,
    query: filters,
    body: {
      data: jobs.slice((page - 1) * limit, page * limit),
      filters: toAppliedFilters(filters),
      meta: { page, limit, total: jobs.length, totalPages: Math.max(1, Math.ceil(jobs.length / limit)), updatedAt }
    }
  };
}

export function createJobsApiError(
  code: JobsApiError["error"]["code"],
  message: string,
  details?: string[]
): JobsApiError {
  return { error: { code, message, ...(details && { details }) } };
}

export function createJobResponse(feed: JobsFeed, job: Job) {
  return { data: job, meta: { updatedAt: feed.updatedAt } };
}

export function findActiveJob(feed: JobsFeed, id: string, now = new Date()) {
  return feed.jobs.find((job) => job.id === id && isActiveJob(job, now));
}

export function getJobsApiHeaders(cacheable = true) {
  const cacheControl = cacheable ? "public, s-maxage=3600, stale-while-revalidate=86400" : "no-store";
  return {
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": cacheControl,
    // Vercel applies this even when the framework replaces Cache-Control on a dynamic route.
    "Vercel-CDN-Cache-Control": cacheControl
  };
}

function queryErrors(searchParams: URLSearchParams, key: string, { unknownParams }: JobsQuerySurface): string[] {
  const definition = jobsApiQueryDefinitions.get(key);
  if (!definition) return unknownParams === "reject" ? [`Unknown parameter: ${key}`] : [];
  const [value = "", ...repeated] = searchParams.getAll(key);
  if (repeated.length > 0) return [`Parameter may only be specified once: ${key}`];
  return isSupportedValue(value.trim(), definition) ? [] : [`${key} ${requirement(definition)}`];
}

function isSupportedValue(value: string, definition: JobsApiQueryDefinition) {
  switch (definition.kind) {
    case "text":
      return value.length >= definition.minimumLength && value.length <= definition.maximumLength;
    case "integer":
      return /^[1-9]\d*$/.test(value) && Number(value) <= (definition.maximum ?? Number.MAX_SAFE_INTEGER);
    case "multi": {
      const supported = new Set(definition.values);
      return splitValues(value, definition.separator).every((item) => supported.has(item));
    }
    case "enum":
      return definition.values.includes(value);
  }
}

function requirement(definition: JobsApiQueryDefinition) {
  switch (definition.kind) {
    case "text":
      return `must contain ${definition.minimumLength}-${definition.maximumLength} characters`;
    case "integer":
      return definition.maximum
        ? `must be an integer between ${definition.minimum} and ${definition.maximum}`
        : "must be a positive integer";
    case "multi":
      return "contains an unsupported value";
    case "enum":
      return `must be one of: ${definition.values.join(", ")}`;
  }
}

/** The known parameters, trimmed, with the values of each list in the order the API documents them. */
function normalizedParams(searchParams: URLSearchParams) {
  const params = new URLSearchParams();
  for (const [name, definition] of jobsApiQueryDefinitions) {
    const text = searchParams.get(name)?.trim();
    if (text) params.set(name, definition.kind === "multi" ? inDocumentedOrder(text, definition) : text);
  }
  return params;
}

function inDocumentedOrder(text: string, { separator, values }: { separator: string; values: readonly string[] }) {
  const items = new Set(splitValues(text, separator));
  return values.filter((value) => items.has(value)).join(separator);
}

function splitValues(value: string, separator: string) {
  return value.split(separator).map((item) => item.trim());
}

function toAppliedFilters(filters: JobFilters) {
  return {
    q: filters.query || null,
    platforms: filters.selectedPlatforms,
    tools: filters.selectedTools,
    metroAreas: filters.selectedMetroAreas,
    location: filters.locationQuery || null,
    workplace: orNull(filters.workplace),
    sponsorship: orNull(filters.sponsorship),
    salaryShown: filters.salaryOnly,
    leadership: filters.leadershipOnly,
    minSalary: orNull(filters.minimumSalary),
    seniority: orNull(filters.seniority),
    family: orNull(filters.roleFamily),
    freshness: orNull(filters.freshness),
    sort: filters.sort
  };
}

function orNull<Value extends string>(value: Value | "Any" | "All") {
  return value === "Any" || value === "All" ? null : value;
}
