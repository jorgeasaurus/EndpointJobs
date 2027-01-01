import { z } from "zod";

import { collectPages, mentions429, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { remoteBoardQueries } from "../search-config";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  fullAmountSalary,
  getCsvConfig,
  normalizeEmploymentTypeLabel,
  normalizeSalary,
  parseDateLike
} from "../shared";
import { clean, lenientList, oneOrMany, positive, requiredClean, rows, text, texts } from "../wire";

/** Unix seconds or milliseconds, as a number or digits, or a date string. */
const timestamp = z.union([
  z.number(),
  z.string().regex(/^\s*\d+\s*$/).transform(Number),
  z.string().transform(parseDateLike)
]).transform((value) => {
  if (typeof value !== "number") return value;
  return value > 0 ? parseDateLike(value < 1e12 ? value * 1000 : value) : undefined;
}).optional().catch(undefined);

const place = z.union([
  z.string().transform(cleanText),
  z.object({ name: clean, alpha2: clean }).transform(({ name, alpha2 }) => name || alpha2)
]);

const himalayasJob = z.object({
  title: requiredClean, companyName: requiredClean, excerpt: text, description: text, employmentType: text,
  seniority: oneOrMany(text), categories: texts, parentCategories: texts, timezoneRestrictions: lenientList(text),
  locationRestrictions: lenientList(place), minSalary: positive, maxSalary: positive, salaryPeriod: clean,
  currency: clean, pubDate: timestamp, expiryDate: timestamp, applicationLink: text, guid: text
}).transform((raw): SourceCandidate => {
  const applyUrl = cleanUrl(raw.applicationLink);
  const sourceUrl = cleanUrl(raw.guid) ?? applyUrl ?? "";
  const location = [...new Set(raw.locationRestrictions.filter(Boolean))].join("; ") || "Worldwide";
  return {
    id: buildStableJobId("himalayas", raw.companyName, raw.title, sourceUrl),
    title: raw.title,
    company: raw.companyName,
    location,
    workplace: "Remote",
    postedAt: raw.pubDate,
    lifetime: { kind: "closes", at: raw.expiryDate },
    source: "Himalayas",
    sourceUrl,
    applyUrl,
    attributionLabel: "Himalayas",
    termsProfile: "attribution-required",
    description: [raw.excerpt, raw.description].filter(Boolean).join("\n\n"),
    sourceTags: [
      raw.employmentType,
      ...raw.seniority,
      ...raw.categories,
      ...raw.parentCategories,
      ...raw.timezoneRestrictions
    ].map(cleanText),
    // Relevance phrases can span neighbouring fields, so this order decides which jobs match.
    haystackParts: [raw.excerpt, ...raw.categories, ...raw.parentCategories, location],
    salary: annualSalary(raw),
    employmentType: normalizeEmploymentTypeLabel(raw.employmentType)
  };
});

type SalaryFields = { minSalary?: number; maxSalary?: number; salaryPeriod: string; currency: string };

function annualSalary({ minSalary, maxSalary, salaryPeriod, currency }: SalaryFields) {
  if (salaryPeriod && salaryPeriod.toLowerCase() !== "annual") return undefined;
  const code = currency.toUpperCase() || "USD";
  return code === "USD" ? normalizeSalary(minSalary, maxSalary) : fullAmountSalary(minSalary, maxSalary, code);
}

export const himalayasProvider: ProviderAdapter<"himalayas"> = {
  id: "himalayas",
  displayName: "Himalayas",
  defaultUrl: "https://himalayas.app/jobs/api/search",
  fetchJobs: ({ url, fetchedAt }) => collectPages({
    label: "Himalayas",
    fetchedAt,
    queries: getCsvConfig("JOB_HIMALAYAS_QUERIES", remoteBoardQueries),
    describe: (query) => `query ${query}`,
    onFailure: { isThrottled: mentions429 },
    load: async ({ query, page }) => {
      const { jobs } = await fetchJson(
        "Himalayas",
        buildUrl(url, { q: query, sort: "recent", limit: 20, page }),
        z.object({ jobs: rows(himalayasJob) })
      );
      return { candidates: jobs, hasMore: false };
    }
  })
};
