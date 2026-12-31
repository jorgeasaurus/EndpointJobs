import { z } from "zod";

import { collectJobs, type SourceCandidate } from "../collect";
import { markets } from "../high-volume-countries";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { powerShellSysadminTitleFilters } from "../search-config";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  extractSalaryFromText,
  formatSlugLabel,
  getCsvConfig,
  getPositiveInteger,
  normalizeFirstEmploymentType,
  normalizeSalary,
  parseDateLike,
  stripHtml
} from "../shared";
import { rows } from "../wire";
import { rapidApiHeaders, workplaceMentionedIn } from "./rapidapi";

const defaultTitleFilters = [
  "Endpoint Engineer",
  "Intune Engineer",
  "macOS Engineer",
  "Client Platform Engineer",
  "Desktop Engineer",
  ...powerShellSysadminTitleFilters,
  "Digital Workplace Engineer"
];

/** Every spelling accepted for a field. The first one with a value is used. */
const fieldNames = {
  title: ["title", "job_title", "jobTitle", "name"],
  company: ["company", "company_name", "companyName", "organization"],
  url: ["url", "job_url", "jobUrl", "linkedin_url", "linkedinUrl", "apply_url", "applyUrl"],
  description: ["description", "job_description", "jobDescription", "summary", "snippet"],
  location: ["location", "job_location", "jobLocation", "formatted_location", "formattedLocation"],
  employmentType: ["employment_type", "employmentType", "job_type", "jobType"],
  seniority: ["seniority", "seniority_level", "seniorityLevel"],
  workplaceType: ["workplace_type", "workplaceType"],
  postedAt: [
    "posted_at", "postedAt", "date_posted", "datePosted", "listed_at", "listedAt",
    "published_at", "publishedAt", "created_at", "createdAt", "indexed_at", "indexedAt"
  ],
  salaryMin: ["salary_min", "salaryMin", "min_salary", "minSalary"],
  salaryMax: ["salary_max", "salaryMax", "max_salary", "maxSalary"],
  currency: ["salary_currency", "salaryCurrency", "currency"]
};

/** The first non-blank text in a value or a list of values. */
const cell = z.unknown().optional()
  .transform((value) => [value].flat())
  .pipe(rows(z.union([z.string().regex(/\S/), z.number().transform(String)])))
  .transform(([first]) => first);
const remoteFlag = z.unknown().optional().transform((value) => value == null ? undefined : String(value));

/** Reads "$120,000" and "120k"; anything else is NaN. */
function parseAmount(value: string) {
  const [, digits, thousands] = /^(\d+(?:\.\d+)?)(k?)$/i.exec(value.replace(/[$,]/g, "").trim()) ?? [];
  return Number(digits) * (thousands ? 1000 : 1);
}

type LinkedInJob = Record<string, string | undefined>;

const linkedInJob = z.object({ remote: remoteFlag, is_remote: remoteFlag, isRemote: remoteFlag })
  .catchall(cell)
  .refine((raw) => first(raw, "title") && first(raw, "company") && cleanUrl(first(raw, "url")));

function all(raw: LinkedInJob, field: keyof typeof fieldNames) {
  return fieldNames[field].flatMap((name) => raw[name] ?? []);
}

function first(raw: LinkedInJob, field: keyof typeof fieldNames) {
  return all(raw, field)[0];
}

function toCandidate(raw: LinkedInJob, titleFilter: string): SourceCandidate {
  const title = cleanText(first(raw, "title"));
  const company = cleanText(first(raw, "company"));
  const sourceUrl = cleanUrl(first(raw, "url")) ?? "";
  const description = stripHtml(first(raw, "description") ?? "");
  const location = cleanText(first(raw, "location"));
  const employmentType = first(raw, "employmentType");
  const workplaceType = first(raw, "workplaceType");
  const isRemote = raw.remote ?? raw.is_remote ?? raw.isRemote;

  return {
    id: buildStableJobId("rapidapi-linkedin", company, title, sourceUrl),
    title,
    company,
    location,
    workplace: isRemote === "false"
      ? undefined
      : workplaceMentionedIn([isRemote === "true" ? "remote" : "", location, description, workplaceType]),
    postedAt: all(raw, "postedAt").map(parseDateLike).find(Boolean),
    source: "RapidAPI LinkedIn Job Search",
    sourceUrl,
    attributionLabel: "LinkedIn Job Search via RapidAPI",
    termsProfile: "partner-terms",
    description,
    descriptionFormat: "text",
    sourceTags: [employmentType, first(raw, "seniority"), workplaceType, raw.source].map(formatSlugLabel),
    relevanceOnlyParts: [titleFilter],
    haystackParts: [workplaceType],
    salary: jobSalary(raw, description),
    employmentType: normalizeFirstEmploymentType([employmentType])
  };
}

