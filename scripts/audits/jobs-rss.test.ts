import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { XMLParser, XMLValidator } from "fast-xml-parser";

import { generateMetadata as generateToolMetadata } from "../../src/app/[tool]/page";
import { metadata as boardMetadata } from "../../src/app/board/page";
import { GET as getRssRoute, OPTIONS as optionsRssRoute } from "../../src/app/feed.xml/route";
import { generateMetadata as generateJobsDirectoryMetadata } from "../../src/app/jobs/page";
import { metadata as remoteMetadata } from "../../src/app/remote/page";
import { getRssFeedUrl, rssFeedAlternates, siteName, siteUrl } from "../../src/app/site-metadata";
import { initialFilterState, metroAreaOptions, type FilterState } from "../../src/components/job-board/filter-model";
import {
  filterStateToRssSearchParams,
  getRssFeedLinkMetadata,
  getRssFeedPathForFilters
} from "../../src/components/job-board/filter-url";
import bundledFeedData from "../../src/data/jobs.json";
import { selectVisibleJobs } from "../../src/lib/board-page";
import { getCanonicalSeoJobs } from "../../src/lib/canonical-jobs";
import { prepareBoardFeed } from "../../src/lib/job-trust";
import { platformOptions, roleFamilyOptions, seniorityOptions, toolOptions } from "../../src/lib/jobs";
import { getJobsApiHeaders, queryJobs } from "../../src/lib/jobs-api";
import {
  buildJobsRssXml,
  createJobsRssResponse,
  describeAppliedFilters,
  escapeHtml,
  escapeXml,
  formatRfc2822Date,
  isRssEligibleJob,
  queryRssJobs,
  rssContentType,
  rssDefaultLimit,
  sanitizeXmlText
} from "../../src/lib/jobs-rss";
import type { Job, JobsFeed } from "../../src/types/job";
import { defined } from "./defined";

const now = new Date("2026-10-04T12:00:00Z");
const bundledFeed = bundledFeedData as JobsFeed;
const appDirectory = fileURLToPath(new URL("../../src/app", import.meta.url));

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
    source: "Greenhouse",
    sourceUrl: `https://example.com/jobs/${id}`,
    applyUrl: `https://example.com/apply/${id}`,
    attributionLabel: "Greenhouse / Acme Corp",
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
      attributionLabel: "Greenhouse / Northstar",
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
      attributionLabel: "Ashby / Thames Systems",
      termsProfile: "seed",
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
      attributionLabel: "Workday / Evil <Corp>",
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
    }),
    makeJob("adzuna-excluded-5", {
      source: "Adzuna",
      attributionLabel: "Adzuna",
      termsProfile: "attribution-required",
      title: "Adzuna Jamf Engineer"
    }),
    makeJob("himalayas-excluded-6", {
      source: "Himalayas",
      attributionLabel: "Himalayas",
      termsProfile: "attribution-required",
      title: "Himalayas Intune Engineer"
    }),
    makeJob("serpapi-excluded-7", {
      source: "SerpAPI Google Jobs",
      attributionLabel: "SerpAPI",
      termsProfile: "partner-terms",
      title: "SerpAPI Endpoint Engineer"
    })
  ]
};

function walkAppFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) return walkAppFiles(fullPath);
    return entry === "page.tsx" || entry === "layout.tsx" ? [fullPath] : [];
  });
}

test("escapeXml, escapeHtml, and sanitizeXmlText strip illegal XML 1.0 chars and escape special characters", () => {
  const dirty = "A&B <tag> \"q\" 'a' ]]> \u0000\u0008\u000B\u000C\u001F\u007F\uFFFE\uD800ok\uDC00\uD83D\uDE80";
  const sanitized = sanitizeXmlText(dirty);
  assert.equal(sanitized.includes("\u0000"), false);
  assert.equal(sanitized.includes("\u000B"), false);
  assert.equal(sanitized.includes("\uFFFE"), false);
  assert.equal(sanitized.includes("🚀"), true, "valid surrogate pairs are preserved");

  const escapedXml = escapeXml(dirty);
  assert.equal(escapedXml.includes("&amp;"), true);
  assert.equal(escapedXml.includes("&lt;tag&gt;"), true);
  assert.equal(escapedXml.includes("&quot;q&quot;"), true);
  assert.equal(escapedXml.includes("&apos;a&apos;"), true);
  assert.equal(escapedXml.includes("]]&gt;"), true);
  assert.equal(escapedXml.includes("<tag>"), false);

  const escapedHtml = escapeHtml(dirty);
  assert.equal(escapedHtml.includes("&amp;"), true);
  assert.equal(escapedHtml.includes("&lt;tag&gt;"), true);
  assert.equal(escapedHtml.includes("&#39;a&#39;"), true);
  assert.equal(escapedHtml.includes("<tag>"), false);
});

