import { z } from "zod";

import { serpApiJobSourceName } from "../../../src/lib/job-sources";
import type { Job } from "../../../src/types/job";
import { publish, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson, HttpError } from "../http";
import { correctVerifiedJobLocation } from "../location-corrections";
import type { ProviderAdapter, ProviderFetchContext } from "../provider";
import { nestedOrList } from "../paid-wire";
import { defaultCompanyJobQueries, defaultEndpointSearchQueries } from "../search-config";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  extractSalaryFromText,
  formatProviderError,
  getCsvConfig,
  getNonNegativeInteger,
  getPositiveInteger,
  normalizeEmploymentTypeLabel,
  parseRelativeAgeDate
} from "../shared";
import { flag, lenientList, required, text, texts } from "../wire";

type GoogleMarket = {
  code: string;
  currency: string;
  gl: string;
  googleDomain: string;
  /** English unless set. */
  hl?: string;
  location?: string;
};
type MarketQuery = GoogleMarket & { query: string };
/** Every search of a round, with its follow-up pages, runs before the next round. */
type Search = MarketQuery & { round: number; page: number; pageToken?: string };

const googleMarkets: readonly GoogleMarket[] = [
  { code: "us", currency: "USD", gl: "us", googleDomain: "google.com", location: "United States" },
  { code: "au", currency: "AUD", gl: "au", googleDomain: "google.com.au", location: "Australia" },
  { code: "ca", currency: "CAD", gl: "ca", googleDomain: "google.ca", location: "Canada" },
  { code: "gb", currency: "GBP", gl: "uk", googleDomain: "google.co.uk", location: "United Kingdom" }
];

/** Searched on every run; a market's query limit rotates through the rest. */
const pinnedQueries = new Set([
  "endpoint engineer",
  "endpoint administrator",
  "end user computing engineer",
  "digital workplace engineer",
  "zero-touch deployment",
  "powershell administrator"
]);

const googleJob = z.object({
  title: required, company_name: required, location: text, via: text, share_link: text, description: text,
  job_highlights: z.array(z.object({ items: z.array(z.string()) })).optional().catch(undefined),
  extensions: texts,
  detected_extensions: nestedOrList({ posted_at: text, schedule_type: text, salary: text, work_from_home: flag }),
  apply_options: lenientList(z.object({ link: text }))
});

const searchResponse = z.object({
  error: z.unknown().optional().transform((error) => error ? cleanText(error) : undefined),
  jobs_results: lenientList(googleJob.extend({ job_id: required })),
  serpapi_pagination: nestedOrList({ next_page_token: text })
});

const count = z.number().nonnegative();
const remainingSearches = z.union([
  z.object({ plan_searches_left: count }).transform((account) => account.plan_searches_left),
  z.object({ plan_searches_left: z.null().optional(), total_searches_left: count })
    .transform((account) => account.total_searches_left)
]);

const salaryCurrencies: ReadonlyArray<readonly [string, RegExp]> = [
  ["AUD", /A\$|\bAUD\b/i],
  ["CHF", /\bCHF\b/i],
  ["EUR", /€|\bEUR\b/i],
  ["GBP", /£|\bGBP\b/i],
  ["USD", /US\$|\bUSD\b/i]
];

function jobSalary(label: string, marketCurrency: string): Job["salary"] {
  if (!label) return undefined;
  const stated = salaryCurrencies.find(([, pattern]) => pattern.test(label))?.[0];
  const inDollars = label
    .replace(/\b(?:AUD|CHF|EUR|GBP|USD)\b/gi, "")
    .replace(/(?:A|US)\$/gi, "$")
    .replace(/[€£]/g, "$");
  return {
    ...extractSalaryFromText(inDollars),
    currency: stated ?? marketCurrency,
    currencySource: stated ? "source" : "default",
    label
  };
}

/** Google flattens the description, so put its highlights back on their own lines when each is found once, in order. */
function restoreLines(rawDescription = "", highlights: Array<{ items: string[] }> = []) {
  const description = rawDescription.replace(/\\r\\n|\\n|\\r/g, "\n");
  let restored = "";
  let end = 0;
  for (const item of highlights.flatMap(({ items }) => items).map((value) => value.trim()).filter(Boolean)) {
    const start = description.indexOf(item);
    if (start < end || start !== description.lastIndexOf(item)) return description;
    restored += `${description.slice(end, start)}\n\n${item}\n\n`;
    end = start + item.length;
  }
  return restored + description.slice(end);
}

