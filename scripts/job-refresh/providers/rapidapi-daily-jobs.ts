import { z } from "zod";

import { collectPages, type SourceCandidate } from "../collect";
import { formatQualifiedCountry, joinUniqueLocationParts, qualifyLocationForCountry } from "../country-location";
import { marketOf, prioritizeRapidApiCountryCodes } from "../high-volume-countries";
import { buildUrl, HttpError } from "../http";
import type { ProviderAdapter, ProviderFetchContext } from "../provider";
import {
  addDays,
  buildStableJobId,
  cleanText,
  cleanUrl,
  formatProviderError,
  formatSlugLabel,
  getCsvConfig,
  getNonNegativeInteger,
  getPositiveInteger,
  normalizeFirstEmploymentType,
  normalizeSalary,
  parseDateLike,
  summarize,
  toArray
} from "../shared";
import { flag, lenientList, nested, oneOrMany, rawDate, required, text } from "../wire";
import { rapidApiHeaders, workplaceMentionedIn } from "./rapidapi";

const maxPageSize = 10;
const refreshesPerMonth = 31;

const labels = oneOrMany(required);
const money = z.union([z.number(), z.string().transform((value) => Number(value.replace(/[$,]/g, "")))])
  .pipe(z.number()).optional().catch(undefined);

const firstPosting = z.unknown().optional().transform((value) => toArray(value).find(Boolean));

const structuredPosting = nested({
  title: text, url: text, description: text, datePosted: rawDate, validThrough: rawDate, salaryCurrency: text,
  employmentType: labels,
  baseSalary: nested({ currency: text, value: nested({ minValue: money, maxValue: money }) }),
  hiringOrganization: nested({ name: text }),
  jobLocation: oneOrMany(z.object({
    name: text,
    address: nested({ addressLocality: text, addressRegion: text, addressCountry: text })
  }))
});

const dailyJob = z.object({
  portal: text, source: text, dateCreated: rawDate, dateExpired: rawDate, dateActive: rawDate, isDirect: flag,
  minSalary: money, maxSalary: money, title: text, company: text, countryCode: text, state: text, city: text,
  industry: text, department: text, occupation: text, skills: labels, careerLevel: labels,
  workPlace: labels, workType: labels, contractType: labels,
  url: text, applyUrl: text, externalApplyUrl: text, jobUrl: text,
  jsonLD: firstPosting.pipe(structuredPosting)
});

type DailyJob = z.output<typeof dailyJob>;

/**
 * Whether a raw row fills in a title, a company and a URL, with any type of value.
 * A page without such a row ends a country's search, so this decides how many requests are spent.
 */
const namesJob = z.object({
  title: flag, company: flag, url: flag, applyUrl: flag, externalApplyUrl: flag, jobUrl: flag,
  jsonLD: firstPosting.pipe(nested({ title: flag, url: flag, hiringOrganization: nested({ name: flag }) }))
}).refine(({ jsonLD, ...raw }) =>
  [raw.title, jsonLD.title].some(Boolean)
  && [raw.company, jsonLD.hiringOrganization.name].some(Boolean)
  && [raw.url, raw.applyUrl, raw.externalApplyUrl, raw.jobUrl, jsonLD.url].some(Boolean));

const dailyPage = z.object({
  result: lenientList(z.unknown().refine((row) => namesJob.safeParse(row).success).pipe(dailyJob))
});

function toCandidate(raw: DailyJob): SourceCandidate {
  const { jsonLD } = raw;
  const title = cleanText(raw.title ?? jsonLD.title);
  const company = cleanText(raw.company ?? jsonLD.hiringOrganization.name);
  const location = jobLocation(raw);
  const sourceUrl = [raw.externalApplyUrl, raw.applyUrl, raw.jobUrl, raw.url, jsonLD.url].map(cleanUrl).find(Boolean);

  return {
    id: buildStableJobId("rapidapi", company, title, sourceUrl ?? ""),
    title,
    company,
    location,
    workplace: workplaceMentionedIn([...raw.workPlace, location, jsonLD.description]),
    postedAt: [jsonLD.datePosted, raw.dateActive, raw.dateCreated].map(parseDateLike).find(Boolean),
    lifetime: { kind: "closes", at: parseDateLike(raw.dateExpired ?? jsonLD.validThrough) },
    source: "RapidAPI Daily International Jobs",
    sourceUrl,
    attributionLabel: "Daily International Jobs via RapidAPI",
    termsProfile: "partner-terms",
    description: jsonLD.description,
    sourceTags: [
      raw.portal,
      raw.source,
      raw.industry,
      raw.department,
      raw.occupation,
      ...[raw.workPlace, raw.workType, raw.contractType, raw.careerLevel, raw.skills].flat().map(formatSlugLabel)
    ],
    haystackParts: [raw.portal, raw.source, raw.isDirect ? "direct" : undefined],
    salary: jobSalary(raw),
    employmentType: normalizeFirstEmploymentType([...jsonLD.employmentType, ...raw.workType, ...raw.contractType])
  };
}

function jobLocation({ city, state, countryCode, jsonLD }: DailyJob) {
  const structured = jsonLD.jobLocation.map(({ name, address }) => {
    const country = address.addressCountry ?? countryCode;
    return cleanText(name)
      ? qualifyLocationForCountry(cleanText(name), country)
      : joinUniqueLocationParts([address.addressLocality, address.addressRegion, formatQualifiedCountry(country)]);
  });
  return joinUniqueLocationParts([city, state, formatQualifiedCountry(countryCode)])
    || structured.filter(Boolean).slice(0, 2).join("; ");
}

