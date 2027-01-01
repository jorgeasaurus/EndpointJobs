import { z } from "zod";

import type { Job } from "../../../src/types/job";
import { collectJobs, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { defaultEndpointSearchQueries } from "../search-config";
import {
  cleanText,
  cleanUrl,
  getCsvConfig,
  getPositiveInteger,
  inferWorkplace,
  normalizeSalary,
  normalizeSearchText,
  parseDateLike,
  stripHtml
} from "../shared";
import { amount, date, flag, names, nested, positive, required, rows, text, texts } from "../wire";

/** A board that publishes everything in one response. */
function singleRequestBoard<const Id extends string>(
  id: Id,
  displayName: string,
  defaultUrl: string,
  schema: z.ZodType<SourceCandidate[]>
) {
  return {
    id,
    displayName,
    defaultUrl,
    fetchJobs: ({ url, fetchedAt }) => collectJobs({
      label: displayName,
      fetchedAt,
      targets: [url],
      describe: () => "feed",
      onFailure: "abort",
      load: (target) => fetchJson(displayName, target, schema)
    })
  } satisfies ProviderAdapter<Id>;
}

const epochSeconds = positive.transform((seconds) => parseDateLike(seconds && seconds * 1000));

const remoteOkJob = z.object({
  id: required, position: required, company: required, url: text, apply_url: text, location: text,
  date, epoch: epochSeconds, tags: texts, description: text, salary_min: amount, salary_max: amount
}).transform((raw): SourceCandidate => ({
  id: `remoteok-${raw.id}`,
  title: raw.position,
  company: raw.company,
  location: cleanText(raw.location) || "Remote",
  workplace: inferWorkplace(raw.location, normalizeSearchText(
    [raw.position, raw.company, raw.location, raw.tags.join(" "), stripHtml(raw.description ?? "")].join(" ")
  )),
  postedAt: raw.date ?? raw.epoch,
  source: "Remote OK",
  sourceUrl: raw.url,
  applyUrl: raw.apply_url,
  attributionLabel: "Remote OK",
  termsProfile: "attribution-required",
  description: raw.description,
  sourceTags: raw.tags,
  salary: normalizeSalary(raw.salary_min, raw.salary_max)
}));

const remotiveJob = z.object({
  id: required, title: required, company_name: required, url: required, category: text, job_type: text,
  publication_date: date, candidate_required_location: text, salary: text, description: text
}).transform((raw): SourceCandidate => ({
  id: `remotive-${raw.id}`,
  title: raw.title,
  company: raw.company_name,
  location: cleanText(raw.candidate_required_location) || "Remote",
  workplace: "Remote",
  postedAt: raw.publication_date,
  source: "Remotive",
  sourceUrl: raw.url,
  attributionLabel: "Remotive",
  termsProfile: "attribution-required",
  description: raw.description,
  sourceTags: [raw.category, raw.job_type],
  haystackParts: [raw.salary],
  employmentType: remotiveEmploymentType(raw.job_type),
  salary: raw.salary ? { currency: "USD", label: cleanText(raw.salary) } : undefined
}));

function remotiveEmploymentType(jobType = "") {
  const types = { contract: "Contract", part: "Part-time", freelance: "Freelance", intern: "Internship" };
  return Object.entries(types).find(([key]) => normalizeSearchText(jobType).includes(key))?.[1] ?? "Full-time";
}

const arbeitnowJob = z.object({
  slug: required, title: required, company_name: required, url: required, description: text, remote: flag,
  tags: texts, job_types: texts, location: text, created_at: epochSeconds
}).transform((raw): SourceCandidate => ({
  id: `arbeitnow-${raw.slug}`,
  title: raw.title,
  company: raw.company_name,
  location: cleanText(raw.location) || (raw.remote ? "Remote" : undefined),
  workplace: raw.remote ? "Remote" : undefined,
  postedAt: raw.created_at,
  source: "Arbeitnow",
  sourceUrl: raw.url,
  attributionLabel: "Arbeitnow",
  termsProfile: "attribution-required",
  description: raw.description,
  sourceTags: [...raw.tags, ...raw.job_types]
}));

const jobicyJob = z.object({
  id: required, jobTitle: required, companyName: required, url: required, jobIndustry: texts, jobType: texts,
  jobGeo: text, jobLevel: text, jobExcerpt: text, jobDescription: text, pubDate: date
}).transform((raw): SourceCandidate => ({
  id: `jobicy-${raw.id}`,
  title: raw.jobTitle,
  company: raw.companyName,
  location: cleanText(raw.jobGeo) || "Remote",
  workplace: "Remote",
  postedAt: raw.pubDate,
  source: "Jobicy",
  sourceUrl: raw.url,
  attributionLabel: "Jobicy",
  termsProfile: "attribution-required",
  description: raw.jobDescription ?? raw.jobExcerpt,
  sourceTags: [...raw.jobIndustry, ...raw.jobType],
  haystackParts: [raw.jobLevel],
  employmentType: raw.jobType[0]
}));

function musePageUrl(baseUrl: string, page: number) {
  const url = new URL(baseUrl.replace("{page}", String(page)));
  if (!url.searchParams.has("page")) url.searchParams.set("page", String(page));
  return url.toString();
}

const museJob = z.object({
  id: required, name: required, publication_date: date, contents: text, type: text,
  refs: z.object({ landing_page: required }), company: z.object({ name: required }),
  locations: names, categories: names, levels: names
}).transform((raw): SourceCandidate => ({
  id: `muse-${raw.id}`,
  title: raw.name,
  company: raw.company.name,
  location: raw.locations.join("; "),
  postedAt: raw.publication_date,
  source: "The Muse",
  sourceUrl: raw.refs.landing_page,
  attributionLabel: "The Muse",
  termsProfile: "public-api",
  description: raw.contents,
  sourceTags: [...raw.categories, ...raw.levels, raw.type],
  employmentType: raw.type
}));

type AdzunaMarket = { currency: string; qualifier?: { label: string; pattern: RegExp } };

const adzunaMarkets: Record<string, AdzunaMarket | undefined> = {
  at: { currency: "EUR", qualifier: { label: "Austria", pattern: /\b(?:austria|[oö]sterreich)\b/i } },
  au: { currency: "AUD", qualifier: { label: "Australia", pattern: /\baustralia\b/i } },
  be: { currency: "EUR", qualifier: { label: "Belgium", pattern: /\b(?:belgium|belgi[eë]|belgique)\b/i } },
  br: { currency: "BRL" },
  ca: { currency: "CAD", qualifier: { label: "Canada", pattern: /\bcanada\b/i } },
  ch: { currency: "CHF" },
  de: { currency: "EUR" },
  es: { currency: "EUR" },
  fr: { currency: "EUR" },
  gb: {
    currency: "GBP",
    qualifier: {
      label: "UK",
      pattern: /\b(?:united kingdom|great britain|uk|england|scotland|wales|northern ireland)\b/i
    }
  },
  in: { currency: "INR", qualifier: { label: "India", pattern: /\bindia\b/i } },
  it: { currency: "EUR" },
  mx: { currency: "MXN" },
  nl: { currency: "EUR", qualifier: { label: "Netherlands", pattern: /\b(?:netherlands|nederland)\b/i } },
  nz: { currency: "NZD", qualifier: { label: "New Zealand", pattern: /\bnew zealand\b/i } },
  pl: { currency: "PLN", qualifier: { label: "Poland", pattern: /\b(?:poland|polska)\b/i } },
  sg: { currency: "SGD", qualifier: { label: "Singapore", pattern: /\bsingapore\b/i } },
  us: { currency: "USD" },
  za: { currency: "ZAR", qualifier: { label: "South Africa", pattern: /\bsouth africa\b/i } }
};

const adzunaJob = z.object({
  id: required, title: required, description: text, created: date, redirect_url: required,
  company: z.object({ display_name: required }), location: nested({ display_name: text, area: texts }),
  category: nested({ label: text, tag: text }), contract_type: text, contract_time: text,
  salary_min: amount, salary_max: amount
});

function adzunaCandidate(raw: z.output<typeof adzunaJob>, country: string): SourceCandidate {
  const { currency, qualifier } = adzunaMarkets[country.toLowerCase()] ?? { currency: "USD" };
  const place = cleanText(raw.location.display_name ?? raw.location.area.join(", "));
  const location = !qualifier || qualifier.pattern.test(place)
    ? place
    : [place, qualifier.label].filter(Boolean).join(", ");
  const sourceTags = [raw.category.label, raw.category.tag, raw.contract_type, raw.contract_time]
    .map(cleanText).filter(Boolean);

  return {
    id: `adzuna-${raw.id}`,
    title: raw.title,
    company: raw.company.display_name,
    location,
    postedAt: raw.created,
    source: "Adzuna",
    sourceUrl: withoutTracking(raw.redirect_url),
    attributionLabel: "Adzuna",
    termsProfile: "attribution-required",
    description: raw.description,
    sourceTags,
    employmentType: raw.contract_type ?? raw.contract_time,
    salary: normalizeSalary(raw.salary_min, raw.salary_max, currency),
    // Adzuna supplies a snippet; use it for classification but never publish it.
    finish: (job) => ({ ...job, summary: summarizeAdzunaListing(job, location, sourceTags), description: undefined })
  };
}

function withoutTracking(value: string) {
  const href = cleanUrl(value);
  if (!href) return undefined;
  const url = new URL(href);
  url.searchParams.delete("utm_medium");
  url.searchParams.delete("utm_source");
  return url.toString();
}

function summarizeAdzunaListing(job: Job, location: string, sourceTags: string[]) {
  const labels = sourceTags.map(contextLabel);
  const context = [
    location,
    ...labels.filter((label, index) => labels.findIndex(sameText(label)) === index).slice(0, 2),
    ...job.platforms.map((platform) => `${platform} platform`).slice(0, 2),
    ...job.tools.slice(0, 2)
  ].filter(Boolean);
  const detail = context.length > 0 ? `: ${[...new Set(context)].join(" · ")}.` : ".";
  return `Adzuna listing preview for ${job.company.replace(/\.+$/, "")}${detail} Full description is available on the source posting.`;
}

const sameText = (label: string) => (other: string) => normalizeSearchText(other) === normalizeSearchText(label);

function contextLabel(tag: string) {
  const label = cleanText(tag.replace(/[_-]+/g, " "));
  return label === label.toLowerCase() ? label.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : label;
}

function adzunaSearches(url: string) {
  const { ADZUNA_APP_ID: appId, ADZUNA_APP_KEY: appKey } = process.env;
  if (!appId || !appKey) throw new Error("ADZUNA_APP_ID and ADZUNA_APP_KEY are required");

  const queries = getCsvConfig("JOB_ADZUNA_QUERIES", defaultEndpointSearchQueries);
  return getCsvConfig("JOB_ADZUNA_COUNTRIES", ["us"]).flatMap((country) => {
    const key = `JOB_ADZUNA_${country.toUpperCase()}`;
    return getCsvConfig(`${key}_QUERIES`, queries).map((query) => ({
      country,
      query,
      url: buildUrl(url.replace("{country}", encodeURIComponent(country)).replace("{page}", "1"), {
        app_id: appId,
        app_key: appKey,
        results_per_page: 25,
        what: query,
        where: process.env[`${key}_WHERE`]?.trim(),
        "content-type": "application/json"
      })
    }));
  });
}

export const publicJobBoardProviders = [
  singleRequestBoard("remoteok", "Remote OK", "https://remoteok.com/api", rows(remoteOkJob)),
  singleRequestBoard("remotive", "Remotive", "https://remotive.com/api/remote-jobs",
    z.object({ jobs: rows(remotiveJob) }).transform(({ jobs }) => jobs)),
  singleRequestBoard("arbeitnow", "Arbeitnow", "https://www.arbeitnow.com/api/job-board-api",
    z.object({ data: rows(arbeitnowJob) }).transform(({ data }) => data)),
  singleRequestBoard("jobicy", "Jobicy", "https://jobicy.com/api/v2/remote-jobs?count=50&industry=engineering",
    z.object({ jobs: rows(jobicyJob) }).transform(({ jobs }) => jobs)),
  {
    id: "muse",
    displayName: "The Muse",
    defaultUrl: "https://www.themuse.com/api/public/jobs?category=Computer%20and%20IT&page={page}",
    fetchJobs: ({ url, fetchedAt }) => collectJobs({
      label: "The Muse",
      fetchedAt,
      targets: Array.from({ length: getPositiveInteger(process.env.JOB_MUSE_PAGES, 5) }, (_, index) => index + 1),
      describe: (page) => `page ${page}`,
      onFailure: "abort",
      load: async (page) => (await fetchJson(
        "The Muse", musePageUrl(url, page), z.object({ results: rows(museJob) })
      )).results
    })
  },
  {
    id: "adzuna",
    displayName: "Adzuna",
    defaultUrl: "https://api.adzuna.com/v1/api/jobs/{country}/search/{page}",
    fetchJobs: async ({ url, fetchedAt }) => collectJobs({
      label: "Adzuna",
      fetchedAt,
      targets: adzunaSearches(url),
      describe: ({ country, query }) => `${country} query ${query}`,
      onFailure: "skip",
      load: async (search) => (await fetchJson("Adzuna", search.url, z.object({ results: rows(adzunaJob) })))
        .results.map((raw) => adzunaCandidate(raw, search.country))
    })
  }
] as const satisfies readonly ProviderAdapter[];
