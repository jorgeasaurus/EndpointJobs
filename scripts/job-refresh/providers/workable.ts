import { z } from "zod";

import { collectJobs, requiredList, type SourceCandidate } from "../collect";
import { buildUrl, fetchJson } from "../http";
import type { ProviderAdapter } from "../provider";
import {
  cleanText,
  cleanUrl,
  formatProviderError,
  getPositiveInteger,
  normalizeEmploymentTypeLabel,
  parseDateLike,
  parseWorkplace
} from "../shared";
import { lenientList, nested, rawDate, required, text } from "../wire";
import { accountName } from "./employer-boards";

type WorkableAccount = { name: string; slug: string };

const shortcodeOf = ({ shortcode, id }: { shortcode?: string; id?: string }) => cleanText(shortcode ?? id);

// Fields stay optional so that a sparse detail never blanks what the listing said.
const workableJob = z.object({
  id: required.optional().catch(undefined), shortcode: text, title: required, url: text,
  published: rawDate, published_on: rawDate,
  location: z.object({ city: text, region: text, country: text, workplace: text }).optional().catch(undefined),
  department: z.union([z.array(text).transform((parts) => parts.join("; ")), text]),
  type: text, employment_type: text, workplace: text, remote: z.boolean().optional().catch(undefined),
  description: text, requirements: text, benefits: text
}).refine(shortcodeOf, "names no job");
type WorkableJob = z.output<typeof workableJob>;

// API versions name the list and the next page differently. A bare array has always read as an account with no openings.
const workablePage = z.object({
  results: z.array(z.unknown()).optional().catch(undefined), jobs: z.unknown().optional(),
  nextPage: text, paging: nested({ next: text })
})
  .transform((page) => ({
    results: lenientList(workableJob).parse(page.results ?? page.jobs), nextPage: page.nextPage ?? page.paging.next
  }))
  .or(z.array(z.unknown()).transform(() => ({ results: [], nextPage: undefined })));

/** Reads a "slug" or "Display Name|slug" entry; only the first bar separates. */
function workableAccount(entry: string): WorkableAccount {
  const [first = "", ...rest] = entry.split("|");
  const isNamed = rest.length > 0;
  const label = cleanText(first);
  const slug = cleanText(isNamed ? rest.join("|") : first).toLowerCase();
  if (!slug || !label) throw new Error(`Invalid JOB_WORKABLE_ACCOUNTS entry: ${entry}`);
  return { name: isNamed ? label : accountName(slug), slug };
}

async function fetchWorkableListings(baseUrl: string, slug: string) {
  const maxPages = getPositiveInteger(process.env.JOB_WORKABLE_MAX_PAGES, 25);
  const url = buildUrl(baseUrl, {}, `${encodeURIComponent(slug)}/jobs`);
  const listings: WorkableJob[] = [];
  const seenTokens = new Set<string>();
  let token: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const { results, nextPage } = await fetchJson(`Workable ${slug}`, url, workablePage, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token })
    });
    listings.push(...results);
    if (!nextPage) return listings;
    if (seenTokens.has(nextPage)) throw new Error("repeated pagination token");
    seenTokens.add(nextPage);
    token = nextPage;
  }

  throw new Error(`incomplete after ${maxPages} pages`);
}

async function withWorkableDetail(listing: WorkableJob, slug: string) {
  if (process.env.JOB_WORKABLE_FETCH_DETAILS === "false") return listing;
  const shortcode = shortcodeOf(listing);
  const baseUrl = process.env.JOB_WORKABLE_DETAIL_API_URL ?? "https://apply.workable.com/api/v1/accounts";
  const path = `${encodeURIComponent(slug)}/jobs/${encodeURIComponent(shortcode)}`;

  try {
    return { ...listing, ...await fetchJson("Workable detail", buildUrl(baseUrl, {}, path), workableJob) };
  } catch (error) {
    console.warn(`Skipping Workable/${slug}/${shortcode} detail: ${formatProviderError(error)}`);
    return listing;
  }
}

function workableCandidate(raw: WorkableJob, { name, slug }: WorkableAccount): SourceCandidate {
  const shortcode = shortcodeOf(raw);
  const { city, region, country, workplace } = raw.location ?? {};
  const employmentType = normalizeEmploymentTypeLabel(raw.type ?? raw.employment_type);

  return {
    id: `workable-${slug}-${shortcode}`,
    title: raw.title,
    company: name,
    location: [city, region, country].map(cleanText).filter(Boolean).join(", "),
    workplace: parseWorkplace(raw.workplace ?? workplace) ?? (raw.remote ? "Remote" : undefined),
    postedAt: parseDateLike(raw.published ?? raw.published_on),
    lifetime: { kind: "fetched" },
    source: "Workable",
    sourceUrl: cleanUrl(raw.url)
      ?? `https://apply.workable.com/${encodeURIComponent(slug)}/j/${encodeURIComponent(shortcode)}/`,
    attributionLabel: `Workable / ${name}`,
    termsProfile: "public-api",
    description: [raw.description, raw.requirements, raw.benefits].join(" "),
    sourceTags: [raw.department, employmentType, raw.workplace, workplace],
    employmentType
  };
}

async function loadWorkableAccount(baseUrl: string, account: WorkableAccount) {
  const candidates: SourceCandidate[] = [];
  for (const listing of await fetchWorkableListings(baseUrl, account.slug)) {
    candidates.push(workableCandidate(await withWorkableDetail(listing, account.slug), account));
  }
  return candidates;
}

export const workableProvider = {
  id: "workable",
  displayName: "Workable",
  defaultUrl: "https://apply.workable.com/api/v3/accounts",
  fetchJobs: async ({ url, fetchedAt }) => collectJobs({
    label: "Workable",
    fetchedAt,
    targets: requiredList("JOB_WORKABLE_ACCOUNTS", ["BKF Engineers|bkfengineers"]).map(workableAccount),
    describe: ({ slug }) => slug,
    onFailure: "skip",
    load: (account) => loadWorkableAccount(url, account)
  })
} as const satisfies ProviderAdapter<"workable">;
