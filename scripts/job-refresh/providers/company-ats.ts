import { z } from "zod";

import { collectJobs, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  buildProviderJobId,
  cleanText,
  getCsvConfig,
  parseDateLike,
  stripHtml
} from "../shared";
import { names, nativeId, required, rows, text, texts } from "../wire";
import { workdayProvider } from "./workday";

const defaultAmazonQueries = [
  "macOS Client Engineering",
  "systems engineer macOS",
  "client engineering",
  "endpoint engineer",
  "intune engineer",
  "end user computer"
];

const date = z.string().transform(parseDateLike).optional().catch(undefined);

const amazonJob = z.object({
  id: required, title: required, job_path: required, company_name: text, location: text, normalized_location: text,
  posted_date: date, updated_time: date, description: text, description_short: text, basic_qualifications: text,
  preferred_qualifications: text, job_category: text, job_family: text, job_schedule_type: text,
  team: z.union([z.object({ label: required }).transform(({ label }) => label), text])
}).transform((raw): SourceCandidate => ({
  id: `amazon-${raw.id}`,
  title: raw.title,
  company: cleanText(raw.company_name) || "Amazon",
  location: raw.normalized_location ?? raw.location,
  postedAt: raw.posted_date ?? raw.updated_time,
  lifetime: { kind: "fetched" },
  source: "Amazon Jobs",
  sourceUrl: URL.parse(raw.job_path, "https://www.amazon.jobs")?.href,
  attributionLabel: "Amazon Jobs",
  termsProfile: "public-api",
  description: [
    raw.description, raw.description_short, raw.basic_qualifications, raw.preferred_qualifications
  ].join(" "),
  sourceTags: [raw.job_category, raw.job_family, raw.job_schedule_type, raw.team],
  employmentType: raw.job_schedule_type
}));

type Site = { name: string; url: string; queries: string[] };
type SiteSearch = { name: string; url: string; query: string };

function parseSite(envKey: string, entry: string): Site {
  const [name, url, queries] = entry.split("|");
  if (!name || !url || !queries) throw new Error(`Invalid ${envKey} entry: ${entry}`);
  return { name: cleanText(name), url: cleanText(url), queries: queries.split(";").map(cleanText).filter(Boolean) };
}

/** Reads `Name|url|query;query` entries separated by `;;` and returns one search per query. */
function siteSearches(envKey: string, defaultSite: Site): SiteSearch[] {
  const configured = process.env[envKey];
  const sites = configured
    ? configured.split(";;").map((entry) => entry.trim()).filter(Boolean).map((entry) => parseSite(envKey, entry))
    : [defaultSite];
  return sites.flatMap(({ name, url, queries }) => queries.map((query) => ({ name, url, query })));
}

const describeSearch = ({ name, query }: SiteSearch) => `${name} query ${query}`;

const jibeJob = z.object({
  data: z.object({
    slug: nativeId, title: required, req_id: nativeId.optional().catch(undefined), description: text,
    location_name: text, full_location: text, short_location: text, location_type: text, categories: names,
    tags2: texts, tags4: texts, employment_type: text, hiring_organization: text, source: text, posted_date: date,
    update_date: date, create_date: date, apply_url: text
  })
}).transform(({ data }) => data);

function jibeCandidate(raw: z.output<typeof jibeJob>, { name, url, query }: SiteSearch): SourceCandidate {
  const sourceUrl = new URL(`/jobs/${encodeURIComponent(raw.slug)}`, url).toString();

  return {
    id: buildProviderJobId("jibe", name, raw.req_id ?? raw.slug, sourceUrl),
    title: raw.title,
    company: cleanText(raw.hiring_organization ?? raw.source) || name,
    location: raw.location_name ?? raw.full_location ?? raw.short_location,
    postedAt: raw.posted_date ?? raw.update_date ?? raw.create_date,
    source: "Jibe",
    sourceUrl,
    applyUrl: raw.apply_url,
    attributionLabel: `Jibe / ${name}`,
    termsProfile: "public-api",
    description: raw.description,
    sourceTags: [...raw.categories, ...raw.tags2, ...raw.tags4, raw.location_type, raw.employment_type],
    relevanceOnlyParts: [query],
    employmentType: raw.employment_type
  };
}