function toCandidate(
  raw: z.output<typeof googleJob>,
  query: string,
  fetchedAt: Date,
  marketCurrency: string
): SourceCandidate {
  const { detected_extensions: detected } = raw;
  const title = cleanText(raw.title);
  const company = cleanText(raw.company_name);
  const location = cleanText(raw.location);
  const sourceUrl = [...raw.apply_options.map(({ link }) => link), raw.share_link].map(cleanUrl).find(Boolean) ?? "";
  const extensions = raw.extensions.map(cleanText);
  const detail = (value: string | undefined, pattern: RegExp) =>
    cleanText(value) || extensions.find((extension) => pattern.test(extension));
  const postedAt = detail(detected.posted_at, /ago|today|yesterday/i);

  return {
    id: buildStableJobId("serpapi", [company, location].filter(Boolean).join(" "), title, sourceUrl),
    title,
    company,
    location: correctVerifiedJobLocation(location, sourceUrl),
    workplace: detected.work_from_home ? "Remote" : undefined,
    postedAt: parseRelativeAgeDate(postedAt, fetchedAt),
    postedAtEvidence: postedAt,
    source: serpApiJobSourceName,
    sourceUrl,
    attributionLabel: "Google Jobs via SerpAPI",
    termsProfile: "partner-terms",
    description: restoreLines(raw.description, raw.job_highlights),
    sourceTags: [raw.via, detected.schedule_type, ...extensions],
    relevanceOnlyParts: [query],
    haystackParts: [raw.via],
    salary: jobSalary(detail(detected.salary, /[$€£]/) ?? "", marketCurrency),
    employmentType: normalizeEmploymentTypeLabel(
      detail(detected.schedule_type, /full-time|part-time|contract|temporary|intern/i)
    )
  };
}

export function normalizeSerpApiGoogleJob(raw: unknown, query: string, fetchedAt: Date, marketCurrency = "USD") {
  const parsed = googleJob.safeParse(raw);
  return parsed.success ? publish(toCandidate(parsed.data, query, fetchedAt, marketCurrency), fetchedAt) : null;
}

function configuredMarkets(): GoogleMarket[] {
  const codes = getCsvConfig("JOB_SERPAPI_COUNTRIES", []).map((code) => code.toLowerCase());
  if (codes.length === 0) return [singleMarket()];
  return [...new Set(codes)].map((code) => {
    const market = googleMarkets.find((candidate) => candidate.code === code);
    if (!market) throw new Error(`Unsupported JOB_SERPAPI_COUNTRIES entry: ${code}`);
    return market;
  });
}

function singleMarket(): GoogleMarket {
  const { JOB_SERPAPI_GL: gl = "us", JOB_SERPAPI_GOOGLE_DOMAIN: googleDomain = "google.com" } = process.env;
  const { JOB_SERPAPI_HL: hl, JOB_SERPAPI_LOCATION: location } = process.env;
  return { code: gl, currency: "USD", gl, googleDomain, hl, location };
}

function marketQueries(market: GoogleMarket, sharedQueries: string[], rotation: number): MarketQuery[] {
  const env = `JOB_SERPAPI_${market.code.toUpperCase()}`;
  const queries = getCsvConfig(`${env}_QUERIES`, sharedQueries);
  const configured = (process.env[`${env}_LOCATIONS`] ?? "").split("|").map((value) => value.trim()).filter(Boolean);
  const locations = configured.length > 0 ? configured : [market.location];
  const searches = locations.flatMap((location) => queries.map((query) => ({ ...market, location, query })));

  const limit = getPositiveInteger(process.env[`${env}_QUERY_LIMIT`], Infinity);
  if (searches.length <= limit) return searches;
  const pinned = searches.filter(({ query }) => pinnedQueries.has(query)).slice(0, limit);
  const slots = limit - pinned.length;
  if (slots === 0) return pinned;
  const rotating = searches.filter(({ query }) => !pinnedQueries.has(query));
  const start = (rotation * slots) % rotating.length;
  return [...pinned, ...[...rotating, ...rotating].slice(start, start + slots)];
}

async function searchBudget(apiKey: string) {
  const maxSearches = getPositiveInteger(process.env.JOB_SERPAPI_MAX_SEARCHES_PER_RUN, 28);
  if (process.env.JOB_SERPAPI_QUOTA_PREFLIGHT !== "true") return maxSearches;

  const accountUrl = buildUrl("https://serpapi.com/account.json", { api_key: apiKey });
  const remaining = Math.floor(await fetchJson("SerpAPI account preflight", accountUrl, remainingSearches));
  const reserve = getNonNegativeInteger(process.env.JOB_SERPAPI_MONTHLY_RESERVE, 100);
  const budget = Math.min(maxSearches, Math.max(0, remaining - reserve));
  console.log(`SerpAPI quota preflight allows ${budget} searches (${remaining} remaining, ${reserve} reserved)`);
  return budget;
}

