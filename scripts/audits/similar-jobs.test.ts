import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SimilarJobs } from "../../src/components/similar-jobs";
import { getCanonicalSeoJobs } from "../../src/lib/job-seo";
import { isActiveJob } from "../../src/lib/jobs";
import { resetPublishedJobsFeedForTests } from "../../src/lib/published-jobs-feed";
import { getMemoizedFallbackOpenRoles, getMemoizedSimilarJobs } from "../../src/lib/similar-jobs";
import type { Job, JobsFeed } from "../../src/types/job";
import {
  daysAgo,
  deadAdzunaUrl,
  feed as bundledFeed,
  fixedAuditNow,
  makeAdzunaJob,
  makeJob as makeAuditJob
} from "./shared";

const now = fixedAuditNow;

/** A job with its own title and posting URL, so the pool does not merge it with another fixture. */
function makeJob(overrides: Partial<Job> & { id: string }) {
  return makeAuditJob({
    title: `Endpoint Engineer ${overrides.id}`,
    sourceUrl: `https://example.com/${overrides.id}`,
    applyUrl: `https://example.com/${overrides.id}/apply`,
    ...overrides
  });
}

function makeFeed(jobs: Job[]): JobsFeed {
  return {
    updatedAt: now.toISOString(),
    source: { name: "Synthetic Test Feed", url: "https://example.com/feed.json" },
    jobs
  };
}

function getSimilarJobs(
  target: Job,
  jobs: Job[],
  options: Parameters<typeof getMemoizedSimilarJobs>[2]
) {
  return getMemoizedSimilarJobs(makeFeed(jobs), target, options);
}

function getFallbackOpenRoles(jobs: Job[], options: Parameters<typeof getMemoizedFallbackOpenRoles>[1]) {
  return getMemoizedFallbackOpenRoles(makeFeed(jobs), options);
}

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

test("getSimilarJobs excludes stale, source-freshness-expired, and excluded listings consistently with isActiveJob", () => {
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
    roleFamily: "Windows Platform",
    staleAfter: staleAt(15),
    expiresAt: staleAt(-1)
  });

  assert.deepEqual(
    [staleJob, staleAdzunaJob, excludedUrlJob, activeJob].filter((job) => isActiveJob(job, now)),
    [activeJob]
  );

  const result = getSimilarJobs(
    target,
    [staleJob, staleAdzunaJob, excludedUrlJob, activeJob],
    { now }
  );

  assert.deepEqual(
    result.map((job) => job.id),
    ["active-intune"]
  );
});