test("formatRfc2822Date produces valid UTC RFC 2822 strings and rejects invalid dates", () => {
  assert.equal(formatRfc2822Date("2026-10-04T06:00:00Z"), "Sun, 04 Oct 2026 06:00:00 GMT");
  assert.equal(formatRfc2822Date("not-a-date"), undefined);
  assert.equal(formatRfc2822Date(undefined), undefined);
});

test("H1: RSS syndicates only public-api and seed jobs, excludes attribution-required/partner-terms, and includes Source attribution", async () => {
  const response = createJobsRssResponse(sampleFeed, "https://endpointjobs.dev/feed.xml", now);
  assert.equal(response.status, 200);
  const xml = await response.text();
  assert.equal(XMLValidator.validate(xml), true);

  const parsed = parser.parse(xml);
  const channel = parsed.rss.channel;
  assert.equal(channel.title, siteName);
  assert.match(String(channel.description), /Direct employer and curated/i);
  assert.equal(channel.language, undefined, "hardcoded <language> must be omitted for multi-language feeds");

  const items = channel.item as Array<Record<string, unknown>>;
  const links = items.map((item) => String(item.link));
  assert.equal(items.length, 3, "must include public-api + seed active jobs only");
  assert.equal(links.some((link) => link.includes("adzuna-excluded-5")), false);
  assert.equal(links.some((link) => link.includes("himalayas-excluded-6")), false);
  assert.equal(links.some((link) => link.includes("serpapi-excluded-7")), false);
  assert.equal(links.some((link) => link.includes("expired-4")), false);

  const first = defined(items[0]);
  assert.match(String(first.description), /Source: Greenhouse \/ Northstar/);
  const second = items.find((item) => String(item.link).includes("intune-london-2"));
  assert.ok(second, "seed job must be included");
  assert.match(String(second.description), /Source: Ashby \/ Thames Systems/);

  // Real bundled feed check: zero attribution-required or partner-terms listings
  const realResponse = createJobsRssResponse(bundledFeed, "https://endpointjobs.dev/feed.xml", now);
  assert.equal(realResponse.status, 200);
  const realParsed = parser.parse(await realResponse.text());
  const realItems = (realParsed.rss.channel.item ?? []) as Array<Record<string, unknown>>;
  assert.ok(realItems.length > 0, "bundled feed must yield eligible RSS items");

  const jobsById = new Map(bundledFeed.jobs.map((job) => [job.id, job]));
  for (const item of realItems) {
    const id = decodeURIComponent(String(item.link).replace(`${siteUrl}/jobs/`, ""));
    const job = jobsById.get(id);
    assert.ok(job, `RSS item ${id} must exist in bundled feed`);
    assert.equal(
      isRssEligibleJob(job),
      true,
      `RSS item ${id} has forbidden termsProfile=${job.termsProfile}`
    );
    assert.match(String(item.description), /Source: /, `RSS item ${id} must include Source attribution`);
  }
});