/** Activate returns rendered search results, so each listing is read out of its markup. */
function activateCandidate(item: string, { name, url, query }: SiteSearch): SourceCandidate[] {
  const id = cleanText(item.match(/data-record-key="([^"]+)"/i)?.[1]);
  const title = stripHtml(item.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? "");
  const href = item.match(/<a[^>]+href="([^"]+)"[^>]*class="view-details-link"/i)?.[1];
  const sourceUrl = href && URL.parse(href, new URL(url).origin)?.href;
  if (!id || !title || !sourceUrl) return [];

  const locations = item.matchAll(
    /<div class="job-detail (?:city-state|country)-column">[\s\S]*?<dd>([\s\S]*?)<\/dd>/gi
  );
  return [{
    id: buildProviderJobId("activate", name, id, sourceUrl),
    title,
    company: name,
    location: Array.from(locations, ([, place = ""]) => stripHtml(place)).filter(Boolean).join(", "),
    lifetime: { kind: "fetched" },
    source: "Activate",
    sourceUrl,
    attributionLabel: `Activate / ${name}`,
    termsProfile: "public-api",
    description: cleanText(stripHtml(item)),
    descriptionFormat: "text",
    relevanceOnlyParts: [query]
  }];
}

async function searchActivate(search: SiteSearch) {
  const { jobsHtml } = await fetchJson(
    `Activate ${search.name}`,
    buildUrl(search.url, { Keyword: search.query }),
    z.object({ jobsHtml: z.string() }),
    {
      // The endpoint only answers requests that look like its own page's.
      headers: {
        accept: "application/json, text/javascript, */*; q=0.01",
        referer: new URL(search.url).origin,
        "user-agent": "Mozilla/5.0",
        "x-requested-with": "XMLHttpRequest"
      }
    }
  );
  return Array.from(jobsHtml.matchAll(/<li class="job-item[^"]*"[^>]*>[\s\S]*?<\/li>/gi))
    .flatMap(([item]) => activateCandidate(item, search));
}

export const companyAtsProviders = [
  {
    id: "amazon",
    displayName: "Amazon Jobs",
    defaultUrl: "https://www.amazon.jobs/en/search.json",
    fetchJobs: ({ url, fetchedAt }) => collectJobs({
      label: "Amazon Jobs",
      fetchedAt,
      targets: getCsvConfig("JOB_AMAZON_QUERIES", defaultAmazonQueries),
      describe: (query) => `query ${query}`,
      onFailure: { kind: "abort" },
      load: async (query) => (await fetchJson(
        "Amazon Jobs",
        buildUrl(url, { base_query: query, offset: 0, result_limit: 25 }),
        z.object({ jobs: rows(amazonJob) })
      )).jobs
    })
  },
  workdayProvider,
  {
    id: "jibe",
    displayName: "Jibe",
    defaultUrl: "https://careers.mheducation.com/api/jobs",
    fetchJobs: async ({ url, fetchedAt }) => collectJobs({
      label: "Jibe",
      fetchedAt,
      targets: siteSearches("JOB_JIBE_SITES", {
        name: "McGraw Hill",
        url,
        queries: ["Endpoint Engineering Lead", "Endpoint Engineer", "Jamf", "Intune"]
      }),
      describe: describeSearch,
      onFailure: { kind: "abort" },
      load: async (search) => (await fetchJson(
        `Jibe ${search.name}`, buildUrl(search.url, { keywords: search.query }), z.object({ jobs: rows(jibeJob) })
      )).jobs.map((raw) => jibeCandidate(raw, search))
    })
  },
  {
    id: "activate",
    displayName: "Activate",
    defaultUrl: "https://jobs.cardinalhealth.com/search/searchresultslist",
    fetchJobs: async ({ url, fetchedAt }) => collectJobs({
      label: "Activate",
      fetchedAt,
      targets: siteSearches("JOB_ACTIVATE_SITES", {
        name: "Cardinal Health",
        url,
        queries: ["Senior Engineer, IT Client Services", "IT Client Services", "Endpoint"]
      }),
      describe: describeSearch,
      onFailure: { kind: "abort" },
      load: searchActivate
    })
  }
] as const satisfies readonly ProviderAdapter[];
