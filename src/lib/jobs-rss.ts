import {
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
  createJobsApiError,
  getJobsApiHeaders,
  parseJobsQuery,
  type JobsApiCollection,
  type JobsApiQueryResult
} from "@/lib/jobs-api";
import {
  jobsApiQueryContract,
  type JobsApiAppliedFilters
} from "@/lib/jobs-api-contract";
import { formatShownSalary } from "@/lib/shown-salary";
import { sponsorshipLabels } from "@/lib/visa-sponsorship";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed } from "@/types/job";

export const rssContentType = "application/rss+xml; charset=utf-8";
export const rssDefaultLimit = jobsApiQueryContract.limit.maximum;

const rssAllowedMethods = "GET, HEAD, OPTIONS";
const invalidXmlControlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;
const maximumFeedTitleLength = 180;
const maximumItemSummaryLength = 500;

const xmlEntities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;"
};

const htmlEntities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
};

/**
 * Restricts RSS syndication to direct employer and curated listings,
 * excluding third-party aggregator (`attribution-required` and `partner-terms`) feeds.
 */
export function isRssEligibleJob(job: Pick<Job, "termsProfile">): boolean {
  return job.termsProfile === "public-api" || job.termsProfile === "seed";
}

/** Strips XML 1.0 disallowed control characters and lone UTF-16 surrogates. */
export function sanitizeXmlText(value: string): string {
  const withoutControls = value.replace(invalidXmlControlChars, "");
  let result = "";

  for (let index = 0; index < withoutControls.length; index += 1) {
    const code = withoutControls.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = withoutControls.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += withoutControls[index] + withoutControls[index + 1];
        index += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    result += withoutControls[index];
  }

  return result;
}

