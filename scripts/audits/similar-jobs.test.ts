import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SimilarJobs } from "../../src/components/similar-jobs";
import {
  getCanonicalOpenRoles,
  getFallbackOpenRoles,
  getSimilarJobs
} from "../../src/lib/similar-jobs";
import {
  daysAgo,
  deadAdzunaUrl,
  fixedAuditNow,
  makeAdzunaJob,
  makeJob
} from "./shared";

const now = fixedAuditNow;

function staleAt(daysOffset: number) {
  return new Date(now.getTime() + daysOffset * 24 * 60 * 60 * 1000).toISOString();
}

test("getSimilarJobs excludes the target job itself and duplicate IDs", () => {
  const target = makeJob({
    id: "target-jamf",
    company: "Acme Corp",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform"
  });
  const peer = makeJob({
    id: "peer-jamf",
    company: "Beta Corp",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform"
  });

  const result = getSimilarJobs(target, [target, target, peer, peer], { now });
  assert.deepEqual(
    result.map((job) => job.id),
    ["peer-jamf"]
  );
});

test("getSimilarJobs excludes stale, expired, source-freshness-expired, and excluded listings", () => {
  const target = makeJob({
    id: "target-intune",
    company: "Target Co",
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform"
  });

  const staleJob = makeJob({
    id: "stale-job",
    company: "Stale Co",
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    staleAfter: staleAt(-1)
  });

  const expiredAtJob = makeJob({
    id: "expired-at-job",
    company: "Expired Co",
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    staleAfter: staleAt(15),
    expiresAt: staleAt(-1)
  });

  const staleAdzunaJob = makeAdzunaJob({
    id: "stale-adzuna",
    company: "Adzuna Co",
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    fetchedAt: daysAgo(10),
    postedAt: daysAgo(12)
  });

  const excludedUrlJob = makeJob({
    id: "excluded-url",
    company: "Excluded Co",
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    sourceUrl: deadAdzunaUrl
  });

  const activeJob = makeJob({
    id: "active-intune",
    company: "Open Co",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform"
  });

  const result = getSimilarJobs(
    target,
    [staleJob, expiredAtJob, staleAdzunaJob, excludedUrlJob, activeJob],
    { now }
  );

  assert.deepEqual(
    result.map((job) => job.id),
    ["active-intune"]
  );
});

test("getSimilarJobs weights core endpoint management/scripting tools above supporting tools", () => {
  const target = makeJob({
    id: "target",
    company: "Origin Co",
    tools: ["Jamf", "PowerShell", "Okta"],
    platforms: ["macOS"],
    roleFamily: "Endpoint Engineering",
    seniority: "Senior",
    workplace: "Remote",
    location: "Remote, US"
  });

  const coreToolMatch = makeJob({
    id: "core-jamf",
    company: "Core Co",
    tools: ["Jamf"],
    platforms: ["Windows"],
    roleFamily: "Workplace Systems",
    seniority: "Associate",
    workplace: "On-site",
    location: "Berlin, Germany"
  });

  const scriptingToolMatch = makeJob({
    id: "core-powershell",
    company: "Script Co",
    tools: ["PowerShell"],
    platforms: ["Windows"],
    roleFamily: "Workplace Systems",
    seniority: "Associate",
    workplace: "On-site",
    location: "Berlin, Germany"
  });

  const supportingToolMatch = makeJob({
    id: "supporting-okta",
    company: "Identity Co",
    tools: ["Okta"],
    platforms: ["Windows"],
    roleFamily: "Workplace Systems",
    seniority: "Associate",
    workplace: "On-site",
    location: "Berlin, Germany"
  });

  const result = getSimilarJobs(
    target,
    [supportingToolMatch, coreToolMatch, scriptingToolMatch],
    { limit: 3, now }
  );

  assert.equal(result[2].id, "supporting-okta");
  assert.deepEqual(
    new Set(result.slice(0, 2).map((job) => job.id)),
    new Set(["core-jamf", "core-powershell"])
  );
});

