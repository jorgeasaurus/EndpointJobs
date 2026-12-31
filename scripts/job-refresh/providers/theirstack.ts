import { z } from "zod";

import type { Seniority } from "../../../src/types/job";
import { collectJobs, type SourceCandidate } from "../collect";
import {
  formatQualifiedCountry,
  joinUniqueLocationParts,
  qualifyLocationForCountry,
  qualifyLocationSegments,
  resolveCountryQualifier
} from "../country-location";
import { partitionJobCountryCodes } from "../high-volume-countries";
import { fetchJson } from "../http";
import type { ProviderAdapter, ProviderFetchContext } from "../provider";
import { defaultEndpointSearchQueries, monitoredCompanyNames } from "../search-config";
import {
  cleanText,
  cleanUrl,
  formatProviderError,
  formatSlugLabel,
  getCsvConfig,
  getNonNegativeInteger,
  getPositiveInteger,
  normalizeFirstEmploymentType,
  normalizeSalary,
  parseDateLike
} from "../shared";
import { amount, flag, lenientList, required, rows, text, texts } from "../wire";
import { dateText, nestedOrList } from "../paid-wire";

const theirStackJob = z.object({
  id: required, job_title: required, company: text, company_domain: text,
  company_object: nestedOrList({ name: text, domain: text, technology_names: texts, technology_slugs: texts }),
  location: text, short_location: text, long_location: text, city: text, cities: texts,
  state_code: text, country: text, country_code: text,
  locations: lenientList(z.object({
    display_name: text, name: text, state: text, state_code: text, country_name: text, country_code: text
  })),
  date_posted: dateText, date_reposted: dateText, discovered_at: dateText, closed_at: dateText,
  description: text, final_url: text, url: text, source_url: text, remote: flag, hybrid: flag,
  employment_statuses: texts, min_annual_salary: amount, max_annual_salary: amount,
  min_annual_salary_usd: amount, max_annual_salary_usd: amount, salary_currency: text, salary_string: text,
  seniority: text, keyword_slugs: texts, technology_slugs: texts, matching_phrases: texts, matching_words: texts
});

type TheirStackJob = z.output<typeof theirStackJob>;

const seniorities = new Map<string, Seniority>([
  ["staff", "Staff"],
  ["principal", "Staff"],
  ["senior", "Senior"],
  ["junior", "Associate"],
  ["entry", "Associate"],
  ["c_level", "Lead"],
  ["mid_level", "Mid"],
  ["mid", "Mid"]
]);

function toCandidate(raw: TheirStackJob): SourceCandidate {
  return {
    id: `theirstack-${raw.id}`,
    title: cleanText(raw.job_title),
    company: cleanText(raw.company ?? raw.company_object.name),
    location: jobLocation(raw),
    workplace: raw.remote ? "Remote" : raw.hybrid ? "Hybrid" : undefined,
    postedAt: [raw.date_posted, raw.date_reposted, raw.discovered_at].map(parseDateLike).find(Boolean),
    source: "TheirStack",
    sourceUrl: [raw.final_url, raw.url, raw.source_url].map(cleanUrl).find(Boolean),
    attributionLabel: "TheirStack",
    termsProfile: "partner-terms",
    description: raw.description,
    sourceTags: [
      raw.seniority,
      raw.company_domain,
      raw.company_object.domain,
      ...raw.employment_statuses,
      ...raw.keyword_slugs,
      ...raw.technology_slugs,
      ...raw.company_object.technology_names,
      ...raw.company_object.technology_slugs,
      ...raw.matching_phrases,
      ...raw.matching_words
    ].map(formatSlugLabel),
    salary: jobSalary(raw),
    seniority: seniorities.get(raw.seniority?.trim().toLowerCase() ?? ""),
    employmentType: normalizeFirstEmploymentType(raw.employment_statuses)
  };
}

function jobSalary(raw: TheirStackJob) {
  const stated = cleanText(raw.salary_currency);
  const amounts = normalizeSalary(
    raw.min_annual_salary_usd ?? raw.min_annual_salary,
    raw.max_annual_salary_usd ?? raw.max_annual_salary
  );
  const label = amounts?.label ?? cleanText(raw.salary_string);
  if (!label) return undefined;

  const isStated = Boolean(stated) || (raw.min_annual_salary_usd ?? raw.max_annual_salary_usd) !== undefined;
  const currencySource: "source" | "default" = isStated ? "source" : "default";
  return { ...amounts, currency: stated || "USD", currencySource, label };
}