export function escapeXml(value: string): string {
  return sanitizeXmlText(value).replace(/[&<>"']/g, (char) => xmlEntities[char]);
}

export function escapeHtml(value: string): string {
  return sanitizeXmlText(value).replace(/[&<>"']/g, (char) => htmlEntities[char]);
}

export function formatRfc2822Date(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toUTCString();
}

export function describeAppliedFilters(filters: JobsApiAppliedFilters): string[] {
  const parts: string[] = [];

  if (filters.q) parts.push(`Search: "${filters.q}"`);
  if (filters.workplace) parts.push(filters.workplace);
  if (filters.tools.length > 0) parts.push(filters.tools.map(getEndpointToolLabel).join(", "));
  if (filters.platforms.length > 0) parts.push(filters.platforms.join(", "));
  if (filters.seniority) parts.push(filters.seniority);
  if (filters.family) parts.push(filters.family);
  if (filters.leadership) parts.push("Leadership");
  if (filters.minSalary) parts.push(`$${Math.round(Number(filters.minSalary) / 1000)}k+`);
  if (filters.salaryShown) parts.push("Salary shown");
  if (filters.sponsorship) parts.push(`Visa: ${sponsorshipLabels[filters.sponsorship]}`);
  if (filters.metroAreas.length > 0) parts.push(filters.metroAreas.join(" / "));
  if (filters.location) parts.push(`Location: ${filters.location}`);
  if (filters.freshness) {
    parts.push(filters.freshness === "1" ? "Last 24 hours" : `Last ${filters.freshness} days`);
  }
  if (filters.sort === "salary") parts.push("Sorted by salary");
  if (filters.sort === "company") parts.push("Sorted by company");

  return parts;
}

export function getJobsRssHeaders(cacheable = true): Record<string, string> {
  if (cacheable) {
    return {
      ...getJobsApiHeaders(true),
      "Access-Control-Allow-Methods": rssAllowedMethods,
      "Content-Type": rssContentType,
      "X-Content-Type-Options": "nosniff"
    };
  }

  return {
    ...getJobsApiHeaders(false),
    "Access-Control-Allow-Methods": rssAllowedMethods,
    "X-Content-Type-Options": "nosniff"
  };
}

export function getJobsRssOptionsHeaders(): Record<string, string> {
  return {
    ...getJobsApiHeaders(true),
    "Access-Control-Allow-Methods": rssAllowedMethods,
    Allow: rssAllowedMethods
  };
}

export function queryRssJobs(
  feed: JobsFeed,
  searchParams: URLSearchParams,
  now = new Date()
): JobsApiQueryResult {
  const parsed = parseJobsQuery(searchParams, {
    defaultLimit: rssDefaultLimit,
    ignoreUnknownParams: true
  });

  if (!parsed.ok) {
    return {
      ok: false,
      status: 400,
      body: createJobsApiError("INVALID_QUERY", "One or more query parameters are invalid.", parsed.errors)
    };
  }

  const { page, limit, filters, appliedFilters } = parsed;
  const preparedFeed = prepareBoardFeed(feed, now);
  const eligibleJobs = preparedFeed.jobs.filter(isRssEligibleJob);
  const canonicalJobs = getCanonicalSeoJobs(eligibleJobs);
  const matchedJobs = filterJobs(canonicalJobs, { ...filters, workplace: "Any" }, now);
  const visibleJobs = dedupeWorkplaceJobs(matchedJobs, filters.workplace);
  const startIndex = (page - 1) * limit;

  return {
    ok: true,
    body: {
      data: visibleJobs.slice(startIndex, startIndex + limit),
      filters: appliedFilters,
      meta: {
        page,
        limit,
        total: visibleJobs.length,
        totalPages: Math.max(1, Math.ceil(visibleJobs.length / limit)),
        updatedAt: preparedFeed.updatedAt
      }
    }
  };
}

export function buildJobsRssXml(
  collection: JobsApiCollection,
  options: {
    boardUrl?: string;
    now?: Date;
    selfUrl?: string;
  } = {}
): string {
  const now = options.now ?? new Date();
  const filterLabels = describeAppliedFilters(collection.filters);
  const title = buildChannelTitle(filterLabels);
  const description = buildChannelDescription(filterLabels);
  const selfUrl =
    options.selfUrl ??
    buildCanonicalFeedUrl(collection.filters, collection.meta.page, collection.meta.limit);
  const boardUrl = options.boardUrl ?? buildCanonicalBoardUrl(collection.filters);
  const lastBuildDate = formatRfc2822Date(collection.meta.updatedAt) ?? now.toUTCString();

  const itemsXml = collection.data.map((job) => renderJobItem(job)).join("\n");
  const channelLines = [
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(boardUrl)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    `    <ttl>60</ttl>`,
    `    <generator>${escapeXml(siteName)}</generator>`,
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml" />`
  ];

  if (itemsXml) channelLines.push(itemsXml);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    ...channelLines,
    "  </channel>",
    "</rss>",
    ""
  ].join("\n");
}

export function createJobsRssResponse(
  feed: JobsFeed,
  requestUrl: string | URL,
  now = new Date()
): Response {
  const url = requestUrl instanceof URL ? requestUrl : new URL(requestUrl);
  const result = queryRssJobs(feed, url.searchParams, now);

  if (!result.ok) {
    return Response.json(result.body, {
      status: result.status,
      headers: getJobsRssHeaders(false)
    });
  }

  const selfUrl = buildCanonicalFeedUrl(
    result.body.filters,
    result.body.meta.page,
    result.body.meta.limit
  );
  const boardUrl = buildCanonicalBoardUrl(result.body.filters);
  const xml = buildJobsRssXml(result.body, { boardUrl, now, selfUrl });

  return new Response(xml, {
    status: 200,
    headers: getJobsRssHeaders(true)
  });
}

function buildCanonicalFilterParams(filters: JobsApiAppliedFilters): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.q) params.set("q", filters.q);
  if (filters.platforms.length > 0) params.set("platforms", filters.platforms.join(","));
  if (filters.tools.length > 0) params.set("tools", filters.tools.join(","));
  if (filters.metroAreas.length > 0) params.set("metroAreas", filters.metroAreas.join("|"));
  if (filters.location) params.set("location", filters.location);
  if (filters.workplace) params.set("workplace", filters.workplace);
  if (filters.sponsorship) params.set("sponsorship", filters.sponsorship);
  if (filters.salaryShown) params.set("salary", "1");
  if (filters.leadership) params.set("leadership", "1");
  if (filters.minSalary) params.set("minSalary", filters.minSalary);
  if (filters.seniority) params.set("seniority", filters.seniority);
  if (filters.family) params.set("family", filters.family);
  if (filters.freshness) params.set("freshness", filters.freshness);
  if (filters.sort !== "newest") params.set("sort", filters.sort);

  params.sort();
  return params;
}

function buildCanonicalFeedUrl(
  filters: JobsApiAppliedFilters,
  page: number,
  limit: number
): string {
  const url = new URL(getRssFeedPath(), siteUrl);
  const params = buildCanonicalFilterParams(filters);

  if (page > 1) params.set("page", String(page));
  if (limit !== rssDefaultLimit) params.set("limit", String(limit));

  params.sort();
  url.search = params.toString();
  return url.toString();
}

function buildCanonicalBoardUrl(filters: JobsApiAppliedFilters): string {
  const params = buildCanonicalFilterParams(filters);
  let pathname = "/board";

  if (filters.tools.length === 1) {
    pathname = getEndpointToolPath(filters.tools[0]);
    params.delete("tools");
  } else if (filters.tools.length === 0 && filters.workplace === "Remote") {
    pathname = getRemoteJobsPath();
    params.delete("workplace");
  }

  params.sort();
  const url = new URL(pathname, siteUrl);
  url.search = params.toString();
  return url.toString();
}

function buildChannelTitle(filterLabels: string[]): string {
  if (filterLabels.length === 0) return siteName;
  return truncateText(`${siteName} — ${filterLabels.join(", ")}`, maximumFeedTitleLength);
}

function buildChannelDescription(filterLabels: string[]): string {
  if (filterLabels.length === 0) {
    return `Direct employer and curated endpoint engineering jobs across macOS, Windows, MDM, UEM, Jamf, Intune, SCCM, and endpoint security roles. Refreshed daily on ${siteName} (excludes third-party aggregator feeds).`;
  }
  return `Direct employer and curated endpoint engineering jobs filtered by ${filterLabels.join(" · ")}. Refreshed daily on ${siteName} (excludes third-party aggregator feeds).`;
}

function renderJobItem(job: Job): string {
  const jobUrl = getJobUrl(job.id);
  const title = buildItemTitle(job);
  const pubDate = isPostedDateKnown(job) ? formatRfc2822Date(job.postedAt) : undefined;
  const descriptionHtml = buildItemDescriptionHtml(job);
  const categories = getJobCategories(job);

  const lines = [
    "    <item>",
    `      <title>${escapeXml(title)}</title>`,
    `      <link>${escapeXml(jobUrl)}</link>`,
    `      <guid isPermaLink="true">${escapeXml(jobUrl)}</guid>`
  ];

  if (pubDate) {
    lines.push(`      <pubDate>${escapeXml(pubDate)}</pubDate>`);
  }

  lines.push(`      <description>${escapeXml(descriptionHtml)}</description>`);

  for (const category of categories) {
    lines.push(`      <category>${escapeXml(category)}</category>`);
  }

  lines.push("    </item>");
  return lines.join("\n");
}

function buildItemTitle(job: Job): string {
  const title = normalizeInlineText(job.title);
  const company = normalizeInlineText(job.company);
  if (!company) return title;
  return `${title} — ${company}`;
}

function buildItemDescriptionHtml(job: Job): string {
  const workplace = getJobWorkplace(job);
  const salary = formatShownSalary(job);
  const company = normalizeInlineText(job.company);
  const location = normalizeInlineText(job.location);
  const sourceAttribution = normalizeInlineText(job.attributionLabel || job.source);
  const facts: string[] = [];

  if (company) facts.push(`Company: ${company}`);
  if (location) facts.push(`Location: ${location}`);
  if (workplace !== "Unknown") facts.push(`Workplace: ${workplace}`);
  if (salary) facts.push(`Salary: ${salary}`);
  if (job.seniority) facts.push(`Seniority: ${job.seniority}`);
  if (job.roleFamily) facts.push(`Role: ${job.roleFamily}`);
  if (job.employmentType) facts.push(`Type: ${normalizeInlineText(job.employmentType)}`);
  if (job.visaSponsorship && job.visaSponsorship.status !== "not-stated") {
    facts.push(`Visa sponsorship: ${sponsorshipLabels[job.visaSponsorship.status]}`);
  }
  if (sourceAttribution) facts.push(`Source: ${sourceAttribution}`);

  const stackParts: string[] = [];
  if (job.tools.length > 0) {
    stackParts.push(`Tools: ${job.tools.map(getEndpointToolLabel).join(", ")}`);
  }
  if (job.platforms.length > 0) {
    stackParts.push(`Platforms: ${job.platforms.join(", ")}`);
  }

  const summary = truncateText(normalizeInlineText(job.summary), maximumItemSummaryLength);
  const paragraphs: string[] = [];

  if (facts.length > 0) {
    paragraphs.push(`<p>${facts.map(escapeHtml).join(" · ")}</p>`);
  }
  if (stackParts.length > 0) {
    paragraphs.push(`<p>${stackParts.map(escapeHtml).join("<br />")}</p>`);
  }
  if (summary) {
    paragraphs.push(`<p>${escapeHtml(summary)}</p>`);
  }

  return paragraphs.join("\n");
}

function getJobCategories(job: Job): string[] {
  const workplace = getJobWorkplace(job);
  const raw = [
    ...job.tools,
    ...job.platforms,
    ...(workplace !== "Unknown" ? [workplace] : []),
    job.seniority,
    job.roleFamily
  ];
  const seen = new Set<string>();
  const categories: string[] = [];

  for (const value of raw) {
    const normalized = normalizeInlineText(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    categories.push(normalized);
  }

  return categories;
}

function normalizeInlineText(value: string): string {
  return sanitizeXmlText(value).replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maximumLength: number): string {
  if (value.length <= maximumLength) return value;
  const slice = value.slice(0, maximumLength - 1).trimEnd();
  const lastSpace = slice.lastIndexOf(" ");
  const boundary = lastSpace > maximumLength * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${boundary}…`;
}
