import {
  getBoardPath,
  getEndpointToolPath,
  getJobUrl,
  getRemoteJobsPath,
  getRssFeedPath,
  siteName,
  siteUrl
} from "@/app/site-metadata";
import { getCanonicalSeoJobs } from "@/lib/canonical-jobs";
import { filterJobs } from "@/lib/job-filters";
import { getEndpointToolLabel } from "@/lib/job-taxonomy";
import { dedupeWorkplaceJobs, prepareBoardFeed } from "@/lib/job-trust";
import { isPostedDateKnown } from "@/lib/jobs";
import {
  answerJobsQuery,
  getJobsApiHeaders,
  type JobsApiAppliedFilters,
  type JobsApiCollection,
  type JobsApiQueryResult
} from "@/lib/jobs-api";
import { jobsApiQueryContract } from "@/lib/jobs-api-contract";
import { formatShownSalary } from "@/lib/shown-salary";
import { sponsorshipLabels } from "@/lib/visa-sponsorship";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed } from "@/types/job";

export const rssContentType = "application/rss+xml; charset=utf-8";
export const rssDefaultLimit = jobsApiQueryContract.limit.maximum;

const rssAllowedMethods = "GET, HEAD, OPTIONS";
const invalidXmlControlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;
const loneSurrogates = /\p{Surrogate}/gu;
const maximumFeedTitleLength = 180;
const maximumItemSummaryLength = 500;

const htmlEntities = new Map([["&", "&amp;"], ["<", "&lt;"], [">", "&gt;"], ['"', "&quot;"], ["'", "&#39;"]]);

/**
 * Restricts RSS syndication to direct employer and curated listings,
 * excluding third-party aggregator (`attribution-required` and `partner-terms`) feeds.
 */
export function isRssEligibleJob(job: Pick<Job, "termsProfile">): boolean {
  return job.termsProfile === "public-api" || job.termsProfile === "seed";
}

/** Strips XML 1.0 disallowed control characters and lone UTF-16 surrogates. */
export function sanitizeXmlText(value: string): string {
  // Two passes: removing a control character can join the halves of a surrogate pair.
  return value.replace(invalidXmlControlChars, "").replace(loneSurrogates, "");
}