test("getSimilarJobs scores platform, roleFamily, seniority, workplace, and location/country overlap", () => {
  const target = makeJob({
    id: "target-win",
    company: "Northstar",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Senior",
    workplace: "Hybrid",
    location: "Austin, TX"
  });

  // Same tool + platform + roleFamily + exact seniority + exact workplace + exact city
  const bestMatch = makeJob({
    id: "best-exact",
    company: "Alpha",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Senior",
    workplace: "Hybrid",
    location: "Austin, TX"
  });

  // Same tool + platform + roleFamily + adjacent seniority + same US state
  const strongStateMatch = makeJob({
    id: "strong-state",
    company: "Beta",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Staff",
    workplace: "Hybrid",
    location: "Dallas, TX"
  });

  // Same tool + platform + different roleFamily + same country
  const mediumUsMatch = makeJob({
    id: "medium-us",
    company: "Gamma",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Workplace Systems",
    seniority: "Mid",
    workplace: "On-site",
    location: "Seattle, WA"
  });

  // Same tool only, overseas on-site, different platform/role/seniority
  const weakOverseasMatch = makeJob({
    id: "weak-uk",
    company: "Delta",
    tools: ["Intune"],
    platforms: ["Linux"],
    roleFamily: "Endpoint Security",
    seniority: "Manager",
    workplace: "On-site",
    location: "London, UK"
  });

  const result = getSimilarJobs(
    target,
    [weakOverseasMatch, mediumUsMatch, strongStateMatch, bestMatch],
    { limit: 4, now }
  );

  assert.deepEqual(
    result.map((job) => job.id),
    ["best-exact", "strong-state", "medium-us", "weak-uk"]
  );
});

test("getSimilarJobs respects resolved explicit on-site workplace text", () => {
  const target = makeJob({
    id: "target-remote",
    company: "Remote First",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote, US"
  });

  const trueRemote = makeJob({
    id: "true-remote",
    company: "Cloud Co",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote, US"
  });

  const disguisedOnsite = makeJob({
    id: "disguised-onsite",
    company: "Office Co",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote, US",
    summary: "This role is not a remote or hybrid position and requires in-office attendance."
  });

  const result = getSimilarJobs(target, [disguisedOnsite, trueRemote], {
    limit: 2,
    now
  });

  assert.deepEqual(
    result.map((job) => job.id),
    ["true-remote", "disguised-onsite"]
  );
});

test("getSimilarJobs prefers company diversity when other strong matches exist without promoting weak matches", () => {
  const target = makeJob({
    id: "target-jamf",
    company: "OriginCo",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    workplace: "Remote",
    location: "Remote, US"
  });

  const sameCompanyRoles = [1, 2, 3, 4].map((index) =>
    makeJob({
      id: `mega-${index}`,
      company: "MegaCorp",
      tools: ["Jamf", "Kandji"],
      platforms: ["macOS"],
      roleFamily: "macOS Platform",
      seniority: "Senior",
      workplace: "Remote",
      location: "Remote, US",
      postedAt: daysAgo(index)
    })
  );

  // Slightly lower score (different workplace: Hybrid vs Remote -> -6 pts), different companies
  const diverseStrongA = makeJob({
    id: "diverse-a",
    company: "FleetCo",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    workplace: "Hybrid",
    location: "Remote, US"
  });

  const diverseStrongB = makeJob({
    id: "diverse-b",
    company: "AppleOps",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    workplace: "Hybrid",
    location: "Remote, US"
  });

  // Unrelated role from another company should NOT beat MegaCorp #2
  const unrelatedOther = makeJob({
    id: "unrelated-other",
    company: "UnrelatedCo",
    tools: ["Tanium"],
    platforms: ["Linux"],
    roleFamily: "Endpoint Security",
    seniority: "Associate",
    workplace: "On-site",
    location: "Tokyo, Japan"
  });

  const result = getSimilarJobs(
    target,
    [...sameCompanyRoles, diverseStrongA, diverseStrongB, unrelatedOther],
    { limit: 4, now }
  );

  assert.equal(result[0].id, "mega-1");
  assert.ok(result.some((job) => job.id === "diverse-a"), "includes strong diverse match A");
  assert.ok(result.some((job) => job.id === "diverse-b"), "includes strong diverse match B");
  assert.equal(
    result.some((job) => job.id === "unrelated-other"),
    false,
    "does not promote unrelated role over a strong match"
  );
  assert.equal(
    result.filter((job) => job.company === "MegaCorp").length,
    2,
    "avoids filling all 4 slots with MegaCorp when strong alternatives exist"
  );
});

