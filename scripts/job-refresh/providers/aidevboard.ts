import { z } from "zod";

import type { Seniority, Workplace } from "../../../src/types/job";
import { collectPages, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  getCsvConfig,
  getPositiveInteger,
  normalizeEmploymentTypeLabel,
  normalizeSalary,
  parseDateLike
} from "../shared";
import { amount, date, isTrue, present, rawDate, required, requiredClean, rows, text, texts } from "../wire";

const defaultQueries = [
  "client platform",
  "endpoint",
  "endpoint security",
  "intune",
  "jamf",
  "macOS",
  "windows endpoint",
  "device management",
  "digital workplace",
  "IT systems"
];

const seniorities = new Map<string | undefined, Seniority>([
  ["junior", "Associate"],
  ["mid", "Mid"],
  ["senior", "Senior"],
  ["lead", "Lead"],
  ["principal", "Staff"]
]);

const workplaces = new Map<string | undefined, Workplace>([
  ["remote", "Remote"],
  ["hybrid", "Hybrid"],
  ["onsite", "On-site"]
]);

/** What a row needs to count towards the page size, whether or not it can be published. */
const listedRow = z.looseObject({ id: present, title: present, company_name: present })
  .refine((raw) => raw.apply_url || raw.url);

const aiDevBoardJob = z.object({
  id: required, title: requiredClean, company_name: requiredClean, description: text, requirements: text,
  location: text, workplace: text, job_type: text, experience_level: text, salary_min: amount, salary_max: amount,
  tags: texts, apply_url: text, url: text, created_at: rawDate, published_at: rawDate, expires_at: date
});

function toCandidate(raw: z.output<typeof aiDevBoardJob>, query: string): SourceCandidate {
  const sourceUrl = cleanUrl(raw.url) ?? `https://aidevboard.com/job/${raw.id}`;
  return {
    id: buildStableJobId("aidevboard", raw.company_name, raw.title, sourceUrl),
    title: raw.title,
    company: raw.company_name,
    location: raw.location,
    workplace: workplaces.get(raw.workplace),
    postedAt: parseDateLike(raw.published_at ?? raw.created_at),
    lifetime: { kind: "listed", at: raw.expires_at },
    source: "AI Dev Board",
    sourceUrl,
    applyUrl: raw.apply_url,
    attributionLabel: "AI Dev Board",
    termsProfile: "public-api",
    description: [raw.description, raw.requirements].map((part) => part?.trim()).filter(Boolean).join("\n\n"),
    sourceTags: [raw.job_type, raw.experience_level, raw.workplace, ...raw.tags].map(cleanText),
    relevanceOnlyParts: [query],
    salary: normalizeSalary(raw.salary_min, raw.salary_max),
    seniority: seniorities.get(raw.experience_level),
    employmentType: normalizeEmploymentTypeLabel(raw.job_type)
  };
}

function getHeaders(): Record<string, string> {
  const { env } = process;
  const apiKey = env.AIDEVBOARD_API_KEY ?? env.JOB_AIDEVBOARD_API_KEY;
  if (apiKey) return { "X-API-Key": apiKey };
  if (env.JOB_AIDEVBOARD_REQUIRE_API_KEY === "true") throw new Error("AIDEVBOARD_API_KEY is required");
  return {};
}

function getFilters() {
  const { env } = process;
  return {
    tags: env.JOB_AIDEVBOARD_TAGS,
    location: env.JOB_AIDEVBOARD_LOCATION,
    workplace: env.JOB_AIDEVBOARD_WORKPLACE,
    type: env.JOB_AIDEVBOARD_TYPE,
    level: env.JOB_AIDEVBOARD_LEVEL,
    posted_within_days: env.JOB_AIDEVBOARD_POSTED_WITHIN_DAYS
  };
}

export const aiDevBoardProvider: ProviderAdapter<"aidevboard"> = {
  id: "aidevboard",
  displayName: "AI Dev Board",
  defaultUrl: "https://aidevboard.com/api/v1/jobs",
  fetchJobs: async ({ url, fetchedAt }) => {
    const headers = getHeaders();
    const filters = getFilters();
    const maxPages = getPositiveInteger(process.env.JOB_AIDEVBOARD_MAX_PAGES, 1);
    const limit = Math.min(50, getPositiveInteger(process.env.JOB_AIDEVBOARD_LIMIT, 20));
    return collectPages({
      label: "AI Dev Board",
      fetchedAt,
      queries: getCsvConfig("JOB_AIDEVBOARD_QUERIES", defaultQueries),
      describe: (query) => `query ${query}`,
      onFailure: "abort",
      load: async ({ query, page }) => {
        const { jobs, has_next: more } = await fetchJson(
          "AI Dev Board",
          buildUrl(url, { q: query, limit, page, ...filters }),
          z.object({ jobs: rows(listedRow), has_next: isTrue }),
          { headers }
        );
        const candidates = rows(aiDevBoardJob).parse(jobs).map((raw) => toCandidate(raw, query));
        return { candidates, hasMore: more && page < maxPages && jobs.length >= limit };
      }
    });
  }
};