export function escapeHtml(value: string): string {
  return sanitizeXmlText(value).replace(/[&<>"']/g, (char) => htmlEntities.get(char) ?? char);
}

export function escapeXml(value: string): string {
  return escapeHtml(value).replaceAll("&#39;", "&apos;");
}

export function formatRfc2822Date(value: string | undefined): string | undefined {
  const date = new Date(value || Number.NaN);
  return Number.isNaN(date.getTime()) ? undefined : date.toUTCString();
}

export function describeAppliedFilters(filters: JobsApiAppliedFilters): string[] {
  const { minSalary, sponsorship, freshness } = filters;
  return nonEmpty([
    filters.q && `Search: "${filters.q}"`,
    filters.workplace,
    filters.tools.map(getEndpointToolLabel).join(", "),
    filters.platforms.join(", "),
    filters.seniority,
    filters.family,
    filters.leadership && "Leadership",
    minSalary && `$${Math.round(Number(minSalary) / 1000)}k+`,
    filters.salaryShown && "Salary shown",
    sponsorship && `Visa: ${sponsorshipLabels[sponsorship]}`,
    filters.metroAreas.join(" / "),
    filters.location && `Location: ${filters.location}`,
    freshness && (freshness === "1" ? "Last 24 hours" : `Last ${freshness} days`),
    filters.sort !== "newest" && `Sorted by ${filters.sort}`
  ]);
}

export function getJobsRssOptionsHeaders() {
  return {
    ...getJobsApiHeaders(),
    "Access-Control-Allow-Methods": rssAllowedMethods,
    Allow: rssAllowedMethods
  };
}

export function queryRssJobs(feed: JobsFeed, searchParams: URLSearchParams, now = new Date()): JobsApiQueryResult {
  const surface = { defaultLimit: rssDefaultLimit, unknownParams: "ignore" } as const;
  return answerJobsQuery(searchParams, surface, feed.updatedAt, (filters) => {
    const canonicalJobs = getCanonicalSeoJobs(prepareBoardFeed(feed, now).jobs.filter(isRssEligibleJob));
    return dedupeWorkplaceJobs(filterJobs(canonicalJobs, { ...filters, workplace: "Any" }, now), filters.workplace);
  });
}

export function buildJobsRssXml({ data, filters, meta }: JobsApiCollection, { now }: { now: Date }): string {
  const labels = describeAppliedFilters(filters);
  const title = truncateText(nonEmpty([siteName, labels.join(", ")]).join(" — "), maximumFeedTitleLength);
  const scope = labels.length > 0
    ? `filtered by ${labels.join(" · ")}`
    : "across macOS, Windows, MDM, UEM, Jamf, Intune, SCCM, and endpoint security roles";
  const description = `Direct employer and curated endpoint engineering jobs ${scope}. `
    + `Refreshed daily on ${siteName} (excludes third-party aggregator feeds).`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(canonicalBoardUrl(filters))}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <lastBuildDate>${formatRfc2822Date(meta.updatedAt) ?? now.toUTCString()}</lastBuildDate>`,
    "    <ttl>60</ttl>",
    `    <generator>${escapeXml(siteName)}</generator>`,
    `    <atom:link href="${escapeXml(canonicalFeedUrl(filters, meta))}" rel="self" type="application/rss+xml" />`,
    ...data.map(renderJobItem),
    "  </channel>",
    "</rss>",
    ""
  ].join("\n");
}

export function createJobsRssResponse(feed: JobsFeed, requestUrl: string | URL, now = new Date()): Response {
  const result = queryRssJobs(feed, new URL(requestUrl).searchParams, now);
  const headers = {
    ...getJobsApiHeaders(result.ok),
    "Access-Control-Allow-Methods": rssAllowedMethods,
    "X-Content-Type-Options": "nosniff"
  };
  if (!result.ok) return Response.json(result.body, { status: result.status, headers });
  return new Response(buildJobsRssXml(result.body, { now }), {
    headers: { ...headers, "Content-Type": rssContentType }
  });
}

/** Writes applied filters back as API query parameters, without the ones left at their default. */
function canonicalParams({ salaryShown, sort, ...filters }: JobsApiAppliedFilters): Map<string, string> {
  const values = { ...filters, salary: salaryShown, sort: sort === "newest" ? null : sort };
  return new Map(Object.entries(values).flatMap(([key, value]): [string, string][] => {
    const text = Array.isArray(value) ? value.join(key === "metroAreas" ? "|" : ",") : value === true ? "1" : value;
    return text ? [[key, text]] : [];
  }));
}

function canonicalUrl(pathname: string, params: Map<string, string>): string {
  const url = new URL(pathname, siteUrl);
  url.search = new URLSearchParams([...params]).toString();
  url.searchParams.sort();
  return url.toString();
}

function canonicalFeedUrl(filters: JobsApiAppliedFilters, { page, limit }: JobsApiCollection["meta"]): string {
  const params = canonicalParams(filters);
  if (page > 1) params.set("page", String(page));
  if (limit !== rssDefaultLimit) params.set("limit", String(limit));
  return canonicalUrl(getRssFeedPath(), params);
}

function canonicalBoardUrl(filters: JobsApiAppliedFilters): string {
  const [tool, ...otherTools] = filters.tools;
  if (tool && otherTools.length === 0) {
    return canonicalUrl(getEndpointToolPath(tool), canonicalParams({ ...filters, tools: [] }));
  }
  if (!tool && filters.workplace === "Remote") {
    return canonicalUrl(getRemoteJobsPath(), canonicalParams({ ...filters, workplace: null }));
  }
  return canonicalUrl(getBoardPath(), canonicalParams(filters));
}

function renderJobItem(job: Job): string {
  const jobUrl = escapeXml(getJobUrl(job.id));
  const company = inlineText(job.company);
  const title = `${inlineText(job.title)}${company && ` — ${company}`}`;
  const pubDate = isPostedDateKnown(job) && formatRfc2822Date(job.postedAt);
  const workplace = getJobWorkplace(job);
  const categories = nonEmpty([
    ...job.tools,
    ...job.platforms,
    workplace === "Unknown" ? "" : workplace,
    job.seniority,
    job.roleFamily
  ].map(inlineText));

  return nonEmpty([
    "    <item>",
    `      <title>${escapeXml(title)}</title>`,
    `      <link>${jobUrl}</link>`,
    `      <guid isPermaLink="true">${jobUrl}</guid>`,
    pubDate && `      <pubDate>${pubDate}</pubDate>`,
    `      <description>${escapeXml(renderItemHtml(job))}</description>`,
    ...new Set(categories.map((category) => `      <category>${escapeXml(category)}</category>`)),
    "    </item>"
  ]).join("\n");
}

function renderItemHtml(job: Job): string {
  const workplace = getJobWorkplace(job);
  const sponsorship = job.visaSponsorship?.status ?? "not-stated";
  const facts = labelledHtml([
    ["Company", inlineText(job.company)],
    ["Location", inlineText(job.location)],
    ["Workplace", workplace === "Unknown" ? "" : workplace],
    ["Salary", formatShownSalary(job)],
    ["Seniority", job.seniority],
    ["Role", job.roleFamily],
    ["Type", job.employmentType, inlineText(job.employmentType)],
    ["Visa sponsorship", sponsorship === "not-stated" ? "" : sponsorshipLabels[sponsorship]],
    ["Source", inlineText(job.attributionLabel || job.source)]
  ]);
  const stack = labelledHtml([
    ["Tools", job.tools.map(getEndpointToolLabel).join(", ")],
    ["Platforms", job.platforms.join(", ")]
  ]);
  const summary = escapeHtml(truncateText(inlineText(job.summary), maximumItemSummaryLength));
  return nonEmpty([facts.join(" · "), stack.join("<br />"), summary]).map((html) => `<p>${html}</p>`).join("\n");
}

/** Leaves out the facts without a value. `text` is what to print when it is not the value itself. */
function labelledHtml(facts: [label: string, value: string | undefined, text?: string][]): string[] {
  return facts.flatMap(([label, value, text = value]) => value ? escapeHtml(`${label}: ${text}`) : []);
}

function nonEmpty(parts: (string | false | null | undefined)[]): string[] {
  return parts.flatMap((part) => part || []);
}

function inlineText(value: string): string {
  return sanitizeXmlText(value).replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maximumLength: number): string {
  if (value.length <= maximumLength) return value;
  const slice = value.slice(0, maximumLength - 1).trimEnd();
  const lastSpace = slice.lastIndexOf(" ");
  const boundary = lastSpace > maximumLength * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${boundary}…`;
}
