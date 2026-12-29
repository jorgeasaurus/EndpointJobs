import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { XMLParser, XMLValidator } from "fast-xml-parser";

import { metadata as boardMetadata } from "../../src/app/board/page";
import { GET as getRssRoute, OPTIONS as optionsRssRoute } from "../../src/app/feed.xml/route";
import { getRssFeedUrl, rssFeedAlternates, siteName, siteUrl } from "../../src/app/site-metadata";
import { initialFilterState, metroAreaOptions, type FilterState } from "../../src/components/job-board/filter-model";
import { filterStateToRssSearchParams, getRssFeedPathForFilters } from "../../src/components/job-board/filter-url";
import { platformOptions, roleFamilyOptions, seniorityOptions, toolOptions } from "../../src/lib/jobs";
import { getJobsApiHeaders, queryJobs } from "../../src/lib/jobs-api";
import {
  buildJobsRssXml,
  createJobsRssResponse,
  describeAppliedFilters,
  escapeXml,
  formatRfc2822Date,
  rssContentType,
  sanitizeXmlText
} from "../../src/lib/jobs-rss";
import type { Job, JobsFeed } from "../../src/types/job";

const now = new Date("2026-10-04T12:00:00Z");

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (tagName) => tagName === "item" || tagName === "category"
});

function makeJob(id: string, overrides: Partial<Job> = {}): Job {
  return {
    id,
    title: "Senior Endpoint Engineer",
    company: "Acme Corp",
    location: "Austin, TX, United States",
    workplace: "Remote",
    postedAt: "2026-10-03T12:00:00Z",
    fetchedAt: "2026-10-04T00:00:00Z",
    staleAfter: "2026-11-01T00:00:00Z",
    source: "Fixture",
    sourceUrl: `https://example.com/jobs/${id}`,
    applyUrl: `https://example.com/apply/${id}`,
    attributionLabel: "Fixture attribution",
    termsProfile: "public-api",
    summary: "Manage macOS and Windows endpoints with Jamf and Intune.",
    tags: ["Endpoint"],
    matchReasons: ["Jamf", "Intune"],
    tools: ["Jamf", "Intune"],
    platforms: ["macOS", "Windows"],
    roleFamily: "Endpoint Engineering",
    seniority: "Senior",
    employmentType: "Full-time",
    salary: { min: 150000, max: 185000, currency: "USD", label: "$150k–$185k" },
    ...overrides
  };
}

const sampleFeed: JobsFeed = {
  updatedAt: "2026-10-04T06:00:00Z",
  source: { name: "Fixture", url: "https://example.com" },
  jobs: [
    makeJob("jamf-remote-1", {
      title: "Staff macOS & Jamf Engineer",
      company: "Northstar <IT> & Co",
      location: "San Francisco, CA, United States",
      workplace: "Remote",
      tools: ["Jamf", "Kandji"],
      platforms: ["macOS"],
      seniority: "Staff",
      roleFamily: "macOS Platform",
      visaSponsorship: {
        status: "available",
        evidence: "Visa sponsorship available.",
        sourceUrl: "https://example.com/jobs/jamf-remote-1"
      }
    }),
    makeJob("intune-london-2", {
      title: "Lead Endpoint Manager",
      company: "Thames Systems",
      location: "London, UK",
      workplace: "Hybrid",
      postedAt: "2026-09-20T10:00:00Z",
      tools: ["Intune", "PowerShell"],
      platforms: ["Windows"],
      seniority: "Lead",
      roleFamily: "Windows Platform",
      salary: { min: 90000, max: 110000, currency: "GBP", label: "£90k–£110k" }
    }),
    makeJob("untrusted-xml-3", {
      id: "job/with spaces&chars",
      title: "Endpoint <script>alert('xss')</script> & \"MDM\" Engineer ]]> \u0000\u0007\u001f",
      company: "Evil & <Corp> \uFFFE\uD800",
      location: "New York, NY",
      workplace: "Unknown",
      postedAt: "not-a-date",
      fetchedAt: "2026-10-02T08:30:00Z",
      summary: "Maintain <b>devices</b> & scripts ]]> safely\u000b with\u000c control chars.",
      tools: ["Tanium"],
      platforms: ["Windows", "Linux"],
      seniority: "Mid",
      roleFamily: "Endpoint Security",
      salary: undefined
    }),
    makeJob("expired-4", {
      staleAfter: "2026-10-01T00:00:00Z",
      title: "Expired Endpoint Role"
    })
  ]
};