test("M4: item descriptions double-escape third-party HTML and format sections with semantic <p>/<br /> tags", async () => {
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
  assert.equal(xml.includes("<b>devices</b>"), false, "third-party HTML tags must never appear as raw HTML");

  const parsed = parser.parse(xml);
  const items = parsed.rss.channel.item as Array<Record<string, unknown>>;

  const first = defined(items[0]);
  const firstDesc = String(first.description);
  assert.equal(first.title, "Staff macOS & Jamf Engineer — Northstar <IT> & Co");
  assert.equal(first.link, `${siteUrl}/jobs/jamf-remote-1`);
  assert.equal((first.guid as Record<string, string>)["#text"], `${siteUrl}/jobs/jamf-remote-1`);
  assert.equal((first.guid as Record<string, string>)["@_isPermaLink"], "true");
  assert.equal(first.pubDate, "Sat, 03 Oct 2026 12:00:00 GMT");
  assert.match(firstDesc, /^<p>Company: Northstar &lt;IT&gt; &amp; Co/);
  assert.match(firstDesc, /Salary: \$150k–\$185k/);
  assert.match(firstDesc, /Location: San Francisco, CA, United States/);
  assert.match(firstDesc, /Workplace: Remote/);
  assert.match(firstDesc, /Visa sponsorship: Available/);
  assert.match(firstDesc, /<p>Tools: Jamf, Kandji\/Iru<br \/>Platforms: macOS<\/p>/);
  assert.match(firstDesc, /<p>Manage macOS and Windows endpoints with Jamf and Intune\.<\/p>/);
  assert.deepEqual(first.category, ["Jamf", "Kandji", "macOS", "Remote", "Staff", "macOS Platform"]);

  const untrusted = items.find((item) => String(item.link).includes("job%2Fwith%20spaces%26chars"));
  assert.ok(untrusted, "job IDs with special chars must be URL-encoded");
  const untrustedDesc = String(untrusted.description);
  assert.equal(untrustedDesc.includes("<b>devices</b>"), false, "decoded description must NOT contain live third-party <b> tags");
  assert.match(untrustedDesc, /<p>Maintain &lt;b&gt;devices&lt;\/b&gt; &amp; scripts \]\]&gt; safely with control chars\.<\/p>/);
  assert.match(untrustedDesc, /Company: Evil &amp; &lt;Corp&gt;/);
  assert.match(untrustedDesc, /Source: Workday \/ Evil &lt;Corp&gt;/);
  assert.equal((untrusted.category as string[]).includes("Unknown"), false, "Unknown workplace is omitted from categories");
});

test("L1: pubDate is omitted when posted date is unknown or invalid, and emitted when evidence confirms it", async () => {
  const dateFeed: JobsFeed = {
    updatedAt: "2026-10-04T06:00:00Z",
    source: { name: "Fixture", url: "https://example.com" },
    jobs: [
      makeJob("known-date", {
        title: "Endpoint Engineer (Known Date)",
        postedAt: "2026-10-03T12:00:00Z",
        fetchedAt: "2026-10-04T00:00:00Z"
      }),
      makeJob("unknown-same-timestamp", {
        title: "Endpoint Engineer (Unknown Date)",
        postedAt: "2026-10-04T00:00:00Z",
        fetchedAt: "2026-10-04T00:00:00Z",
        tags: ["Endpoint"]
      }),
      makeJob("known-via-evidence", {
        title: "Endpoint Engineer (Evidence Date)",
        postedAt: "2026-10-02T00:00:00Z",
        fetchedAt: "2026-10-02T00:00:00Z",
        postedAtEvidence: "Posted 2 days ago"
      }),
      makeJob("invalid-date", {
        title: "Endpoint Engineer (Invalid Date)",
        postedAt: "not-a-date",
        fetchedAt: "2026-10-02T08:30:00Z"
      })
    ]
  };

  const response = createJobsRssResponse(dateFeed, "https://endpointjobs.dev/feed.xml", now);
  assert.equal(response.status, 200);
  const xml = await response.text();
  assert.equal(XMLValidator.validate(xml), true);

  const parsed = parser.parse(xml);
  const items = parsed.rss.channel.item as Array<Record<string, unknown>>;
  const byId = new Map(items.map((item) => [String(item.link).split("/").at(-1), item]));

  assert.equal(byId.get("known-date")?.pubDate, "Sat, 03 Oct 2026 12:00:00 GMT");
  assert.equal(byId.get("unknown-same-timestamp")?.pubDate, undefined, "pubDate must be omitted when postedAt===fetchedAt without evidence");
  assert.equal(byId.get("known-via-evidence")?.pubDate, "Fri, 02 Oct 2026 00:00:00 GMT");
  assert.equal(byId.get("invalid-date")?.pubDate, undefined, "pubDate must be omitted when postedAt is invalid");

  // Also test buildJobsRssXml fallback for invalid updatedAt
  const invalidUpdatedFeed: JobsFeed = {
    updatedAt: "invalid-date",
    source: { name: "Fixture", url: "https://example.com" },
    jobs: [makeJob("bad-dates", { postedAt: "invalid", fetchedAt: "also-invalid" })]
  };
  const collection = queryRssJobs(invalidUpdatedFeed, new URLSearchParams(), now);
  assert.ok(collection.ok);
  const fallbackXml = buildJobsRssXml(collection.body, { now });
  assert.equal(XMLValidator.validate(fallbackXml), true);
  assert.equal(fallbackXml.includes("<pubDate>"), false);
  assert.match(fallbackXml, /<lastBuildDate>Sun, 04 Oct 2026 12:00:00 GMT<\/lastBuildDate>/);
});

