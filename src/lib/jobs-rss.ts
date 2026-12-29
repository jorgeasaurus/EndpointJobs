import { getJobUrl, getRssFeedPath, siteDescription, siteName, siteUrl } from "@/app/site-metadata";
import { getEndpointToolLabel } from "@/lib/job-taxonomy";
import { getJobsApiHeaders, queryJobs, type JobsApiCollection } from "@/lib/jobs-api";
import type { JobsApiAppliedFilters } from "@/lib/jobs-api-contract";
import { formatShownSalary } from "@/lib/shown-salary";
import { sponsorshipLabels } from "@/lib/visa-sponsorship";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed } from "@/types/job";

export const rssContentType = "application/rss+xml; charset=utf-8";

const invalidXmlControlChars = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;
const maximumFeedTitleLength = 180;
const maximumItemSummaryLength = 500;
const boardExcludedQueryKeys = new Set(["page", "limit"]);

const xmlEntities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;"
};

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
      "Content-Type": rssContentType,
      "X-Content-Type-Options": "nosniff"
    };
  }

  return {
    ...getJobsApiHeaders(false),
    "X-Content-Type-Options": "nosniff"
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
  const selfUrl = options.selfUrl ?? new URL(getRssFeedPath(), siteUrl).toString();
  const boardUrl = options.boardUrl ?? new URL("/board", siteUrl).toString();
  const lastBuildDate = formatRfc2822Date(collection.meta.updatedAt) ?? now.toUTCString();

  const itemsXml = collection.data.map((job) => renderJobItem(job)).join("\n");
  const channelLines = [
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(boardUrl)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <language>en-us</language>`,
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
  const result = queryJobs(feed, url.searchParams, now);

  if (!result.ok) {
    return Response.json(result.body, {
      status: result.status,
      headers: getJobsRssHeaders(false)
    });
  }

  const selfUrl = buildCanonicalFeedUrl(url.searchParams);
  const boardUrl = buildCanonicalBoardUrl(url.searchParams);
  const xml = buildJobsRssXml(result.body, { boardUrl, now, selfUrl });

  return new Response(xml, {
    status: 200,
    headers: getJobsRssHeaders(true)
  });
}

function buildCanonicalFeedUrl(searchParams: URLSearchParams): string {
  const url = new URL(getRssFeedPath(), siteUrl);
  for (const [key, value] of searchParams.entries()) {
    const trimmed = value.trim();
    if (trimmed) url.searchParams.set(key, trimmed);
  }
  return url.toString();
}

function buildCanonicalBoardUrl(searchParams: URLSearchParams): string {
  const url = new URL("/board", siteUrl);
  for (const [key, value] of searchParams.entries()) {
    if (boardExcludedQueryKeys.has(key)) continue;
    const trimmed = value.trim();
    if (trimmed) url.searchParams.set(key, trimmed);
  }
  return url.toString();
}

function buildChannelTitle(filterLabels: string[]): string {
  if (filterLabels.length === 0) return siteName;
  return truncateText(`${siteName} — ${filterLabels.join(", ")}`, maximumFeedTitleLength);
}

function buildChannelDescription(filterLabels: string[]): string {
  if (filterLabels.length === 0) return siteDescription;
  return `Endpoint engineering jobs filtered by ${filterLabels.join(" · ")}. Refreshed daily on ${siteName}.`;
}

function renderJobItem(job: Job): string {
  const jobUrl = getJobUrl(job.id);
  const title = buildItemTitle(job);
  const pubDate = formatRfc2822Date(job.postedAt) ?? formatRfc2822Date(job.fetchedAt);
  const description = buildItemDescription(job);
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

  lines.push(`      <description>${escapeXml(description)}</description>`);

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

function buildItemDescription(job: Job): string {
  const workplace = getJobWorkplace(job);
  const salary = formatShownSalary(job);
  const company = normalizeInlineText(job.company);
  const location = normalizeInlineText(job.location);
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

  const stackParts: string[] = [];
  if (job.tools.length > 0) {
    stackParts.push(`Tools: ${job.tools.map(getEndpointToolLabel).join(", ")}`);
  }
  if (job.platforms.length > 0) {
    stackParts.push(`Platforms: ${job.platforms.join(", ")}`);
  }

  const summary = truncateText(normalizeInlineText(job.summary), maximumItemSummaryLength);
  const sections: string[] = [];

  if (facts.length > 0) sections.push(facts.join(" · "));
  if (stackParts.length > 0) sections.push(stackParts.join(" | "));
  if (summary) sections.push(summary);

  return sections.join("\n\n");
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
