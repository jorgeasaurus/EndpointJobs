import { z } from "zod";

import { collectJobs, type SourceCandidate } from "../collect";
import { fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  formatSlugLabel,
  fullAmountSalary,
  getCsvConfig,
  normalizeEmploymentTypeLabel,
  parseDateLike
} from "../shared";
import { flag, lenientList, nested, required, rows, text, texts } from "../wire";

const defaultRecruiteeAccounts = [
  "callista",
  "swordtech",
  "foodji",
  "tytantechnologiesgmbh",
  "intersnackitkg",
  "envipco",
  "entyre"
];

const date = z.string().transform(parseDateLike).optional().catch(undefined);
const prose = text.transform((value) => value?.trim() ? value : undefined);
const numeric = z.coerce.number().positive().optional().catch(undefined);

const recruiteePlace = z.object({ name: text, city: text, state: text, country: text }).transform((raw) =>
  [...new Set([raw.city, raw.state, raw.country].map(cleanText).filter(Boolean))].join(", ") || cleanText(raw.name));

const recruiteeSalary = nested({ min: numeric, max: numeric, currency: text, period: text }).transform((raw) => {
  const salary = fullAmountSalary(raw.min, raw.max, cleanText(raw.currency).toUpperCase());
  const period = formatSlugLabel(raw.period).toLowerCase();
  return salary && period ? { ...salary, label: `${salary.label} / ${period}` } : salary;
});

const recruiteeOffer = z.object({
  title: required, status: z.literal("published"), slug: text, company_name: text,
  careers_url: text, careers_apply_url: text, published_at: date, created_at: date, updated_at: date, close_at: date,
  department: text, category_code: text, experience_code: text, employment_type_code: text, country_code: text,
  tags: texts, location: text, locations: lenientList(recruiteePlace), remote: flag, hybrid: flag, on_site: flag,
  description: prose, requirements: prose, salary: recruiteeSalary,
  translations: z.record(z.string(), nested({ description: prose, requirements: prose })).catch({})
});
type RecruiteeOffer = z.output<typeof recruiteeOffer>;

function recruiteeCandidate(raw: RecruiteeOffer, account: string): SourceCandidate[] {
  const title = cleanText(raw.title);
  const company = cleanText(raw.company_name) || formatSlugLabel(account);
  const sourceUrl = cleanUrl(raw.careers_url)
    ?? (raw.slug && `https://${encodeURIComponent(account)}.recruitee.com/o/${encodeURIComponent(raw.slug)}`);
  if (!sourceUrl) return [];

  const places = raw.locations.filter(Boolean);

  return [{
    id: buildStableJobId("recruitee", account, title, sourceUrl),
    title,
    company,
    location: places.length > 1 ? [...new Set(places)].join("; ") : cleanText(raw.location) || places[0],
    workplace: offeredWorkplace(raw),
    postedAt: raw.published_at ?? raw.created_at ?? raw.updated_at,
    lifetime: { kind: "capped", at: raw.close_at },
    source: "Recruitee",
    sourceUrl,
    applyUrl: raw.careers_apply_url,
    attributionLabel: `Recruitee / ${company}`,
    termsProfile: "public-api",
    description: describeOffer(raw),
    sourceTags: [
      raw.department, raw.category_code, raw.experience_code, raw.employment_type_code, raw.country_code, ...raw.tags
    ],
    haystackParts: [raw.country_code, ...places],
    salary: raw.salary,
    employmentType: normalizeEmploymentTypeLabel(raw.employment_type_code)
  }];
}

/** Fills whatever the offer leaves blank, always from the same translation. */
function describeOffer({ description, requirements, translations }: RecruiteeOffer) {
  const translated = Object.values(translations).find((entry) => entry.description ?? entry.requirements);
  return [description ?? translated?.description, requirements ?? translated?.requirements]
    .filter(Boolean)
    .join("\n\n");
}

/** An offer may allow several arrangements; the most flexible one wins. */
function offeredWorkplace({ remote, hybrid, on_site: onSite }: RecruiteeOffer) {
  if (remote) return "Remote";
  if (hybrid) return "Hybrid";
  return onSite ? "On-site" : undefined;
}

export const recruiteeProvider: ProviderAdapter<"recruitee"> = {
  id: "recruitee",
  displayName: "Recruitee",
  defaultUrl: "https://{account}.recruitee.com/api/offers",
  fetchJobs: ({ url, fetchedAt }) => collectJobs({
    label: "Recruitee",
    fetchedAt,
    targets: getCsvConfig("JOB_RECRUITEE_ACCOUNTS", defaultRecruiteeAccounts),
    describe: (account) => account,
    onFailure: { kind: "skip" },
    load: async (account) => (await fetchJson(
      `Recruitee ${account}`,
      url.replace("{account}", encodeURIComponent(account)),
      z.object({ offers: rows(recruiteeOffer) })
    )).offers.flatMap((offer) => recruiteeCandidate(offer, account))
  })
};