test("escapeXml and sanitizeXmlText strip illegal XML 1.0 chars and escape special characters", () => {
  const dirty = "A&B <tag> \"q\" 'a' ]]> \u0000\u0008\u000B\u000C\u001F\u007F\uFFFE\uD800ok\uDC00\uD83D\uDE80";
  const sanitized = sanitizeXmlText(dirty);
  assert.equal(sanitized.includes("\u0000"), false);
  assert.equal(sanitized.includes("\u000B"), false);
  assert.equal(sanitized.includes("\uFFFE"), false);
  assert.equal(sanitized.includes("🚀"), true, "valid surrogate pairs are preserved");

  const escaped = escapeXml(dirty);
  assert.equal(escaped.includes("&amp;"), true);
  assert.equal(escaped.includes("&lt;tag&gt;"), true);
  assert.equal(escaped.includes("&quot;q&quot;"), true);
  assert.equal(escaped.includes("&apos;a&apos;"), true);
  assert.equal(escaped.includes("]]&gt;"), true);
  assert.equal(escaped.includes("<tag>"), false);
});

test("formatRfc2822Date produces valid UTC RFC 2822 strings and rejects invalid dates", () => {
  assert.equal(formatRfc2822Date("2026-10-04T06:00:00Z"), "Sun, 04 Oct 2026 06:00:00 GMT");
  assert.equal(formatRfc2822Date("not-a-date"), undefined);
  assert.equal(formatRfc2822Date(undefined), undefined);
});

test("unfiltered RSS feed produces valid RSS 2.0 XML with escaped untrusted text, canonical links, categories, and headers", async () => {
  const response = createJobsRssResponse(sampleFeed, "https://endpointjobs.dev/feed.xml", now);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), rssContentType);
  assert.equal(response.headers.get("cache-control"), getJobsApiHeaders(true)["Cache-Control"]);
  assert.equal(
    response.headers.get("vercel-cdn-cache-control"),
    getJobsApiHeaders(true)["Vercel-CDN-Cache-Control"]
  );
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");

  const xml = await response.text();
  assert.equal(XMLValidator.validate(xml), true, "RSS XML must be strictly well-formed");
  assert.equal(xml.includes("<script>"), false, "untrusted HTML tags must never appear unescaped");

  const parsed = parser.parse(xml);
  assert.equal(parsed.rss["@_version"], "2.0");
  assert.equal(parsed.rss["@_xmlns:atom"], "http://www.w3.org/2005/Atom");

  const channel = parsed.rss.channel;
  assert.equal(channel.title, siteName);
  assert.equal(channel.link, `${siteUrl}/board`);
  assert.equal(channel.lastBuildDate, "Sun, 04 Oct 2026 06:00:00 GMT");
  assert.equal(channel["atom:link"]["@_href"], `${siteUrl}/feed.xml`);
  assert.equal(channel["atom:link"]["@_rel"], "self");
  assert.equal(channel["atom:link"]["@_type"], "application/rss+xml");

  const items = channel.item as Array<Record<string, unknown>>;
  assert.equal(items.length, 3, "expired jobs must be excluded");

  const first = items[0];
  assert.equal(first.title, "Staff macOS & Jamf Engineer — Northstar <IT> & Co");
  assert.equal(first.link, `${siteUrl}/jobs/jamf-remote-1`);
  assert.equal((first.guid as Record<string, string>)["#text"], `${siteUrl}/jobs/jamf-remote-1`);
  assert.equal((first.guid as Record<string, string>)["@_isPermaLink"], "true");
  assert.equal(first.pubDate, "Sat, 03 Oct 2026 12:00:00 GMT");
  assert.match(String(first.description), /Salary: \$150k–\$185k/);
  assert.match(String(first.description), /Location: San Francisco, CA, United States/);
  assert.match(String(first.description), /Workplace: Remote/);
  assert.match(String(first.description), /Visa sponsorship: Available/);
  assert.match(String(first.description), /Tools: Jamf, Kandji\/Iru/);
  assert.deepEqual(first.category, ["Jamf", "Kandji", "macOS", "Remote", "Staff", "macOS Platform"]);

  const untrusted = items.find((item) => String(item.link).includes("job%2Fwith%20spaces%26chars"));
  assert.ok(untrusted, "job IDs with special chars must be URL-encoded");
  assert.equal(untrusted.pubDate, "Fri, 02 Oct 2026 08:30:00 GMT", "falls back to fetchedAt when postedAt is invalid");
  assert.equal((untrusted.category as string[]).includes("Unknown"), false, "Unknown workplace is omitted from categories");
  assert.match(String(untrusted.description), /Maintain <b>devices<\/b> & scripts \]\]> safely with control chars\./);
});

