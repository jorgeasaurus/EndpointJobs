import { z } from "zod";

import type { Workplace } from "../../../src/types/job";
import { collectPages, mentions429, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { remoteBoardQueries } from "../search-config";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  formatSlugLabel,
  fullAmountSalary,
  getClampedInteger,
  getCsvConfig,
  normalizeEmploymentTypeLabel,
  normalizeSalary
} from "../shared";
import { clean, date, isTrue, lenientList, positive, present, required, requiredClean, rows, text } from "../wire";

const workplaces = new Map<string, Workplace>([
  ["remote", "Remote"],
  ["hybrid", "Hybrid"],
  ["onsite", "On-site"],
  ["on-site", "On-site"],
  ["on_site", "On-site"]
]);

/** What a row needs to count towards the page size, whether or not it can be published. */
const listedRow = z.looseObject({ title: present, url: present, company: z.looseObject({ name: present }) });

const place = z.object({ city: text, state: text, country: text })
  .transform(({ city, state, country }) => cleanText([city, state, country].filter(Boolean).join(", ")));

const names = lenientList(z.object({ name: requiredClean }).transform(({ name }) => name));
const cents = positive.transform((value) => value && value / 100);

const fourDayWeekJob = z.object({
  id: text, title: requiredClean, url: required, company: z.object({ name: requiredClean }), description: text,
  category: text, role: text, level: text, contract_type: text, schedule_type: text, work_arrangement: text,
  locations: lenientList(place), skills: names, stack: names, tools: names, salary_min: cents, salary_max: cents,
  salary_currency: clean, salary_period: clean, posted_at: date, expires_at: date
}).transform((raw): SourceCandidate => {
  const sourceUrl = cleanUrl(raw.url) ?? "";
  const places = [...new Set(raw.locations.filter(Boolean))].slice(0, 3);
  const location = places.join("; ") || formatSlugLabel(raw.work_arrangement) || "Unknown";
  return {
    id: buildStableJobId("fourdayweek", raw.company.name, raw.title, raw.id ?? sourceUrl),
    title: raw.title,
    company: raw.company.name,
    location,
    workplace: workplaces.get(cleanText(raw.work_arrangement).toLowerCase()),
    postedAt: raw.posted_at,
    lifetime: { kind: "closes", at: raw.expires_at },
    source: "4 Day Week",
    sourceUrl,
    attributionLabel: "4dayweek.io",
    termsProfile: "attribution-required",
    description: raw.description,
    sourceTags: [
      raw.category,
      raw.role,
      raw.level,
      raw.contract_type,
      raw.schedule_type,
      raw.work_arrangement,
      ...raw.tools,
      ...raw.skills,
      ...raw.stack
    ].map(cleanText),
    // Relevance phrases can span neighbouring fields, so this order decides which jobs match.
    haystackParts: [
      ...raw.tools,
      ...raw.skills,
      ...raw.stack,
      raw.category,
      raw.role,
      raw.level,
      raw.schedule_type,
      location
    ],
    salary: annualSalary(raw),
    employmentType: normalizeEmploymentTypeLabel(raw.contract_type)
  };
});

type SalaryFields = { salary_min?: number; salary_max?: number; salary_currency: string; salary_period: string };

function annualSalary({ salary_min: min, salary_max: max, ...raw }: SalaryFields) {
  if (!["", "year", "annual"].includes(raw.salary_period.toLowerCase())) return undefined;
  const currency = raw.salary_currency.toUpperCase();
  if (!currency) return normalizeSalary(min, max);
  if (currency === "USD") return normalizeSalary(min, max, currency, "source");
  const salary = fullAmountSalary(min, max, currency);
  if (!salary) return undefined;
  const { label, ...range } = salary;
  return { ...range, currencySource: "source" as const, label };
}

export const fourdayweekProvider: ProviderAdapter<"fourdayweek"> = {
  id: "fourdayweek",
  displayName: "4 Day Week",
  defaultUrl: "https://4dayweek.io/api/v2/jobs",
  fetchJobs: ({ url, fetchedAt }) => {
    const maxPages = getClampedInteger(process.env.JOB_FOURDAYWEEK_MAX_PAGES, 1, 1, 2);
    const limit = getClampedInteger(process.env.JOB_FOURDAYWEEK_LIMIT, 25, 1, 100);
    return collectPages({
      label: "4 Day Week",
      fetchedAt,
      queries: getCsvConfig("JOB_FOURDAYWEEK_QUERIES", remoteBoardQueries),
      describe: (query) => `query ${query}`,
      onFailure: { isThrottled: mentions429 },
      load: async ({ query, page }) => {
        const { data, has_more: more } = await fetchJson(
          "4 Day Week",
          buildUrl(url, { q: query, limit, page }),
          z.object({ data: rows(listedRow), has_more: isTrue })
        );
        const hasMore = more && page < maxPages && data.length >= limit;
        return { candidates: rows(fourDayWeekJob).parse(data), hasMore };
      }
    });
  }
};