test("M2: RSS deduplicates and canonicalizes jobs in real parity with the board pipeline", async () => {
  const longDescription = "Manage global endpoint engineering systems with Jamf, Intune, and automated OS compliance tooling across macOS and Windows devices. ".repeat(12);
  const dupFeed: JobsFeed = {
    updatedAt: "2026-10-04T06:00:00Z",
    source: { name: "Fixture", url: "https://example.com" },
    jobs: [
      makeJob("ashby-harvey-1", {
        title: "Sr. Systems Engineer, Client Engineering",
        company: "Harvey AI",
        location: "San Francisco, CA",
        workplace: "Hybrid",
        source: "Ashby",
        attributionLabel: "Ashby / Harvey",
        applyUrl: "https://jobs.ashbyhq.com/harvey/123",
        description: longDescription
      }),
      makeJob("aidevboard-harvey-dup", {
        title: "Sr. Systems Engineer, Client Engineering",
        company: "Harvey AI",
        location: "San Francisco, CA",
        workplace: "Hybrid",
        source: "AI Dev Board",
        attributionLabel: "AI Dev Board",
        applyUrl: "https://jobs.ashbyhq.com/harvey/123?utm_source=aidevboard",
        description: longDescription
      }),
      makeJob("greenhouse-spacex-1", {
        title: "IT Windows Systems Administrator",
        company: "SpaceX",
        location: "Hawthorne, CA",
        workplace: "On-site",
        source: "Greenhouse",
        attributionLabel: "Greenhouse / SpaceX",
        applyUrl: "https://boards.greenhouse.io/spacex/jobs/1",
        description: `${longDescription} SpaceX fleet operations.`
      }),
      makeJob("muse-spacex-twin", {
        title: "IT Windows Systems Administrator (Alt Title)",
        company: "SpaceX",
        location: "Los Angeles, CA",
        workplace: "On-site",
        source: "The Muse",
        attributionLabel: "The Muse",
        applyUrl: "https://www.themuse.com/jobs/spacex/1",
        description: `${longDescription} SpaceX fleet operations.`
      })
    ]
  };

  const response = createJobsRssResponse(dupFeed, "https://endpointjobs.dev/feed.xml", now);
  assert.equal(response.status, 200);
  const parsed = parser.parse(await response.text());
  const items = parsed.rss.channel.item as Array<{ link: string }>;
  assert.deepEqual(
    items.map((item) => item.link),
    [`${siteUrl}/jobs/ashby-harvey-1`, `${siteUrl}/jobs/greenhouse-spacex-1`],
    "both posting-URL duplicates and canonical description twins must be collapsed to their direct canonical postings"
  );

  // Real bundled feed parity against board's prepareBoardFeed + selectVisibleJobs + canonical SEO filter
  const preparedEligible = prepareBoardFeed(bundledFeed, now).jobs.filter(isRssEligibleJob);
  const canonicalEligible = getCanonicalSeoJobs(preparedEligible);

  const scenarios: Array<{ query: string; filters: FilterState }> = [
    { query: "", filters: initialFilterState },
    { query: "tools=Jamf", filters: { ...initialFilterState, selectedTools: ["Jamf"] } },
    { query: "workplace=Remote", filters: { ...initialFilterState, workplace: "Remote" } },
    { query: "minSalary=150000", filters: { ...initialFilterState, minimumSalary: "150000" } }
  ];

  for (const { query, filters } of scenarios) {
    const expectedBoardVisible = selectVisibleJobs(canonicalEligible, filters).visibleJobs.slice(0, rssDefaultLimit);
    const rssResponse = createJobsRssResponse(
      bundledFeed,
      `https://endpointjobs.dev/feed.xml${query ? `?${query}` : ""}`,
      now
    );
    assert.equal(rssResponse.status, 200);
    const xml = await rssResponse.text();
    assert.equal(XMLValidator.validate(xml), true);
    const rssParsed = parser.parse(xml);
    const rssItems = (rssParsed.rss.channel.item ?? []) as Array<{ link: string }>;
    const rssIds = rssItems.map((item) => decodeURIComponent(item.link.replace(`${siteUrl}/jobs/`, "")));

    assert.deepEqual(
      rssIds,
      expectedBoardVisible.map((job) => job.id),
      `RSS items must match deduplicated canonical board pipeline for "${query || "(unfiltered)"}"`
    );

    if (filters.workplace === "Any") {
      assert.equal(
        rssIds.some((id) => id.startsWith("aidevboard-harvey-ai-")),
        false,
        "duplicate Harvey AI aggregator copies must be collapsed when direct Ashby twins are in scope"
      );
    }
  }
});