test("filtered RSS feed reflects all /api/jobs query parameters in results, title, description, and atom:link", async () => {
  const requestUrl =
    "https://preview.example.com/feed.xml?tools=Jamf&platforms=macOS&workplace=Remote&minSalary=150000&sponsorship=available&limit=5";
  const response = createJobsRssResponse(sampleFeed, requestUrl, now);
  assert.equal(response.status, 200);

  const xml = await response.text();
  assert.equal(XMLValidator.validate(xml), true);
  assert.match(xml, /href="https:\/\/endpointjobs\.dev\/feed\.xml\?tools=Jamf&amp;platforms=macOS&amp;workplace=Remote&amp;minSalary=150000&amp;sponsorship=available&amp;limit=5"/);

  const parsed = parser.parse(xml);
  const channel = parsed.rss.channel;
  assert.match(channel.title, /Endpoint Jobs — Remote, Jamf, macOS, \$150k\+, Visa: Available/);
  assert.match(channel.description, /filtered by Remote · Jamf · macOS · \$150k\+ · Visa: Available/);
  assert.equal(
    channel.link,
    `${siteUrl}/board?tools=Jamf&platforms=macOS&workplace=Remote&minSalary=150000&sponsorship=available`
  );
  assert.equal(channel.item.length, 1);
  assert.equal(channel.item[0].link, `${siteUrl}/jobs/jamf-remote-1`);
});

test("additional filters (leadership, metroAreas, freshness, sort) match queryJobs parity", async () => {
  const queries = [
    "leadership=1&metroAreas=London%2C+UK",
    "freshness=7&platforms=macOS",
    "q=Thames&sort=company",
    "seniority=Lead&family=Windows+Platform&salary=1"
  ];

  for (const query of queries) {
    const expected = queryJobs(sampleFeed, new URLSearchParams(query), now);
    assert.ok(expected.ok, `query should be valid: ${query}`);

    const response = createJobsRssResponse(sampleFeed, `https://endpointjobs.dev/feed.xml?${query}`, now);
    assert.equal(response.status, 200);
    const xml = await response.text();
    assert.equal(XMLValidator.validate(xml), true);

    const parsed = parser.parse(xml);
    const items = (parsed.rss.channel.item ?? []) as Array<{ link: string }>;
    assert.deepEqual(
      items.map((item) => item.link),
      expected.body.data.map((job) => `${siteUrl}/jobs/${encodeURIComponent(job.id)}`),
      `RSS items must match queryJobs for ${query}`
    );
  }
});

test("empty results produce valid RSS 2.0 XML with zero items and active filter metadata", async () => {
  const response = createJobsRssResponse(
    sampleFeed,
    "https://endpointjobs.dev/feed.xml?q=nonexistent-role-xyz&workplace=On-site",
    now
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), rssContentType);

  const xml = await response.text();
  assert.equal(XMLValidator.validate(xml), true);

  const parsed = parser.parse(xml);
  assert.match(parsed.rss.channel.title, /Search: "nonexistent-role-xyz", On-site/);
  assert.equal(parsed.rss.channel.item, undefined);
});

test("invalid query parameters return 400 JSON with no-store caching headers", async () => {
  const invalidUrls = [
    "https://endpointjobs.dev/feed.xml?unknown=1",
    "https://endpointjobs.dev/feed.xml?tools=Jamf&tools=Intune",
    "https://endpointjobs.dev/feed.xml?workplace=Mars",
    "https://endpointjobs.dev/feed.xml?limit=0",
    "https://endpointjobs.dev/feed.xml?limit=500",
    `https://endpointjobs.dev/feed.xml?q=${"a".repeat(201)}`
  ];

  for (const url of invalidUrls) {
    const response = createJobsRssResponse(sampleFeed, url, now);
    assert.equal(response.status, 400, `expected 400 for ${url}`);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("vercel-cdn-cache-control"), "no-store");
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);

    const payload = await response.json() as { error: { code: string; details?: string[] } };
    assert.equal(payload.error.code, "INVALID_QUERY");
    assert.ok(Array.isArray(payload.error.details) && payload.error.details.length > 0);
  }
});

test("buildJobsRssXml omits pubDate when both postedAt and fetchedAt are invalid", () => {
  const invalidDateFeed: JobsFeed = {
    updatedAt: "invalid-date",
    source: { name: "Fixture", url: "https://example.com" },
    jobs: [makeJob("bad-dates", { postedAt: "invalid", fetchedAt: "also-invalid" })]
  };
  const result = queryJobs(invalidDateFeed, new URLSearchParams(), now);
  assert.ok(result.ok);

  const xml = buildJobsRssXml(result.body, { now });
  assert.equal(XMLValidator.validate(xml), true);
  assert.equal(xml.includes("<pubDate>"), false);
  assert.match(xml, /<lastBuildDate>Sun, 04 Oct 2026 12:00:00 GMT<\/lastBuildDate>/);
});

