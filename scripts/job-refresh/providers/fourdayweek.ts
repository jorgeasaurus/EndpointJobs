import { z } from "zod";

import { clean, positive, requiredClean } from "../board-wire";
import type { SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import { collectSearchPages, remoteBoardQueries } from "../search-pages";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  formatSlugLabel,
  fullAmountSalary,
  getBoundedInteger,
  getCsvConfig,
  normalizeEmploymentTypeLabel,
  normalizeSalary,
  parseDateLike,
  parseWorkplace
} from "../shared";
import { flag, lenientList, names, required, rows, text } from "../wire";

const pageSize = 25;

const place = z.object({ city: text, state: text, country: text })
  .transform(({ city, state, country }) => cleanText([city, state, country].filter(Boolean).join(", ")));

const cents = positive.transform((value) => value && value / 100);

const fourDayWeekJob = z.object({
  id: text, title: requiredClean, url: required, company: z.object({ name: requiredClean }), description: text,
  category: text, role: text, level: text, contract_type: text, schedule_type: text, work_arrangement: text,
  locations: lenientList(place), skills: names, stack: names, tools: names, salary_min: cents, salary_max: cents,
  salary_currency: clean, salary_period: clean, posted_at: text, expires_at: text
}).transform((raw): SourceCandidate => {
  const sourceUrl = cleanUrl(raw.url) ?? "";
  const places = [...new Set(raw.locations.filter(Boolean))].slice(0, 3);
  return {
    id: buildStableJobId("fourdayweek", raw.company.name, raw.title, raw.id ?? sourceUrl),
    title: raw.title,
    company: raw.company.name,
    location: places.join("; ") || formatSlugLabel(raw.work_arrangement) || "Unknown",
    workplace: parseWorkplace(raw.work_arrangement),
    postedAt: parseDateLike(raw.posted_at),
    lifetime: { kind: "closes", at: parseDateLike(raw.expires_at) },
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
  fetchJobs: ({ url, fetchedAt }) => collectSearchPages({
    label: "4 Day Week",
    fetchedAt,
    queries: getCsvConfig("JOB_FOURDAYWEEK_QUERIES", remoteBoardQueries),
    maxPages: getBoundedInteger(process.env.JOB_FOURDAYWEEK_MAX_PAGES, 1, 1, 2),
    onFailure: { kind: "skip-until-throttled" },
    load: async ({ query, page }) => {
      const { data, has_more: more } = await fetchJson(
        "4 Day Week",
        buildUrl(url, { q: query, limit: pageSize, page }),
        z.object({ data: rows(fourDayWeekJob), has_more: flag })
      );
      return { candidates: data, hasMore: more && data.length >= pageSize };
    }
  })
};
