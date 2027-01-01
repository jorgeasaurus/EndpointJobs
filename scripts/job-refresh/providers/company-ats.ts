import { z } from "zod";

import { collectJobs, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  buildProviderJobId,
  cleanText,
  getCsvConfig,
  stripHtml
} from "../shared";
import { date, required, rows, text } from "../wire";
import { workdayProvider } from "./workday";

const defaultAmazonQueries = [
  "macOS Client Engineering",
  "systems engineer macOS",
  "client engineering",
  "endpoint engineer",
  "intune engineer",
  "end user computer"
];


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

function parseSite(entry: string): Site {
  const [name, url, queries] = entry.split("|");
  if (!name || !url || !queries) throw new Error(`Invalid JOB_ACTIVATE_SITES entry: ${entry}`);
  return { name: cleanText(name), url: cleanText(url), queries: queries.split(";").map(cleanText).filter(Boolean) };
}

/** Reads `Name|url|query;query` entries separated by `;;` and returns one search per query. */
function activateSearches(defaultSite: Site): SiteSearch[] {
  const configured = process.env.JOB_ACTIVATE_SITES;
  const sites = configured
    ? configured.split(";;").map((entry) => entry.trim()).filter(Boolean).map(parseSite)
    : [defaultSite];
  return sites.flatMap(({ name, url, queries }) => queries.map((query) => ({ name, url, query })));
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
    id: buildProviderJobId("activate", name, id),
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
      onFailure: "abort",
      load: async (query) => (await fetchJson(
        "Amazon Jobs",
        buildUrl(url, { base_query: query, offset: 0, result_limit: 25 }),
        z.object({ jobs: rows(amazonJob) })
      )).jobs
    })
  },
  workdayProvider,
  {
    id: "activate",
    displayName: "Activate",
    defaultUrl: "https://jobs.cardinalhealth.com/search/searchresultslist",
    fetchJobs: async ({ url, fetchedAt }) => collectJobs({
      label: "Activate",
      fetchedAt,
      targets: activateSearches({
        name: "Cardinal Health",
        url,
        queries: ["Senior Engineer, IT Client Services", "IT Client Services", "Endpoint"]
      }),
      describe: ({ name, query }) => `${name} query ${query}`,
      onFailure: "abort",
      load: searchActivate
    })
  }
] as const satisfies readonly ProviderAdapter[];