test("describeAppliedFilters formats all filter facets cleanly", () => {
  const labels = describeAppliedFilters({
    q: "autopilot",
    platforms: ["Windows"],
    tools: ["Kandji"],
    metroAreas: ["London, UK"],
    location: "Austin",
    workplace: "Remote",
    sponsorship: "case-by-case",
    salaryShown: true,
    leadership: true,
    minSalary: "120000",
    seniority: "Staff",
    family: "Automation",
    freshness: "1",
    sort: "salary"
  });
  assert.deepEqual(labels, [
    'Search: "autopilot"',
    "Remote",
    "Kandji/Iru",
    "Windows",
    "Staff",
    "Automation",
    "Leadership",
    "$120k+",
    "Salary shown",
    "Visa: Case-by-case",
    "London, UK",
    "Location: Austin",
    "Last 24 hours",
    "Sorted by salary"
  ]);
});

test("board filter state maps cleanly to valid /feed.xml URLs accepted by queryJobs", () => {
  assert.equal(getRssFeedPathForFilters(initialFilterState), "/feed.xml");

  const singleToolFilters: FilterState = { ...initialFilterState, selectedTools: ["Jamf"] };
  assert.equal(getRssFeedPathForFilters(singleToolFilters), "/feed.xml?tools=Jamf");

  const remotePresetFilters: FilterState = { ...initialFilterState, workplace: "Remote" };
  assert.equal(getRssFeedPathForFilters(remotePresetFilters), "/feed.xml?workplace=Remote");

  const richFilters: FilterState = {
    query: `  ${"endpoint ".repeat(30)}  `,
    locationQuery: "  Austin  ",
    selectedPlatforms: [platformOptions[0], platformOptions[1]],
    selectedTools: [toolOptions[0], toolOptions[1]],
    selectedMetroAreas: [metroAreaOptions[0], metroAreaOptions[1]],
    workplace: "Hybrid",
    sponsorship: "available",
    salaryOnly: true,
    leadershipOnly: true,
    minimumSalary: "150000",
    seniority: seniorityOptions[2],
    roleFamily: roleFamilyOptions[0],
    freshness: "14",
    sort: "salary"
  };

  const params = filterStateToRssSearchParams(richFilters);
  assert.ok((params.get("q") ?? "").length <= 200);
  assert.equal(params.get("location"), "Austin");
  assert.equal(params.has("page"), false);

  const queryResult = queryJobs(sampleFeed, params, now);
  assert.equal(queryResult.ok, true, "every generated board RSS URL must pass API query validation");
  if (!queryResult.ok) return;
  assert.deepEqual(queryResult.body.filters.platforms, richFilters.selectedPlatforms);
  assert.deepEqual(queryResult.body.filters.tools, richFilters.selectedTools);
  assert.deepEqual(queryResult.body.filters.metroAreas, richFilters.selectedMetroAreas);
  assert.equal(queryResult.body.filters.workplace, "Hybrid");
  assert.equal(queryResult.body.filters.sponsorship, "available");
  assert.equal(queryResult.body.filters.salaryShown, true);
  assert.equal(queryResult.body.filters.leadership, true);
  assert.equal(queryResult.body.filters.minSalary, "150000");
  assert.equal(queryResult.body.filters.seniority, richFilters.seniority);
  assert.equal(queryResult.body.filters.family, richFilters.roleFamily);
  assert.equal(queryResult.body.filters.freshness, "14");
  assert.equal(queryResult.body.filters.sort, "salary");
});

test("Route Handler GET and OPTIONS work end-to-end and metadata exposes RSS autodiscovery", async () => {
  const okResponse = await getRssRoute(new Request("https://endpointjobs.dev/feed.xml?limit=3"));
  assert.equal(okResponse.status, 200);
  assert.equal(okResponse.headers.get("content-type"), rssContentType);
  assert.equal(okResponse.headers.get("cache-control"), getJobsApiHeaders(true)["Cache-Control"]);
  const xml = await okResponse.text();
  assert.equal(XMLValidator.validate(xml), true);

  const badResponse = await getRssRoute(new Request("https://endpointjobs.dev/feed.xml?limit=0"));
  assert.equal(badResponse.status, 400);
  assert.equal(badResponse.headers.get("cache-control"), "no-store");

  const optionsResponse = optionsRssRoute();
  assert.equal(optionsResponse.status, 204);
  assert.equal(optionsResponse.headers.get("access-control-allow-origin"), "*");

  assert.equal(rssFeedAlternates["application/rss+xml"][0]?.url, getRssFeedUrl());
  const layoutSource = readFileSync(new URL("../../src/app/layout.tsx", import.meta.url), "utf8");
  assert.match(layoutSource, /types:\s*rssFeedAlternates/);

  const boardRss = boardMetadata.alternates?.types?.["application/rss+xml"];
  assert.ok(Array.isArray(boardRss) && boardRss[0]?.url === getRssFeedUrl());
});
