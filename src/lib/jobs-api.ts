import { filterJobs, type JobFilters } from "@/lib/job-filters";
import {
  jobsApiQueryContract,
  type JobsApiAppliedFilters,
  type JobsApiQueryDefinition
} from "@/lib/jobs-api-contract";
import { isActiveJob } from "@/lib/jobs";
import type { Job, JobsFeed } from "@/types/job";

const queryDefinitions = new Map<string, JobsApiQueryDefinition>(Object.entries(jobsApiQueryContract));
const queryValueSets = new Map<string, ReadonlySet<string>>();
for (const [key, definition] of queryDefinitions) {
  if (definition.kind === "enum" || definition.kind === "multi") {
    queryValueSets.set(key, new Set(definition.values));
  }
}

const jobsApiCacheControl = "public, s-maxage=3600, stale-while-revalidate=86400";

export const jobsApiHeaders = {
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": jobsApiCacheControl,
  // Vercel applies this even when the framework replaces Cache-Control on a dynamic route.
  "Vercel-CDN-Cache-Control": jobsApiCacheControl
} as const;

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

export type JobsApiJobResponse = { data: Job; meta: { updatedAt: string } };

export type JobsApiQueryResult =
  | { ok: true; body: JobsApiCollection }
  | { ok: false; body: JobsApiError; status: 400 };

export type ParseJobsQueryOptions = {
  defaultLimit?: number;
  ignoreUnknownParams?: boolean;
};

export type ParsedJobsQuery =
  | { ok: false; errors: string[] }
  | {
      ok: true;
      appliedFilters: JobsApiAppliedFilters;
      filters: JobFilters;
      limit: number;
      page: number;
    };

export function queryJobs(
  feed: JobsFeed,
  searchParams: URLSearchParams,
  now = new Date()
): JobsApiQueryResult {
  const parsed = parseJobsQuery(searchParams);
  if (!parsed.ok) {
    return { ok: false, status: 400, body: createJobsApiError("INVALID_QUERY", "One or more query parameters are invalid.", parsed.errors) };
  }

  const { page, limit, filters, appliedFilters } = parsed;
  const filteredJobs = filterJobs(
    feed.jobs.filter((job) => isActiveJob(job, now)),
    filters,
    now
  );
  const startIndex = (page - 1) * limit;

  return {
    ok: true,
    body: {
      data: filteredJobs.slice(startIndex, startIndex + limit),
      filters: appliedFilters,
      meta: {
        page,
        limit,
        total: filteredJobs.length,
        totalPages: Math.max(1, Math.ceil(filteredJobs.length / limit)),
        updatedAt: feed.updatedAt
      }
    }
  };
}

