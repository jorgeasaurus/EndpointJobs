import { z } from "zod";

import { eachBoard, type SourceCandidate } from "../collect";
import { fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  buildStableJobId,
  cleanText,
  cleanUrl,
  flaggedWorkplace,
  formatSlugLabel,
  fullAmountSalary,
  normalizeEmploymentTypeLabel
} from "../shared";
import { clean, date, flag, lenientList, nested, required, rows, text, texts } from "../wire";

const defaultRecruiteeAccounts = [
  "callista",
  "swordtech",
  "foodji",
  "tytantechnologiesgmbh",
  "intersnackitkg",
  "envipco",
  "entyre"
];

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
  id: required.optional().catch(undefined), guid: text,
  title: required, status: clean.refine((status) => status.toLowerCase() === "published"),
  slug: text, company_name: text,
  careers_url: text, careers_apply_url: text, published_at: date, created_at: date, updated_at: date, close_at: date,
  department: text, category_code: text, experience_code: text, employment_type_code: text, country_code: text,
  tags: texts, location: text, locations: lenientList(recruiteePlace), remote: flag, hybrid: flag, on_site: flag,
  description: prose, requirements: prose, salary: recruiteeSalary,
  translations: z.record(z.string(), nested({ description: prose, requirements: prose })).catch({})
}).refine(({ id, guid }) => id ?? guid, "has no ID");
type RecruiteeOffer = z.output<typeof recruiteeOffer>;

function recruiteeCandidate(raw: RecruiteeOffer, account: string): SourceCandidate[] {
  const title = cleanText(raw.title);
  const company = cleanText(raw.company_name) || formatSlugLabel(account);
  const slug = cleanText(raw.slug);
  const sourceUrl = cleanUrl(raw.careers_url)
    ?? (slug && `https://${encodeURIComponent(account)}.recruitee.com/o/${encodeURIComponent(slug)}`);
  if (!sourceUrl) return [];

  const places = raw.locations.filter(Boolean);

  return [{
    id: buildStableJobId("recruitee", account, title, sourceUrl),
    title,
    company,
    location: places.length > 1 ? [...new Set(places)].join("; ") : cleanText(raw.location) || places[0],
    workplace: flaggedWorkplace(raw),
    postedAt: raw.published_at ?? raw.created_at ?? raw.updated_at,
    lifetime: { kind: "capped", at: raw.close_at, from: "posted" },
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
    employmentType: normalizeEmploymentTypeLabel(raw.employment_type_code),
    finish: (job) => ({ ...job, expiresAt: job.staleAfter })
  }];
}

/** Fills whatever the offer leaves blank, always from the same translation. */
function describeOffer({ description, requirements, translations }: RecruiteeOffer) {
  const translated = Object.values(translations).find((entry) => entry.description ?? entry.requirements);
  return [description ?? translated?.description, requirements ?? translated?.requirements]
    .filter(Boolean)
    .join("\n\n");
}

/** Every account has its own subdomain, so a URL that names only the bare site gets one. */
function accountUrl(baseUrl: string, account: string) {
  const url = new URL(baseUrl.replace("{account}", encodeURIComponent(account)));
  if (/^(www\.)?recruitee\.com$/.test(url.hostname)) url.hostname = `${account}.recruitee.com`;
  return url.toString();
}

export const recruiteeProvider: ProviderAdapter<"recruitee"> = {
  id: "recruitee",
  displayName: "Recruitee",
  defaultUrl: "https://{account}.recruitee.com/api/offers",
  fetchJobs: eachBoard("Recruitee", "JOB_RECRUITEE_ACCOUNTS", defaultRecruiteeAccounts, async (baseUrl, account) => {
    const url = accountUrl(baseUrl, account);
    const { offers } = await fetchJson(`Recruitee ${account}`, url, z.object({ offers: rows(recruiteeOffer) }));
    return offers.flatMap((offer) => recruiteeCandidate(offer, account));
  })
};
