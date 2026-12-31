import { z } from "zod";

import { clean, oneOrMany, positive, requiredClean } from "../board-wire";
import { collectJobs, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { remoteBoardQueries } from "../search-pages";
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
import { lenientList, rows, text, texts } from "../wire";

/** Unix seconds or milliseconds, or a date string. */
const timestamp = z.union([
  z.coerce.number().positive().max(8.64e15)
    .transform((value) => new Date(value < 1e12 ? value * 1000 : value).toISOString()),
  z.string().transform(parseDateLike)
]).optional().catch(undefined);

const place = z.union([
  requiredClean,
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
  return {
    id: buildStableJobId("himalayas", raw.companyName, raw.title, sourceUrl),
    title: raw.title,
    company: raw.companyName,
    location: [...new Set(raw.locationRestrictions.filter(Boolean))].join("; ") || "Worldwide",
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
  fetchJobs: ({ url, fetchedAt }) => collectJobs({
    label: "Himalayas",
    fetchedAt,
    targets: getCsvConfig("JOB_HIMALAYAS_QUERIES", remoteBoardQueries),
    describe: (query) => `query ${query}`,
    onFailure: { kind: "skip-until-throttled" },
    load: async (query) => (await fetchJson(
      "Himalayas",
      buildUrl(url, { q: query, sort: "recent", limit: 20, page: 1 }),
      z.object({ jobs: rows(himalayasJob) })
    )).jobs
  })
};