function jobSalary({ minSalary, maxSalary, jsonLD: { baseSalary, salaryCurrency } }: DailyJob) {
  const salary = normalizeSalary(minSalary ?? baseSalary.value.minValue, maxSalary ?? baseSalary.value.maxValue);
  const currency = cleanText(salaryCurrency ?? baseSalary.currency);
  return salary && currency ? { ...salary, currency } : salary;
}

function searchFor(country: string) {
  const { daily } = marketOf(country);
  // Techmap reads commas as OR, so extra terms do not cost extra requests.
  const titles = daily.titleEnvs.reduceRight((fallback, env) => getCsvConfig(env, fallback), daily.defaultTitles);
  const everywhere = getCsvConfig("JOB_RAPIDAPI_QUERIES", []);
  return {
    country,
    hasSalary: process.env[daily.salaryEnv] || daily.requiresSalary,
    titles: (everywhere.length > 0 ? everywhere : titles).join(","),
    maxPages: daily.pageEnvs.reduceRight((fallback, env) => getPositiveInteger(process.env[env], fallback), 1)
  };
}

function dateWindow(fetchedAt: Date) {
  const dateCreated = process.env.JOB_RAPIDAPI_DATE_CREATED?.trim();
  if (dateCreated) return { dateCreated };
  const lookbackDays = getPositiveInteger(process.env.JOB_RAPIDAPI_LOOKBACK_DAYS, 30);
  return {
    dateCreatedMin: addDays(fetchedAt, -lookbackDays).toISOString().slice(0, 10),
    dateCreatedMax: fetchedAt.toISOString().slice(0, 10)
  };
}

function pageUrl(url: string, fetchedAt: Date, search: ReturnType<typeof searchFor>, page: number) {
  const { JOB_RAPIDAPI_PAGE_SIZE: pageSize, JOB_RAPIDAPI_QUERY_PARAM: queryParam } = process.env;
  return buildUrl(url, {
    format: "json",
    countryCode: search.country,
    hasSalary: search.hasSalary,
    page,
    ...dateWindow(fetchedAt),
    pageSize: pageSize && Math.min(maxPageSize, getPositiveInteger(pageSize, maxPageSize)),
    ...(search.titles ? { [queryParam?.trim() || "title"]: search.titles } : {})
  });
}

async function fetchPage(url: string, apiKey: string) {
  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      ...rapidApiHeaders("daily-international-job-postings.p.rapidapi.com", apiKey)
    }
  });
  if (response.status === 429) {
    // Release the connection before the retry delay.
    await response.body?.cancel();
    throw new Error("429 Too Many Requests");
  }
  if (!response.ok) {
    const detail = summarize(cleanText(await response.text()));
    throw new HttpError("RapidAPI Daily Jobs", response.status, response.statusText, detail);
  }
  const page = dailyPage.safeParse(await response.json());
  if (!page.success) throw new Error("RapidAPI Daily Jobs response was not an object");
  return page.data.result;
}

async function delay(ms: number) {
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}

/** True for a 429 that stands alone, so not for the digits inside a request ID. */
function isThrottled(error: unknown) {
  return /(?:^|\D)429(?:\D|$)/.test(formatProviderError(error));
}

/** Paces requests, retries a throttled one once, and counts every attempt against the run's cap. */
function budgetedClient(apiKey: string) {
  const { env } = process;
  const requestDelay = getNonNegativeInteger(env.JOB_RAPIDAPI_REQUEST_DELAY_MS, 650);
  const retryDelay = getNonNegativeInteger(env.JOB_RAPIDAPI_RETRY_DELAY_MS, Math.max(1500, requestDelay * 2));
  const monthlyBudget = getPositiveInteger(env.JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET, 2700);
  const runBudget = Math.max(1, Math.floor(monthlyBudget / refreshesPerMonth));
  const maxRequests = getPositiveInteger(env.JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN, runBudget);
  let requests = 0;

  function attempt(url: string) {
    requests += 1;
    return fetchPage(url, apiKey);
  }

  return {
    hasBudget: () => requests < maxRequests,
    async fetch(url: string) {
      if (requests > 0) await delay(requestDelay);
      try {
        return await attempt(url);
      } catch (error) {
        if (!isThrottled(error) || requests >= maxRequests) throw error;
        await delay(retryDelay);
        return attempt(url);
      }
    }
  };
}

/** Paid requests are capped, so no search starts once the budget is spent. */
function* affordableSearches(client: ReturnType<typeof budgetedClient>) {
  for (const country of prioritizeRapidApiCountryCodes(getCsvConfig("JOB_RAPIDAPI_COUNTRY_CODES", ["us"]))) {
    if (!client.hasBudget()) return;
    yield searchFor(country);
  }
}

async function fetchDailyJobs({ url, fetchedAt }: ProviderFetchContext) {
  const apiKey = process.env.RAPIDAPI_DAILY_JOBS_KEY;
  if (!apiKey) throw new Error("RAPIDAPI_DAILY_JOBS_KEY is required");

  const client = budgetedClient(apiKey);
  return collectPages({
    label: "RapidAPI Daily Jobs",
    fetchedAt,
    queries: affordableSearches(client),
    describe: ({ country, titles }) => `${country} [${titles}]`,
    onFailure: { isThrottled },
    load: async ({ query: search, page }) => {
      const found = await client.fetch(pageUrl(url, fetchedAt, search, page));
      return {
        candidates: found.map(toCandidate),
        hasMore: found.length > 0 && page < search.maxPages && client.hasBudget()
      };
    }
  });
}

export const rapidApiDailyJobsProvider: ProviderAdapter<"rapidapi"> = {
  id: "rapidapi",
  displayName: "RapidAPI Daily International Jobs",
  defaultUrl: "https://daily-international-job-postings.p.rapidapi.com/api/v2/jobs/search",
  fetchJobs: fetchDailyJobs
};