type PlaceCountry = { country_code?: string; country_name?: string };

/** Canada is absent on purpose: adding it changes which location text some published jobs show. */
const codesByName = new Map([["india", "in"], ["singapore", "sg"]]);

function countryKey({ country_code, country_name }: PlaceCountry) {
  const name = cleanText(country_name).toLowerCase();
  return cleanText(country_code).toLowerCase() || (codesByName.get(name) ?? name);
}

function qualify(place: string, { country_code, country_name }: PlaceCountry) {
  return qualifyLocationForCountry(place, country_code, country_name);
}

function isQualifiable({ country_code, country_name }: PlaceCountry) {
  return resolveCountryQualifier(country_code, country_name) !== undefined;
}

function placeInCountry(parts: Array<string | undefined>, country: PlaceCountry) {
  const place = joinUniqueLocationParts(parts);
  if (place && isQualifiable(country)) return qualify(place, country);
  return joinUniqueLocationParts([...parts, formatQualifiedCountry(country.country_code, country.country_name)]);
}

function jobLocation(raw: TheirStackJob) {
  const home: PlaceCountry = { country_code: raw.country_code, country_name: raw.country };
  const places = raw.locations.map((location) => {
    const country = countryKey(location) ? location : home;
    const display = cleanText(location.display_name);
    return display
      ? qualify(display, country)
      : placeInCountry([location.name, location.state_code ?? location.state], country);
  }).filter(Boolean);

  const direct = cleanText(raw.long_location ?? raw.location ?? raw.short_location);
  const countries = [home, ...raw.locations];
  const directMixesCountries = countries.some(isQualifiable)
    && (direct.includes(";") || new Set(countries.map(countryKey).filter(Boolean)).size > 1);
  if (places.length > 0 && (!direct || directMixesCountries)) return places.slice(0, 2).join("; ");
  if (direct) return qualify(direct, home);

  const cities = qualifyLocationSegments(raw.cities, home.country_code, home.country_name);
  return cities.slice(0, 2).join("; ") || placeInCountry([raw.city, raw.state_code], home);
}

function searchTheirStack({ url, fetchedAt }: ProviderFetchContext, companyNames?: string[]) {
  const apiKey = process.env.THEIRSTACK_API_KEY;
  if (!apiKey) throw new Error("THEIRSTACK_API_KEY is required");

  return collectJobs({
    label: companyNames ? "TheirStack company monitor" : "TheirStack",
    fetchedAt,
    targets: partitionJobCountryCodes(getCsvConfig("JOB_THEIRSTACK_COUNTRY_CODES", ["US"])),
    describe: (countryCodes) => countryCodes.join(","),
    onFailure: { kind: "abort" },
    load: async (countryCodes) => {
      const { data } = await fetchJson("TheirStack", url, z.object({ data: rows(theirStackJob) }), {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          include_total_results: false,
          job_country_code_or: countryCodes,
          job_title_or: getCsvConfig("JOB_THEIRSTACK_TITLE_QUERIES", defaultEndpointSearchQueries),
          limit: getPositiveInteger(process.env.JOB_THEIRSTACK_LIMIT, 25),
          page: 0,
          posted_at_max_age_days: getNonNegativeInteger(process.env.JOB_THEIRSTACK_MAX_AGE_DAYS, 30),
          property_exists_or: ["final_url", "company_object.domain"],
          company_name_or: companyNames
        })
      });
      const isClosed = ({ closed_at }: TheirStackJob) => new Date(closed_at ?? "") <= fetchedAt;
      return data.filter((job) => !isClosed(job)).map(toCandidate);
    }
  });
}

export const theirStackProvider: ProviderAdapter<"theirstack"> = {
  id: "theirstack",
  displayName: "TheirStack",
  defaultUrl: "https://api.theirstack.com/v1/jobs/search",
  fetchJobs: async (context) => {
    const roleJobs = await searchTheirStack(context);
    const companyNames = getCsvConfig("JOB_THEIRSTACK_COMPANY_NAMES", monitoredCompanyNames);
    if (companyNames.length === 0) return roleJobs;

    try {
      return [...roleJobs, ...await searchTheirStack(context, companyNames)];
    } catch (error) {
      console.warn(`Skipping TheirStack company monitor: ${formatProviderError(error)}`);
      return roleJobs;
    }
  }
};