test("M3: RSS defaults to limit=100 (capped at 100), board RSS URLs drop sort, and sort-only is not marked filtered", async () => {
  const manyJobsFeed: JobsFeed = {
    updatedAt: "2026-10-04T06:00:00Z",
    source: { name: "Fixture", url: "https://example.com" },
    jobs: Array.from({ length: 120 }, (_, index) =>
      makeJob(`job-${String(index).padStart(3, "0")}`, {
        title: `Endpoint Engineer ${index}`,
        company: `Company ${index}`,
        postedAt: new Date(now.getTime() - index * 3_600_000).toISOString()
      })
    )
  };

  assert.equal(rssDefaultLimit, 100);
  const response = createJobsRssResponse(manyJobsFeed, "https://endpointjobs.dev/feed.xml", now);
  assert.equal(response.status, 200);
  const parsed = parser.parse(await response.text());
  const items = parsed.rss.channel.item as Array<Record<string, unknown>>;
  assert.equal(items.length, 100, "default RSS feed must return 100 items, not 20");

  // Board RSS URL drops sort
  const salarySortOnly: FilterState = { ...initialFilterState, sort: "salary" };
  const companySortOnly: FilterState = { ...initialFilterState, sort: "company" };
  assert.equal(getRssFeedPathForFilters(salarySortOnly), "/feed.xml");
  assert.equal(getRssFeedPathForFilters(companySortOnly), "/feed.xml");
  assert.equal(filterStateToRssSearchParams(salarySortOnly).has("sort"), false);

  const sortOnlyMeta = getRssFeedLinkMetadata(salarySortOnly);
  assert.equal(sortOnlyMeta.hasFilters, false, "sort-only state must not show Filtered");
  assert.equal(sortOnlyMeta.groupLabel, "RSS feed");
  assert.equal(sortOnlyMeta.openLabel, "Open RSS feed for all roles");
});