test("getSimilarJobs uses deterministic recency and id tiebreaking independent of input order", () => {
  const target = makeJob({
    id: "target-tie",
    company: "TargetCo",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote"
  });

  const newest = makeJob({
    id: "job-z-newest",
    company: "Co A",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote",
    postedAt: daysAgo(1)
  });

  const sameTimeA = makeJob({
    id: "job-a-same",
    company: "Co B",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote",
    postedAt: daysAgo(4)
  });

  const sameTimeB = makeJob({
    id: "job-b-same",
    company: "Co C",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote",
    postedAt: daysAgo(4)
  });

  const unknownDate = makeJob({
    id: "job-0-unknown",
    company: "Co D",
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    seniority: "Mid",
    workplace: "Remote",
    location: "Remote",
    postedAt: now.toISOString(),
    fetchedAt: now.toISOString()
  });

  const forward = getSimilarJobs(
    target,
    [newest, sameTimeA, sameTimeB, unknownDate],
    { limit: 4, now }
  );
  const reversed = getSimilarJobs(
    target,
    [unknownDate, sameTimeB, sameTimeA, newest],
    { limit: 4, now }
  );

  const expected = ["job-z-newest", "job-a-same", "job-b-same", "job-0-unknown"];
  assert.deepEqual(
    forward.map((job) => job.id),
    expected
  );
  assert.deepEqual(
    reversed.map((job) => job.id),
    expected
  );
});

test("getSimilarJobs handles limit edge cases and empty/small feeds cleanly", () => {
  const target = makeJob({ id: "target-empty", company: "Origin" });
  const candidates = [1, 2, 3, 4, 5].map((index) =>
    makeJob({
      id: `cand-${index}`,
      company: `Company ${index}`,
      postedAt: daysAgo(index)
    })
  );

  assert.deepEqual(getSimilarJobs(target, [], { now }), []);
  assert.deepEqual(getSimilarJobs(target, [target], { now }), []);
  assert.deepEqual(getSimilarJobs(target, candidates, { limit: 0, now }), []);
  assert.deepEqual(getSimilarJobs(target, candidates, { limit: -3, now }), []);
  assert.deepEqual(getSimilarJobs(target, candidates, { limit: Number.NaN, now }), []);
  assert.equal(getSimilarJobs(target, candidates, { now }).length, 4);
  assert.equal(getSimilarJobs(target, candidates, { limit: 3.9, now }).length, 3);
  assert.equal(getSimilarJobs(target, candidates.slice(0, 2), { limit: 5, now }).length, 2);
});