async function fetchPage(url: string, apiKey: string, search: Search) {
  const searchUrl = new URL(url);
  const always = {
    engine: "google_jobs",
    api_key: apiKey,
    q: search.query,
    google_domain: search.googleDomain,
    gl: search.gl,
    hl: search.hl ?? "en",
    output: "json"
  };
  // Set here because `buildUrl` drops the blank value that an empty setting sends.
  for (const [name, value] of Object.entries(always)) searchUrl.searchParams.set(name, value);
  const optional = { location: search.location, next_page_token: search.pageToken };
  const page = await fetchJson("SerpAPI", buildUrl(searchUrl.toString(), optional), searchResponse);
  if (page.error === undefined) {
    const pageToken = page.jobs_results.length > 0 ? page.serpapi_pagination.next_page_token : undefined;
    return { found: page.jobs_results, pageToken };
  }
  if (/no results|hasn['’]t returned any results/i.test(page.error)) return { found: [], pageToken: undefined };
  throw new Error(`SerpAPI returned an error: ${page.error}`);
}

function isQuotaError(error: unknown) {
  return error instanceof HttpError && error.status === 429
    || /run out of searches|quota exhausted/i.test(formatProviderError(error));
}

const byRound = (a: Search, b: Search) => a.round - b.round;

/** Round one is every market's first query, round two every market's second, and so on. */
function plannedSearches(fetchedAt: Date): Search[] {
  const defaultQueries = [...new Set([...defaultEndpointSearchQueries, ...defaultCompanyJobQueries])];
  const sharedQueries = getCsvConfig("JOB_SERPAPI_QUERIES", defaultQueries);
  const daysSinceEpoch = Math.floor(fetchedAt.getTime() / 86_400_000);
  const rotation = getNonNegativeInteger(process.env.JOB_SERPAPI_ROTATION_INDEX, daysSinceEpoch);
  return configuredMarkets()
    .map((market) => marketQueries(market, sharedQueries, rotation))
    .flatMap((queries) => queries.map((query, round) => ({ ...query, round, page: 0 })))
    .sort(byRound);
}

async function fetchGoogleJobs({ url, fetchedAt }: ProviderFetchContext) {
  const apiKey = process.env.SERPAPI_API_KEY;
  if (!apiKey) throw new Error("SERPAPI_API_KEY is required");

  const queue = plannedSearches(fetchedAt);
  const maxPages = getPositiveInteger(process.env.JOB_SERPAPI_MAX_PAGES, 1);
  const maxSearches = await searchBudget(apiKey);
  const jobs: Array<Job | null> = [];
  const failures: unknown[] = [];
  let requests = 0;

  for (let search = queue.shift(); search; search = queue.shift()) {
    if (requests >= maxSearches) return jobs;
    requests += 1;
    const label = `${serpApiJobSourceName} market ${search.code} query ${search.query} page ${search.page}`;
    try {
      const { found, pageToken } = await fetchPage(url, apiKey, search);
      const candidates = found.map((job) => toCandidate(job, search.query, fetchedAt, search.currency));
      jobs.push(...candidates.map((candidate) => publish(candidate, fetchedAt)));
      console.log(`Fetched ${found.length} raw jobs from ${label}`);
      const page = search.page + 1;
      if (pageToken && page < maxPages) {
        queue.push({ ...search, page, pageToken });
        // Equal rounds keep their order, so this page runs after the rest of its round.
        queue.sort(byRound);
      }
    } catch (error) {
      console.warn(`${label} failed: ${formatProviderError(error)}`);
      if (isQuotaError(error)) return partialJobs(jobs, error);
      failures.push(error);
    }
  }

  if (failures.length > 0 && failures.length === requests) throw failures[0];
  return jobs;
}

/** Keeps what an exhausted quota already paid for. */
function partialJobs(jobs: Array<Job | null>, error: unknown) {
  const usable = jobs.filter((job) => job !== null);
  if (usable.length === 0) throw error;
  return usable;
}

export const serpApiProvider: ProviderAdapter<"serpapi"> = {
  id: "serpapi",
  displayName: serpApiJobSourceName,
  defaultUrl: "https://serpapi.com/search.json",
  fetchJobs: fetchGoogleJobs
};