test("L3 & Nits: unknown query params are ignored, atom:link self is canonicalized, and channel <link> uses /[tool] or /remote", async () => {
  const urlA =
    "https://preview.example.com/feed.xml?utm_source=newsletter&workplace=Remote&tools=Jamf&limit=5&platforms=macOS&minSalary=150000&sponsorship=available&_=999";
  const urlB =
    "https://endpointjobs.dev/feed.xml?sponsorship=available&minSalary=150000&platforms=macOS&limit=5&tools=Jamf&workplace=Remote&utm_medium=social";

  const [resA, resB] = [
    createJobsRssResponse(sampleFeed, urlA, now),
    createJobsRssResponse(sampleFeed, urlB, now)
  ];
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);

  const [xmlA, xmlB] = await Promise.all([resA.text(), resB.text()]);
  assert.equal(XMLValidator.validate(xmlA), true);
  assert.equal(xmlA, xmlB, "parameter order and unknown tracking params must produce identical canonical RSS output");

  const parsed = parser.parse(xmlA);
  const channel = parsed.rss.channel;
  assert.equal(
    channel["atom:link"]["@_href"],
    `${siteUrl}/feed.xml?limit=5&minSalary=150000&platforms=macOS&sponsorship=available&tools=Jamf&workplace=Remote`
  );
  assert.equal(
    channel.link,
    `${siteUrl}/jamf?minSalary=150000&platforms=macOS&sponsorship=available&workplace=Remote`
  );
  assert.match(channel.title, /Endpoint Jobs — Remote, Jamf, macOS, \$150k\+, Visa: Available/);
  assert.match(channel.description, /filtered by Remote · Jamf · macOS · \$150k\+ · Visa: Available/);
  assert.equal(channel.item.length, 1);
  assert.equal(channel.item[0].link, `${siteUrl}/jobs/jamf-remote-1`);

  // Single tool -> /jamf
  const jamfRes = createJobsRssResponse(sampleFeed, "https://endpointjobs.dev/feed.xml?tools=Jamf&utm_campaign=x", now);
  const jamfParsed = parser.parse(await jamfRes.text());
  assert.equal(jamfParsed.rss.channel.link, `${siteUrl}/jamf`);
  assert.equal(jamfParsed.rss.channel["atom:link"]["@_href"], `${siteUrl}/feed.xml?tools=Jamf`);

  // Remote-only -> /remote
  const remoteRes = createJobsRssResponse(sampleFeed, "https://endpointjobs.dev/feed.xml?workplace=Remote", now);
  const remoteParsed = parser.parse(await remoteRes.text());
  assert.equal(remoteParsed.rss.channel.link, `${siteUrl}/remote`);
  assert.equal(remoteParsed.rss.channel["atom:link"]["@_href"], `${siteUrl}/feed.xml?workplace=Remote`);

  // Invalid values for known filter params still return 400 JSON with no-store
  const invalidUrls = [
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

test("RSS prints blank and padded listing fields as they were published", async () => {
  const itemOf = async (overrides: Partial<Job>) => {
    const feed = { ...bundledFeed, jobs: [makeJob("odd", overrides)] };
    const xml = await createJobsRssResponse(feed, "https://endpointjobs.dev/feed.xml", now).text();
    return xml.slice(xml.indexOf("<item>"), xml.indexOf("</item>"));
  };
  assert.match(await itemOf({ title: "" }), /<title> — Acme Corp<\/title>/);
  assert.match(await itemOf({ company: " " }), /<title>Senior Endpoint Engineer<\/title>/);
  assert.match(await itemOf({ employmentType: " " }), / · Type:  · Source: Greenhouse \/ Acme Corp/);
  assert.doesNotMatch(await itemOf({ employmentType: "" }), /Type:/);
});

test("feed URLs leave out blank values and trim the rest", () => {
  assert.equal(getRssFeedUrl({ tools: " Jamf ", q: "", location: " " }), `${siteUrl}/feed.xml?tools=Jamf`);
});

test("L2: board filter state maps cleanly to valid /feed.xml URLs and RssFeedLink labels are honest about account toggles and truncation", () => {
  assert.equal(getRssFeedPathForFilters(initialFilterState), "/feed.xml");

  const singleToolFilters: FilterState = { ...initialFilterState, selectedTools: ["Jamf"] };
  assert.equal(getRssFeedPathForFilters(singleToolFilters), "/feed.xml?tools=Jamf");

  const remotePresetFilters: FilterState = { ...initialFilterState, workplace: "Remote" };
  assert.equal(getRssFeedPathForFilters(remotePresetFilters), "/feed.xml?workplace=Remote");

  const richFilters: FilterState = {
    query: `  ${"endpoint ".repeat(30)}  `,
    locationQuery: "  Austin  ",
    selectedPlatforms: platformOptions.slice(0, 2),
    selectedTools: toolOptions.slice(0, 2),
    selectedMetroAreas: metroAreaOptions.slice(0, 2),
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
  assert.equal(params.has("sort"), false, "board RSS links must omit sort so feeds stay newest-first");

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
  assert.equal(queryResult.body.filters.sort, "newest");

  // L2: honest labels for savedOnly, hideViewed, and >200-char query
  const savedMeta = getRssFeedLinkMetadata(singleToolFilters, { savedOnly: true });
  assert.equal(savedMeta.hasAccountViewFilters, true);
  assert.match(savedMeta.openLabel, /public board filters/i);
  assert.match(savedMeta.openLabel, /excludes saved-only toggle/i);
  assert.match(savedMeta.copyLabel, /excludes saved-only toggle/i);

  const bothAccountMeta = getRssFeedLinkMetadata(initialFilterState, { savedOnly: true, hideViewed: true });
  assert.match(bothAccountMeta.openLabel, /all public roles/i);
  assert.match(bothAccountMeta.openLabel, /excludes saved-only and hide-viewed toggles/i);

  const truncatedMeta = getRssFeedLinkMetadata(richFilters, { hideViewed: true });
  assert.equal(truncatedMeta.isTextTruncated, true);
  assert.match(truncatedMeta.openLabel, /excludes hide-viewed toggle/i);
  assert.match(truncatedMeta.openLabel, /truncated to 200 characters/i);
});

test("M1 & Route Handler: GET/OPTIONS work end-to-end with Allow header and EVERY app route preserves RSS autodiscovery", async () => {
  const okResponse = await getRssRoute(new Request("https://endpointjobs.dev/feed.xml?limit=3&utm_source=test"));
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
  assert.equal(optionsResponse.headers.get("allow"), "GET, HEAD, OPTIONS");
  assert.equal(optionsResponse.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS");

  // Runtime metadata checks
  assert.equal(rssFeedAlternates()["application/rss+xml"][0]?.url, getRssFeedUrl());

  const boardRss = boardMetadata.alternates?.types?.["application/rss+xml"];
  assert.ok(Array.isArray(boardRss) && boardRss[0]?.url === getRssFeedUrl());

  const remoteRss = remoteMetadata.alternates?.types?.["application/rss+xml"];
  assert.ok(
    Array.isArray(remoteRss) && remoteRss[0]?.url === getRssFeedUrl({ workplace: "Remote" }),
    "/remote metadata must advertise workplace=Remote RSS feed"
  );

  const jamfMetadata = await generateToolMetadata({ params: Promise.resolve({ tool: "jamf" }) });
  const jamfRss = jamfMetadata.alternates?.types?.["application/rss+xml"];
  assert.ok(
    Array.isArray(jamfRss) && jamfRss[0]?.url === getRssFeedUrl({ tools: "Jamf" }),
    "/jamf metadata must advertise tools=Jamf RSS feed"
  );

  const kandjiMetadata = await generateToolMetadata({ params: Promise.resolve({ tool: "kandji" }) });
  const kandjiRss = kandjiMetadata.alternates?.types?.["application/rss+xml"];
  assert.ok(
    Array.isArray(kandjiRss) && kandjiRss[0]?.url === getRssFeedUrl({ tools: "Kandji" }),
    "/kandji metadata must advertise tools=Kandji RSS feed"
  );

  const jobsDirMetadata = await generateJobsDirectoryMetadata({ searchParams: Promise.resolve({}) });
  const jobsDirRss = jobsDirMetadata.alternates?.types?.["application/rss+xml"];
  assert.ok(
    Array.isArray(jobsDirRss) && jobsDirRss[0]?.url === getRssFeedUrl(),
    "/jobs metadata must preserve RSS autodiscovery"
  );

  // Exhaustive walk across EVERY page.tsx and layout.tsx under src/app
  const appFiles = walkAppFiles(appDirectory);
  const checkedRoutes = new Set<string>();

  for (const filePath of appFiles) {
    const rel = relative(appDirectory, filePath);
    checkedRoutes.add(rel);
    const source = readFileSync(filePath, "utf8");

    if (rel === "page.tsx") {
      assert.equal(
        /\balternates\s*:/.test(source),
        false,
        "src/app/page.tsx inherits alternates (including RSS types) from layout.tsx"
      );
      continue;
    }

    if (/\balternates\s*:/.test(source)) {
      assert.match(
        source,
        /alternates\s*:\s*\{[\s\S]*?types\s*:\s*rssFeedAlternates\(/,
        `${rel} defines alternates without types: rssFeedAlternates(...) — Next.js shallow merge would drop RSS autodiscovery`
      );
    }
  }

  for (const requiredRoute of [
    "layout.tsx",
    "page.tsx",
    "board/page.tsx",
    "[tool]/page.tsx",
    "remote/page.tsx",
    "jobs/page.tsx",
    "jobs/[id]/page.tsx",
    "api-docs/page.tsx",
    "mcp/page.tsx",
    "privacy/page.tsx",
    "account/page.tsx"
  ]) {
    assert.ok(checkedRoutes.has(requiredRoute), `expected route file ${requiredRoute} to be audited`);
  }
});