test("getFallbackOpenRoles returns fresh, high-signal, diverse open roles and honors slugHint", () => {
  const expired = makeJob({
    id: "fallback-expired",
    company: "ExpiredCo",
    staleAfter: staleAt(-2),
    tools: ["Jamf", "Kandji"],
    salary: { min: 180000, max: 210000, currency: "USD", label: "$180k-$210k" }
  });

  const freshHighSignalA = makeJob({
    id: "fallback-fresh-a",
    company: "SignalCo A",
    postedAt: daysAgo(1),
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    salary: { min: 150000, max: 180000, currency: "USD", label: "$150k-$180k" },
    description: "Own enterprise Windows Autopilot and Intune architecture. ".repeat(15)
  });

  const freshSameCompany = makeJob({
    id: "fallback-fresh-a2",
    company: "SignalCo A",
    postedAt: daysAgo(1),
    tools: ["Intune", "Autopilot"],
    platforms: ["Windows"],
    roleFamily: "Windows Platform",
    salary: { min: 150000, max: 180000, currency: "USD", label: "$150k-$180k" },
    description: "Own enterprise Windows Autopilot and Intune architecture. ".repeat(15)
  });

  const freshHighSignalB = makeJob({
    id: "fallback-fresh-b",
    company: "SignalCo B",
    postedAt: daysAgo(2),
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    salary: { min: 160000, max: 190000, currency: "USD", label: "$160k-$190k" },
    description: "Lead macOS fleet automation with Jamf and Kandji. ".repeat(15)
  });

  const oldLowSignal = makeJob({
    id: "fallback-old-low",
    company: "OldCo",
    postedAt: now.toISOString(),
    fetchedAt: now.toISOString(),
    tools: [],
    platforms: ["Windows"],
    roleFamily: "Workplace Systems",
    termsProfile: "attribution-required"
  });

  const defaultResult = getFallbackOpenRoles(
    [expired, oldLowSignal, freshHighSignalA, freshSameCompany, freshHighSignalB],
    { limit: 3, now }
  );

  assert.equal(
    defaultResult.some((job) => job.id === "fallback-expired"),
    false,
    "excludes expired jobs"
  );
  assert.deepEqual(
    defaultResult.slice(0, 2).map((job) => job.id),
    ["fallback-fresh-a", "fallback-fresh-b"],
    "prefers distinct companies and role families at the top"
  );
  assert.equal(defaultResult[2].id, "fallback-fresh-a2");

  const slugMatched = getFallbackOpenRoles(
    [freshHighSignalA, freshHighSignalB, oldLowSignal],
    { limit: 2, now, slugHint: "senior-jamf-macos-engineer-expired" }
  );
  assert.equal(slugMatched[0].id, "fallback-fresh-b");
  assert.deepEqual(getFallbackOpenRoles([], { now }), []);
  assert.deepEqual(getFallbackOpenRoles([freshHighSignalA], { limit: 0, now }), []);
});

test("getCanonicalOpenRoles drops non-canonical copies and twins of targetJob", () => {
  const description = "Manage endpoint security and Jamf Pro automation across the fleet. ".repeat(30);
  const direct = makeJob({
    id: "direct-jamf",
    company: "Acme Corp",
    source: "Greenhouse",
    description,
    sourceUrl: "https://boards.greenhouse.io/acme/jobs/1",
    applyUrl: "https://boards.greenhouse.io/acme/jobs/1"
  });
  const aggregatedTwin = makeJob({
    id: "agg-jamf",
    company: "Acme Corp",
    source: "The Muse",
    description,
    sourceUrl: "https://www.themuse.com/jobs/acme/1",
    applyUrl: "https://www.themuse.com/jobs/acme/1"
  });
  const otherOpenRole = makeJob({
    id: "other-open",
    company: "Beta Corp",
    source: "Lever",
    description: "Manage Intune Windows fleet and PowerShell remediation. ".repeat(30),
    sourceUrl: "https://jobs.lever.co/beta/2",
    applyUrl: "https://jobs.lever.co/beta/2"
  });

  const allCanonical = getCanonicalOpenRoles([direct, aggregatedTwin, otherOpenRole], now);
  assert.deepEqual(
    allCanonical.map((job) => job.id),
    ["direct-jamf", "other-open"]
  );

  const excludingDirect = getCanonicalOpenRoles(
    [direct, aggregatedTwin, otherOpenRole],
    now,
    direct
  );
  assert.deepEqual(
    excludingDirect.map((job) => job.id),
    ["other-open"]
  );
});

