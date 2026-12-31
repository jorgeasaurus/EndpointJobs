import { filterJobs, type JobFilters } from "@/lib/job-filters";
import { jobsApiQueryContract as contract, type JobsApiQueryDefinition } from "@/lib/jobs-api-contract";
import { isActiveJob } from "@/lib/jobs";
import type { Job, JobsFeed } from "@/types/job";

const queryDefinitions = new Map<string, JobsApiQueryDefinition>(Object.entries(contract));

export type JobsApiAppliedFilters = ReturnType<typeof toAppliedFilters>;

export type JobsApiError = {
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
  | { ok: true; body: JobsApiCollection }
  | { ok: false; body: JobsApiError; status: 400 };

export type JobsQuerySurface = { defaultLimit: number; unknownParams: "reject" | "ignore" };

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

  const filters = readFilters(searchParams);
  const page = Number(searchParams.get("page") ?? contract.page.default);
  const limit = Number(searchParams.get("limit") ?? surface.defaultLimit);
  const jobs = select(filters);
  return {
    ok: true,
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
  const definition = queryDefinitions.get(key);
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
    case "multi":
      return splitValues(value, definition.separator).every((item) => definition.values.includes(item));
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

/** Reads a query that `queryErrors` accepted. */
function readFilters(searchParams: URLSearchParams): JobFilters {
  const text = (key: string) => searchParams.get(key)?.trim() ?? "";
  const options = <T extends string>(key: string, multi: { values: readonly T[]; separator: string }) => {
    const selected = splitValues(text(key), multi.separator);
    return multi.values.filter((value) => selected.includes(value));
  };
  const option = <T extends string, F extends string>(key: string, { values }: { values: readonly T[] }, unset: F) => (
    values.find((value) => value === text(key)) ?? unset
  );
  return {
    query: text("q"),
    locationQuery: text("location"),
    selectedPlatforms: options("platforms", contract.platforms),
    selectedTools: options("tools", contract.tools),
    selectedMetroAreas: options("metroAreas", contract.metroAreas),
    workplace: option("workplace", contract.workplace, "Any"),
    sponsorship: option("sponsorship", contract.sponsorship, "Any"),
    salaryOnly: searchParams.has("salary"),
    leadershipOnly: searchParams.has("leadership"),
    minimumSalary: option("minSalary", contract.minSalary, "Any"),
    seniority: option("seniority", contract.seniority, "All"),
    roleFamily: option("family", contract.family, "All"),
    freshness: option("freshness", contract.freshness, "Any"),
    sort: option("sort", contract.sort, contract.sort.default)
  };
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

function orNull<T extends string>(value: T) {
  return isChosen(value) ? value : null;
}

function isChosen<T extends string>(value: T): value is Exclude<T, "Any" | "All"> {
  return value !== "Any" && value !== "All";
}