test("getSimilarJobs enforces a minimum relevance score and domain overlap floor", () => {
  const target = makeJob({
    id: "target-niche",
    company: "Origin Co",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    workplace: "Remote",
    location: "Remote, US"
  });

  const zeroOverlap = makeJob({
    id: "zero-overlap",
    company: "Zero Co",
    tools: ["Tanium"],
    platforms: ["Linux"],
    roleFamily: "Endpoint Security",
    seniority: "Associate",
    workplace: "On-site",
    location: "Tokyo, Japan"
  });

  // Shares seniority, workplace, and country, but zero tools/platforms/roleFamily.
  const metadataOnlyOverlap = makeJob({
    id: "metadata-only",
    company: "Meta Co",
    tools: ["Tanium"],
    platforms: ["Linux"],
    roleFamily: "Endpoint Security",
    seniority: "Senior",
    workplace: "Remote",
    location: "Remote, US"
  });

  const relevantPeer = makeJob({
    id: "relevant-peer",
    company: "AppleOps",
    tools: ["Jamf"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Mid",
    workplace: "Hybrid",
    location: "Austin, TX"
  });

  assert.deepEqual(
    getSimilarJobs(target, [zeroOverlap, metadataOnlyOverlap], { limit: 4, now }),
    [],
    "returns empty array when no candidate meets relevance floor"
  );

  assert.deepEqual(
    getSimilarJobs(target, [zeroOverlap, metadataOnlyOverlap, relevantPeer], {
      limit: 4,
      now
    }).map((job) => job.id),
    ["relevant-peer"],
    "returns fewer than limit instead of backfilling with unrelated listings"
  );
});

test("getSimilarJobs keeps a role that scores 10 and leaves out one that scores 9", () => {
  const target = makeJob({
    id: "target-floor",
    company: "Origin",
    tools: ["Okta", "Jamf", "Intune", "SCCM", "Fleet MDM", "Kandji", "NinjaOne"],
    platforms: [],
    roleFamily: "Automation",
    seniority: "Associate",
    workplace: "Unknown",
    location: "Remote"
  });
  // One shared supporting tool is worth 9. The shorter tool list adds 1 for its larger overlap.
  const scoresTen = makeJob({
    ...target,
    id: "scores-10",
    company: "Ten Co",
    tools: ["Okta", "Workspace ONE", "Tanium", "Google Workspace", "Entra ID"],
    roleFamily: "Device Compliance",
    seniority: "Manager",
    title: "Ten",
    sourceUrl: "https://example.com/ten",
    applyUrl: undefined
  });
  const scoresNine = makeJob({
    ...scoresTen,
    id: "scores-9",
    company: "Nine Co",
    tools: [...scoresTen.tools, "Autopilot", "PowerShell"],
    title: "Nine",
    sourceUrl: "https://example.com/nine"
  });

  assert.deepEqual(
    getSimilarJobs(target, [scoresNine, scoresTen], { now }).map((job) => job.id),
    ["scores-10"]
  );
});

test("ranking ignores repeated tools and values outside the taxonomy", () => {
  // The published feed is not validated, so a job can hold values that its type excludes.
  function readJob(id: string, fields: Record<string, unknown>): Job {
    return JSON.parse(JSON.stringify({
      ...makeJob({ id, company: `Company ${id}`, location: "Remote", workplace: "Unknown", tools: [], platforms: [] }),
      ...fields
    }));
  }
  const similarIds = (target: Job, jobs: Job[]) => getSimilarJobs(target, jobs, { now }).map((job) => job.id);
  const fallbackIds = (jobs: Job[]) => getFallbackOpenRoles(jobs, { now }).map((job) => job.id);
  const automation = { roleFamily: "Automation", seniority: "Associate" };
  const compliance = { roleFamily: "Device Compliance", seniority: "Manager" };

  assert.deepEqual(similarIds(readJob("target", { ...automation, tools: ["Okta", "Okta", "Jamf"] }), [
    readJob("lists-more", { ...compliance, tools: ["Okta", "Defender", "Entra ID"], postedAt: daysAgo(1) }),
    readJob("repeats", { ...compliance, tools: ["Okta", "Okta"], postedAt: daysAgo(2) })
  ]), ["repeats", "lists-more"], "a repeated tool counts once");

  const outside = { tools: ["Chef"], platforms: ["ChromeOS"], seniority: "Principal" };
  assert.deepEqual(similarIds(readJob("target", { ...automation, ...outside }), [
    readJob("same-unknown-values", { ...compliance, ...outside })
  ]), [], "unknown tools, platforms and seniority do not match each other");

  assert.deepEqual(similarIds(readJob("target", { ...automation, seniority: "Principal" }), [
    readJob("associate-older", { ...automation, postedAt: daysAgo(9) }),
    readJob("senior-newer", { ...automation, seniority: "Senior", postedAt: daysAgo(1) })
  ]), ["senior-newer", "associate-older"], "an unknown seniority is not next to Associate");

  assert.deepEqual(fallbackIds([
    readJob("jamf-twice", { tools: ["Jamf", "Jamf"], postedAt: daysAgo(2) }),
    readJob("jamf-once", { tools: ["Jamf"], postedAt: daysAgo(1) })
  ]), ["jamf-once", "jamf-twice"]);
  assert.deepEqual(fallbackIds([
    readJob("unknown-platform", { platforms: ["ChromeOS"], postedAt: daysAgo(2) }),
    readJob("no-platform", { postedAt: daysAgo(1) })
  ]), ["no-platform", "unknown-platform"]);
});

test("a feed keeps its fallback order for the hour, and its role pool until the hour or the job count changes", () => {
  const hourStart = new Date("2026-06-28T20:00:00.000Z").getTime();
  const minutesLater = (minutes: number) => new Date(hourStart + minutes * 60_000);
  const ids = (jobs: Job[]) => jobs.map((job) => job.id);

  const fallbackFeed = makeFeed([
    makeJob({
      id: "turns-3-days-old",
      company: "A",
      tools: [],
      platforms: [],
      postedAt: minutesLater(20 - 3 * 24 * 60).toISOString()
    }),
    makeJob({ id: "has-platform", company: "B", tools: [], platforms: ["macOS"], postedAt: daysAgo(5) })
  ]);
  const early = getMemoizedFallbackOpenRoles(fallbackFeed, { now: minutesLater(10) });
  assert.deepEqual(ids(early), ["turns-3-days-old", "has-platform"]);
  early.pop();
  assert.deepEqual(
    ids(getMemoizedFallbackOpenRoles(fallbackFeed, { now: minutesLater(40) })),
    ["turns-3-days-old", "has-platform"]
  );
  assert.deepEqual(
    ids(getMemoizedFallbackOpenRoles(fallbackFeed, { now: minutesLater(60) })),
    ["has-platform", "turns-3-days-old"]
  );

  const target = makeJob({ id: "target-pool", company: "Origin" });
  const expiring = makeFeed([
    makeJob({ id: "expires-soon", company: "A", postedAt: daysAgo(1), staleAfter: minutesLater(30).toISOString() }),
    makeJob({ id: "stays", company: "B", postedAt: daysAgo(2) })
  ]);
  const similarAt = (minutes: number) => ids(getMemoizedSimilarJobs(expiring, target, { now: minutesLater(minutes) }));
  assert.deepEqual(similarAt(0), ["expires-soon", "stays"]);
  assert.deepEqual(similarAt(60), ["stays"]);
  assert.deepEqual([120, 180].map(similarAt), [["stays"], ["stays"]]);
  assert.deepEqual(similarAt(45), ["expires-soon", "stays"], "a feed holds four hours");
  assert.deepEqual(similarAt(240), ["stays"]);
  assert.deepEqual(similarAt(45), ["stays"], "a fifth hour replaces the first");

  expiring.jobs.push(makeJob({ id: "added", company: "C", postedAt: daysAgo(3) }));
  assert.deepEqual(similarAt(46), ["stays", "added"]);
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

  assert.equal(result[2]?.id, "supporting-okta");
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

test("company diversity collapses corporate suffix variants", () => {
  for (const [company, variant, isSameCompany] of [
    ["Acme", "Acme", true],
    ["Acme", "Acme, Inc.", true],
    ["Acme", "Acme Holdings, LLC", true],
    ["Accenture", "Accenture PLC", true],
    ["Vanguard", "Vanguard Group", true],
    ["Wellington Management", "Wellington Management Company, LLP", true],
    ["Inc", "Inc, LLC", true],
    ["Inc", "LLC", false],
    ["Acme", "Acme Labs", false]
  ] as const) {
    // The variant is newer than the other company, so it comes second unless it counts as a repeat.
    const result = getSimilarJobs(makeJob({ id: "target", company: "OriginCo" }), [
      makeJob({ id: "first", company, postedAt: daysAgo(1) }),
      makeJob({ id: "variant", company: variant, postedAt: daysAgo(2) }),
      makeJob({ id: "other", company: "FleetCo", postedAt: daysAgo(3) })
    ], { now });
    assert.deepEqual(
      result.map((job) => job.id),
      isSameCompany ? ["first", "other", "variant"] : ["first", "variant", "other"],
      `${company} and ${variant}`
    );
  }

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

  const suffixVariants = [
    makeJob({
      id: "acme-bare",
      company: "Acme",
      tools: ["Jamf", "Kandji"],
      platforms: ["macOS"],
      roleFamily: "macOS Platform",
      seniority: "Senior",
      workplace: "Remote",
      location: "Remote, US",
      postedAt: daysAgo(1)
    }),
    makeJob({
      id: "acme-inc",
      company: "Acme, Inc.",
      tools: ["Jamf", "Kandji"],
      platforms: ["macOS"],
      roleFamily: "macOS Platform",
      seniority: "Senior",
      workplace: "Remote",
      location: "Remote, US",
      postedAt: daysAgo(2)
    }),
    makeJob({
      id: "acme-holdings-llc",
      company: "Acme Holdings, LLC",
      tools: ["Jamf", "Kandji"],
      platforms: ["macOS"],
      roleFamily: "macOS Platform",
      seniority: "Senior",
      workplace: "Remote",
      location: "Remote, US",
      postedAt: daysAgo(3)
    })
  ];

  // Slightly lower score (Hybrid vs Remote), distinct companies
  const diverseA = makeJob({
    id: "diverse-a",
    company: "FleetCo",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    workplace: "Hybrid",
    location: "Remote, US"
  });

  const diverseB = makeJob({
    id: "diverse-b",
    company: "AppleOps GmbH",
    tools: ["Jamf", "Kandji"],
    platforms: ["macOS"],
    roleFamily: "macOS Platform",
    seniority: "Senior",
    workplace: "Hybrid",
    location: "Remote, US"
  });

  const result = getSimilarJobs(
    target,
    [...suffixVariants, diverseA, diverseB],
    { limit: 3, now }
  );

  assert.deepEqual(
    result.map((job) => job.id),
    ["acme-bare", "diverse-a", "diverse-b"],
    "treats Acme, Acme Inc., and Acme Holdings LLC as one company for diversity"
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

  assert.equal(result[0]?.id, "mega-1");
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
  assert.deepEqual(getSimilarJobs(target, candidates, { limit: Number.POSITIVE_INFINITY, now }), []);
  assert.deepEqual(getFallbackOpenRoles(candidates, { limit: Number.POSITIVE_INFINITY, now }), []);
  assert.equal(getSimilarJobs(target, candidates, { now }).length, 4);
  assert.equal(getSimilarJobs(target, candidates, { limit: 3.9, now }).length, 3);
  assert.equal(getSimilarJobs(target, candidates.slice(0, 2), { limit: 5, now }).length, 2);
});

test("getFallbackOpenRoles returns fresh, high-signal, diverse open roles with corporate suffix normalization", () => {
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

  const freshSameCompanyVariant = makeJob({
    id: "fallback-fresh-a2",
    company: "SignalCo A, Inc.",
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
    [expired, oldLowSignal, freshHighSignalA, freshSameCompanyVariant, freshHighSignalB],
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
    "prefers distinct companies (across suffix variants) and role families at the top"
  );
  assert.equal(defaultResult[2]?.id, "fallback-fresh-a2");
  assert.deepEqual(getFallbackOpenRoles([], { now }), []);
  assert.deepEqual(getFallbackOpenRoles([freshHighSignalA], { limit: 0, now }), []);
});

test("ranked roles drop non-canonical copies and twins of the target job", () => {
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

  const input = [direct, aggregatedTwin, otherOpenRole];
  const allCanonical = getFallbackOpenRoles(input, { now });
  assert.deepEqual(
    allCanonical.map((job) => job.id),
    ["direct-jamf", "other-open"]
  );

  const excludingDirect = getSimilarJobs(direct, input, { now });
  assert.deepEqual(
    excludingDirect.map((job) => job.id),
    ["other-open"]
  );

  const excludingTwin = getSimilarJobs(aggregatedTwin, input, { now });
  assert.deepEqual(
    excludingTwin.map((job) => job.id),
    ["other-open"]
  );
});

test("SimilarJobs component renders accessible cards, source attribution, dedicated roleFamily class, shown salary, chips, and returns empty for no jobs", () => {
  const emptyMarkup = renderToStaticMarkup(
    SimilarJobs({
      heading: "Similar open roles",
      kicker: "Related roles",
      jobs: [],
      now
    })
  );
  assert.equal(emptyMarkup, "");

  const himalayasJob = makeJob({
    id: "card-1",
    title: "Senior macOS Endpoint Engineer",
    company: "Fleet Systems",
    location: "Austin, TX",
    workplace: "Hybrid",
    source: "Himalayas",
    attributionLabel: "Himalayas",
    termsProfile: "attribution-required",
    postedAt: daysAgo(2),
    salary: { min: 155000, max: 185000, currency: "USD", label: "$155k-$185k" },
    tools: ["Kandji", "Jamf", "Okta"],
    platforms: ["macOS", "iOS"]
  });

  const fourDayWeekJob = makeJob({
    id: "card-2",
    title: "Windows Systems Engineer",
    company: "Euro Corp",
    location: "Berlin, Germany",
    workplace: "Unknown",
    roleFamily: "Windows Platform",
    source: "4 Day Week",
    attributionLabel: "4dayweek.io",
    termsProfile: "attribution-required",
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
      jobs: [himalayasJob, fourDayWeekJob],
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
  assert.match(markup, /<span class="source-pill">Himalayas<\/span>/);
  assert.match(markup, /href="\/jobs\/card-2"/);
  assert.match(markup, /Date unknown/);
  assert.match(markup, /<span class="similar-job-role-family">Windows Platform<\/span>/);
  assert.match(markup, /<span class="attribution-label" title="4dayweek\.io">4dayweek\.io<\/span>/);
  assert.equal(
    markup.includes('<span class="source-pill">Windows Platform</span>'),
    false,
    "does not reuse .source-pill for roleFamily"
  );
  assert.equal(markup.includes("€90k"), false, "omits unverified default-currency salary");
});

test("JobPage, generateMetadata, and JobNotFound render SimilarJobs with active canonical roles without mutating jobs.json", async (context) => {
  const { default: JobPage, generateMetadata } = await import("../../src/app/jobs/[id]/page");
  const { default: JobNotFound } = await import("../../src/app/jobs/[id]/not-found");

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
    source: "Himalayas",
    attributionLabel: "Himalayas",
    termsProfile: "attribution-required",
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

  const syntheticFeed: JobsFeed = {
    updatedAt: "2099-01-01T00:00:00.000Z",
    source: { name: "Synthetic Test Feed", url: "https://example.com/feed.json" },
    jobs: [target, similarActive, expiredPeer]
  };
  const syntheticFeedBody = JSON.stringify(syntheticFeed);

  const savedFeedUrl = process.env.JOBS_FEED_URL;
  const savedBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  const originalBundledLength = bundledFeed.jobs.length;

  process.env.JOBS_FEED_URL = "https://feed.example.test/jobs.json";
  delete process.env.BLOB_READ_WRITE_TOKEN;
  resetPublishedJobsFeedForTests(
    async () => ({ status: 200, etag: '"synthetic-test-feed"', body: syntheticFeedBody }),
    { now: () => now.getTime() }
  );
  context.mock.timers.enable({ apis: ["Date"], now });

  try {
    const metadata = await generateMetadata({
      params: Promise.resolve({ id: target.id })
    });
    const rssLinks = metadata.alternates?.types?.["application/rss+xml"];
    assert.ok(rssLinks, "job detail page metadata preserves RSS autodiscovery alternates");

    const detailElement = await JobPage({
      params: Promise.resolve({ id: target.id })
    });
    const detailMarkup = renderToStaticMarkup(detailElement);
    assert.match(detailMarkup, /Similar open roles/);
    assert.match(detailMarkup, /macOS Platform signals\./);
    assert.equal(detailMarkup.includes("macos platform"), false);
    assert.match(detailMarkup, /href="\/jobs\/detail-similar-jamf"/);
    assert.match(detailMarkup, /<span class="source-pill">Himalayas<\/span>/);
    assert.match(detailMarkup, /\$165k–\$195k/);
    assert.equal(detailMarkup.includes("detail-expired-jamf"), false);
    assert.equal(detailMarkup.includes('href="/jobs/detail-target-jamf"'), false);

    const notFoundElement = await JobNotFound();
    const notFoundMarkup = renderToStaticMarkup(notFoundElement);
    assert.match(notFoundMarkup, /<h1>Job not found<\/h1>/);
    assert.match(notFoundMarkup, /Current open roles/);
    assert.match(notFoundMarkup, /href="\/jobs\/detail-similar-jamf"/);
    assert.equal(notFoundMarkup.includes("detail-expired-jamf"), false);
    assert.equal(bundledFeed.jobs.length, originalBundledLength, "never mutates bundled jobs.json");
  } finally {
    resetPublishedJobsFeedForTests();
    if (savedFeedUrl === undefined) {
      delete process.env.JOBS_FEED_URL;
    } else {
      process.env.JOBS_FEED_URL = savedFeedUrl;
    }
    if (savedBlobToken === undefined) {
      delete process.env.BLOB_READ_WRITE_TOKEN;
    } else {
      process.env.BLOB_READ_WRITE_TOKEN = savedBlobToken;
    }
    context.mock.timers.reset();
  }
});

test("H2/L9 memoized similar jobs and fallback open roles scale across the full bundled feed in well under 2 seconds", () => {
  const feedSnapshot: JobsFeed = {
    ...bundledFeed,
    jobs: [...bundledFeed.jobs]
  };
  const evalNow = new Date(feedSnapshot.updatedAt);
  const canonicalPool = getCanonicalSeoJobs(feedSnapshot.jobs.filter((job) => isActiveJob(job, evalNow)));
  assert.ok(canonicalPool.length > 500, "bundled feed contains hundreds of active canonical roles");

  const startMemoized = performance.now();
  let totalSlots = 0;
  for (const job of canonicalPool) {
    const related = getMemoizedSimilarJobs(feedSnapshot, job, { limit: 4, now: evalNow });
    assert.equal(
      related.some((item) => item.id === job.id),
      false,
      "never recommends the target job itself"
    );
    totalSlots += related.length;
  }
  const memoizedElapsedMs = performance.now() - startMemoized;

  const fallbackFirst = getMemoizedFallbackOpenRoles(feedSnapshot, { limit: 4, now: evalNow });
  const fallbackSecond = getMemoizedFallbackOpenRoles(feedSnapshot, { limit: 4, now: evalNow });
  assert.deepEqual(
    fallbackSecond.map((job: Job) => job.id),
    fallbackFirst.map((job: Job) => job.id)
  );
  assert.ok(totalSlots > 0);
  assert.ok(
    memoizedElapsedMs < 2000,
    `expected getMemoizedSimilarJobs across ${canonicalPool.length} jobs < 2000ms, got ${memoizedElapsedMs.toFixed(1)}ms`
  );
});