function jobSalary(raw: LinkedInJob, description: string): SourceCandidate["salary"] {
  const salary = normalizeSalary(
    all(raw, "salaryMin").map(parseAmount).find(Number.isFinite),
    all(raw, "salaryMax").map(parseAmount).find(Number.isFinite)
  ) ?? extractSalaryFromText(description);
  const currency = cleanText(first(raw, "currency"));
  return salary && currency ? { ...salary, currency, currencySource: "source" } : salary;
}

const listKeys = ["jobs", "data", "result", "results", "items", "elements"];
const envelope = z.record(z.string(), z.unknown()).catch({});

/** The rows arrive bare, under a list key, or under a list key one level down. */
const linkedInResponse = z.unknown().transform((payload) => {
  const outer = envelope.parse(payload);
  const containers = [outer, ...["data", "result", "results"].map((key) => envelope.parse(outer[key]))];
  return [payload, ...containers.flatMap((container) => listKeys.map((key) => container[key]))].find(Array.isArray);
}).pipe(rows(linkedInJob));

function quoted(title: string) {
  return title.startsWith('"') && title.endsWith('"') ? title : `"${title}"`;
}

export function getRapidApiLinkedInLocationFilters() {
  return markets
    .map(({ linkedIn }) => linkedIn)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ locationsEnv, defaultLocations }) => process.env[locationsEnv]?.trim() || defaultLocations)
    .filter(Boolean);
}

export const rapidApiLinkedInProvider: ProviderAdapter<"rapidapilinkedin"> = {
  id: "rapidapilinkedin",
  displayName: "RapidAPI LinkedIn Job Search",
  defaultUrl: "https://linkedin-job-search-api.p.rapidapi.com/active-jb-24h",
  fetchJobs: async ({ url, fetchedAt }) => {
    const apiKey = process.env.RAPIDAPI_LINKEDIN_JOBS_KEY;
    if (!apiKey) throw new Error("RAPIDAPI_LINKEDIN_JOBS_KEY is required");

    const headers = rapidApiHeaders("linkedin-job-search-api.p.rapidapi.com", apiKey);
    const limit = getPositiveInteger(process.env.JOB_RAPIDAPI_LINKEDIN_LIMIT, 25);
    const maxPages = getPositiveInteger(process.env.JOB_RAPIDAPI_LINKEDIN_MAX_PAGES, 1);

    return collectJobs({
      label: "RapidAPI LinkedIn",
      fetchedAt,
      targets: getCsvConfig("JOB_RAPIDAPI_LINKEDIN_TITLE_FILTERS", defaultTitleFilters)
        .flatMap((title) => getRapidApiLinkedInLocationFilters().map((locations) => ({ title, locations }))),
      describe: ({ title, locations }) => `${title} [${locations}]`,
      onFailure: { kind: "abort" },
      load: async ({ title, locations }) => {
        const jobs: SourceCandidate[] = [];
        for (let page = 0; page < maxPages; page += 1) {
          const pageUrl = new URL(buildUrl(url, {
            limit,
            offset: page * limit,
            title_filter: quoted(cleanText(title)),
            location_filter: locations
          }));
          // Set here because `buildUrl` drops the blank value that an empty setting sends.
          pageUrl.searchParams.set("description_type", process.env.JOB_RAPIDAPI_LINKEDIN_DESCRIPTION_TYPE ?? "text");
          const found = await fetchJson("RapidAPI LinkedIn", pageUrl, linkedInResponse, { headers });
          jobs.push(...found.map((job) => toCandidate(job, title)));
          if (found.length < limit) break;
        }
        return jobs;
      }
    });
  }
};