export function createJobsApiError(
  code: JobsApiError["error"]["code"],
  message: string,
  details?: string[]
): JobsApiError {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

export function createJobResponse(feed: JobsFeed, job: Job): JobsApiJobResponse {
  return { data: job, meta: { updatedAt: feed.updatedAt } };
}

export function findActiveJob(feed: JobsFeed, id: string, now = new Date()) {
  return feed.jobs.find((job) => job.id === id && isActiveJob(job, now));
}

export function getJobsApiHeaders(cacheable = true) {
  if (cacheable) return jobsApiHeaders;
  return {
    ...jobsApiHeaders,
    "Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store"
  };
}

export function parseJobsQuery(
  searchParams: URLSearchParams,
  options: ParseJobsQueryOptions = {}
): ParsedJobsQuery {
  const {
    defaultLimit = jobsApiQueryContract.limit.default,
    ignoreUnknownParams = false
  } = options;
  const errors: string[] = [];

  for (const key of new Set(searchParams.keys())) {
    const definition = queryDefinitions.get(key);
    if (!definition) {
      if (ignoreUnknownParams) continue;
      errors.push(`Unknown parameter: ${key}`);
      continue;
    }
    if (searchParams.getAll(key).length > 1) {
      errors.push(`Parameter may only be specified once: ${key}`);
      continue;
    }
    validateValue(key, searchParams.get(key) ?? "", definition, errors);
  }
  if (errors.length > 0) return { ok: false, errors };

  const filters: JobFilters = {
    query: readText(searchParams, "q"),
    locationQuery: readText(searchParams, "location"),
    selectedPlatforms: readMulti(searchParams, "platforms", jobsApiQueryContract.platforms),
    selectedTools: readMulti(searchParams, "tools", jobsApiQueryContract.tools),
    selectedMetroAreas: readMulti(searchParams, "metroAreas", jobsApiQueryContract.metroAreas),
    workplace: readEnum(searchParams, "workplace", jobsApiQueryContract.workplace.values, "Any"),
    sponsorship: readEnum(searchParams, "sponsorship", jobsApiQueryContract.sponsorship.values, "Any"),
    salaryOnly: readEnum(searchParams, "salary", jobsApiQueryContract.salary.values, "0") === "1",
    leadershipOnly: readEnum(searchParams, "leadership", jobsApiQueryContract.leadership.values, "0") === "1",
    minimumSalary: readEnum(searchParams, "minSalary", jobsApiQueryContract.minSalary.values, "Any"),
    seniority: readEnum(searchParams, "seniority", jobsApiQueryContract.seniority.values, "All"),
    roleFamily: readEnum(searchParams, "family", jobsApiQueryContract.family.values, "All"),
    freshness: readEnum(searchParams, "freshness", jobsApiQueryContract.freshness.values, "Any"),
    sort: readEnum(searchParams, "sort", jobsApiQueryContract.sort.values, jobsApiQueryContract.sort.default)
  };

  return {
    ok: true,
    page: readInteger(searchParams, "page"),
    limit: readInteger(searchParams, "limit", defaultLimit),
    filters,
    appliedFilters: toAppliedFilters(filters)
  };
}

function validateValue(
  key: string,
  value: string,
  definition: JobsApiQueryDefinition,
  errors: string[]
) {
  const normalizedValue = value.trim();
  if (definition.kind === "text") {
    const length = normalizedValue.length;
    if (length < definition.minimumLength || length > definition.maximumLength) {
      errors.push(`${key} must contain ${definition.minimumLength}-${definition.maximumLength} characters`);
    }
    return;
  }
  if (definition.kind === "integer") {
    if (!/^[1-9]\d*$/.test(normalizedValue)) {
      errors.push(definition.maximum === undefined
        ? `${key} must be a positive integer`
        : `${key} must be an integer between ${definition.minimum} and ${definition.maximum}`);
      return;
    }
    const parsed = Number(normalizedValue);
    if (!Number.isSafeInteger(parsed) || parsed < definition.minimum || (definition.maximum !== undefined && parsed > definition.maximum)) {
      errors.push(definition.maximum === undefined
        ? `${key} must be a positive integer`
        : `${key} must be an integer between ${definition.minimum} and ${definition.maximum}`);
    }
    return;
  }
  const separator = definition.kind === "multi" ? definition.separator ?? "," : ",";
  const values = definition.kind === "multi" ? value.split(separator).map((item) => item.trim()) : [normalizedValue];
  const allowedValues = queryValueSets.get(key);
  if (values.some((item) => !item || !allowedValues?.has(item))) {
    errors.push(definition.kind === "multi"
      ? `${key} contains an unsupported value`
      : `${key} must be one of: ${definition.values.join(", ")}`);
  }
}

function readInteger(
  searchParams: URLSearchParams,
  key: "page" | "limit",
  fallback: number = jobsApiQueryContract[key].default
) {
  return Number(searchParams.get(key)?.trim() ?? fallback);
}

function readText(searchParams: URLSearchParams, key: "q" | "location") {
  return searchParams.get(key)?.trim() ?? "";
}

function readMulti<T extends string>(
  params: URLSearchParams,
  key: string,
  definition: { values: readonly T[]; separator?: string }
) {
  const selected = new Set(params.get(key)?.split(definition.separator ?? ",").map((value) => value.trim()) ?? []);
  return definition.values.filter((option) => selected.has(option));
}

function readEnum<T extends string, F extends string>(
  params: URLSearchParams,
  key: string,
  options: readonly T[],
  fallback: F
): T | F {
  const value = params.get(key)?.trim();
  return options.find((option) => option === value) ?? fallback;
}

function toAppliedFilters(filters: JobFilters): JobsApiAppliedFilters {
  return {
    q: filters.query || null,
    platforms: filters.selectedPlatforms,
    tools: filters.selectedTools,
    metroAreas: filters.selectedMetroAreas,
    location: filters.locationQuery || null,
    workplace: filters.workplace === "Any" ? null : filters.workplace,
    sponsorship: filters.sponsorship === "Any" ? null : filters.sponsorship,
    salaryShown: filters.salaryOnly,
    leadership: filters.leadershipOnly,
    minSalary: filters.minimumSalary === "Any" ? null : filters.minimumSalary,
    seniority: filters.seniority === "All" ? null : filters.seniority,
    family: filters.roleFamily === "All" ? null : filters.roleFamily,
    freshness: filters.freshness === "Any" ? null : filters.freshness,
    sort: filters.sort
  };
}
