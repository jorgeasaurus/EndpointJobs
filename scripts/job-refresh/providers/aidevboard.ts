import { z } from "zod";

import type { Seniority } from "../../../src/types/job";
import { requiredClean } from "../board-wire";
import type { SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { collectSearchPages } from "../search-pages";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  getCsvConfig,
  getPositiveInteger,
  normalizeEmploymentTypeLabel,
  normalizeSalary,
  parseDateLike,
  parseWorkplace
} from "../shared";
import { amount, flag, required, rows, text, texts } from "../wire";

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

const seniorities: Record<string, Seniority | undefined> = {
  junior: "Associate",
  mid: "Mid",
  senior: "Senior",
  lead: "Lead",
  principal: "Staff"
};

const aiDevBoardJob = z.object({
  id: required, title: requiredClean, company_name: requiredClean, description: text, requirements: text,
  location: text, workplace: text, job_type: text, experience_level: text, salary_min: amount, salary_max: amount,
  tags: texts, apply_url: text, url: text, created_at: text, published_at: text, expires_at: text
}).refine((raw) => raw.apply_url || raw.url);

function toCandidate(raw: z.output<typeof aiDevBoardJob>, query: string): SourceCandidate {
  const sourceUrl = cleanUrl(raw.url) ?? `https://aidevboard.com/job/${raw.id}`;
  return {
    id: buildStableJobId("aidevboard", raw.company_name, raw.title, sourceUrl),
    title: raw.title,
    company: raw.company_name,
    location: raw.location,
    workplace: parseWorkplace(raw.workplace),
    postedAt: parseDateLike(raw.published_at ?? raw.created_at),
    lifetime: { kind: "closes", at: parseDateLike(raw.expires_at) },
    source: "AI Dev Board",
    sourceUrl,
    applyUrl: raw.apply_url,
    attributionLabel: "AI Dev Board",
    termsProfile: "public-api",
    description: [raw.description, raw.requirements].map((part) => part?.trim()).filter(Boolean).join("\n\n"),
    sourceTags: [raw.job_type, raw.experience_level, raw.workplace, ...raw.tags].map(cleanText),
    relevanceOnlyParts: [query],
    salary: normalizeSalary(raw.salary_min, raw.salary_max),
    seniority: seniorities[raw.experience_level ?? ""],
    employmentType: normalizeEmploymentTypeLabel(raw.job_type)
  };
}

export const aiDevBoardProvider: ProviderAdapter<"aidevboard"> = {
  id: "aidevboard",
  displayName: "AI Dev Board",
  defaultUrl: "https://aidevboard.com/api/v1/jobs",
  fetchJobs: ({ url, fetchedAt }) => {
    const apiKey = process.env.AIDEVBOARD_API_KEY;
    const limit = Math.min(50, getPositiveInteger(process.env.JOB_AIDEVBOARD_LIMIT, 20));
    return collectSearchPages({
      label: "AI Dev Board",
      fetchedAt,
      queries: getCsvConfig("JOB_AIDEVBOARD_QUERIES", defaultQueries),
      maxPages: getPositiveInteger(process.env.JOB_AIDEVBOARD_MAX_PAGES, 1),
      onFailure: { kind: "abort" },
      load: async ({ query, page }) => {
        const { jobs, has_next: more } = await fetchJson(
          "AI Dev Board",
          buildUrl(url, { q: query, limit, page }),
          z.object({ jobs: rows(aiDevBoardJob), has_next: flag }),
          apiKey ? { headers: { "X-API-Key": apiKey } } : {}
        );
        return { candidates: jobs.map((raw) => toCandidate(raw, query)), hasMore: more && jobs.length >= limit };
      }
    });
  }
};