test("SimilarJobs component renders accessible cards, shown salary, chips, and returns empty for no jobs", () => {
  const emptyMarkup = renderToStaticMarkup(
    SimilarJobs({
      heading: "Similar open roles",
      kicker: "Related roles",
      jobs: [],
      now
    })
  );
  assert.equal(emptyMarkup, "");

  const withSalary = makeJob({
    id: "card-1",
    title: "Senior macOS Endpoint Engineer",
    company: "Fleet Systems",
    location: "Austin, TX",
    workplace: "Hybrid",
    postedAt: daysAgo(2),
    salary: { min: 155000, max: 185000, currency: "USD", label: "$155k-$185k" },
    tools: ["Kandji", "Jamf", "Okta"],
    platforms: ["macOS", "iOS"]
  });

  const withDefaultCurrencySalary = makeJob({
    id: "card-2",
    title: "Windows Systems Engineer",
    company: "Euro Corp",
    location: "Berlin, Germany",
    workplace: "On-site",
    postedAt: now.toISOString(),
    fetchedAt: now.toISOString(),
    salary: {
      min: 90000,
      max: 110000,
      currency: "EUR",
      currencySource: "default",
      label: "€90k-€110k"
    },
    tools: ["Intune"],
    platforms: ["Windows"]
  });

  const markup = renderToStaticMarkup(
    SimilarJobs({
      heading: "Similar open roles",
      kicker: "Related roles",
      jobs: [withSalary, withDefaultCurrencySalary],
      now
    })
  );

  assert.match(markup, /<section[^>]*aria-labelledby="similar-jobs-heading"/);
  assert.match(markup, /<h2 id="similar-jobs-heading">Similar open roles<\/h2>/);
  assert.match(markup, /href="\/jobs\/card-1"/);
  assert.match(markup, /Senior macOS Endpoint Engineer/);
  assert.match(markup, /Fleet Systems/);
  assert.match(markup, /\$155k–\$185k/);
  assert.match(markup, /Kandji\/Iru/);
  assert.match(markup, /\+1 more/);
  assert.match(markup, /2d ago/);
  assert.match(markup, /href="\/jobs\/card-2"/);
  assert.match(markup, /Date unknown/);
  assert.equal(markup.includes("€90k"), false, "omits unverified default-currency salary");
});

test("JobPage and JobNotFound render SimilarJobs sections with active canonical open roles", async (context) => {
  const { default: feedData } = await import("../../src/data/jobs.json");
  const { default: JobPage } = await import("../../src/app/jobs/[id]/page");
  const { default: JobNotFound } = await import("../../src/app/jobs/[id]/not-found");

  const jobs = feedData.jobs as import("../../src/types/job").Job[];
  const originalJobs = [...jobs];
  const target = makeJob({
    id: "detail-target-jamf",
    title: "Staff Jamf Platform Engineer",
    company: "Target Co",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Staff",
    sourceUrl: "https://example.com/detail-target-jamf",
    applyUrl: "https://example.com/detail-target-jamf/apply"
  });
  const similarActive = makeJob({
    id: "detail-similar-jamf",
    title: "Senior macOS Jamf Engineer",
    company: "Peer Co",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    salary: { min: 165000, max: 195000, currency: "USD", label: "$165k-$195k" },
    sourceUrl: "https://example.com/detail-similar-jamf",
    applyUrl: "https://example.com/detail-similar-jamf/apply"
  });
  const expiredPeer = makeJob({
    id: "detail-expired-jamf",
    title: "Expired Jamf Engineer",
    company: "Closed Co",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    staleAfter: staleAt(-2),
    sourceUrl: "https://example.com/detail-expired-jamf",
    applyUrl: "https://example.com/detail-expired-jamf/apply"
  });

  jobs.splice(0, jobs.length, target, similarActive, expiredPeer);
  context.mock.timers.enable({ apis: ["Date"], now });

  try {
    const detailElement = await JobPage({
      params: Promise.resolve({ id: target.id })
    });
    const detailMarkup = renderToStaticMarkup(detailElement);
    assert.match(detailMarkup, /Similar open roles/);
    assert.match(detailMarkup, /href="\/jobs\/detail-similar-jamf"/);
    assert.match(detailMarkup, /\$165k–\$195k/);
    assert.equal(detailMarkup.includes("detail-expired-jamf"), false);
    assert.equal(detailMarkup.includes('href="/jobs/detail-target-jamf"'), false);

    const notFoundElement = await JobNotFound();
    const notFoundMarkup = renderToStaticMarkup(notFoundElement);
    assert.match(notFoundMarkup, /<h1>Job not found<\/h1>/);
    assert.match(notFoundMarkup, /Current open roles/);
    assert.match(notFoundMarkup, /href="\/jobs\/detail-similar-jamf"/);
    assert.equal(notFoundMarkup.includes("detail-expired-jamf"), false);
  } finally {
    jobs.splice(0, jobs.length, ...originalJobs);
    context.mock.timers.reset();
  }
});
