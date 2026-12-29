import { getCanonicalSeoIndex } from "@/lib/canonical-jobs";
import { canonicalPostingUrl, dedupeJobs } from "@/lib/job-trust";
import {
  endpointToolDefinitions,
  identifiesEndpointRole,
  platformDefinitions,
  seniorityOptions,
  type EndpointTool,
  type Platform,
  type Seniority
} from "@/lib/job-taxonomy";
import { isActiveJob, isPostedDateKnown } from "@/lib/jobs";
import { getUsStateSuffix } from "@/lib/location-context";
import { inferAddressCountry } from "@/lib/rich-result-schema";
import { hasShownSalary } from "@/lib/shown-salary";
import { foldTokens } from "@/lib/text";
import { workdayRequisitionKey } from "@/lib/workday-requisition";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed, Workplace } from "@/types/job";

export const defaultSimilarJobsLimit = 4;

/**
 * Minimum base similarity score required for a candidate to appear as a
 * "Similar open role". Combined with a domain-overlap check (shared tool,
 * shared platform, or matching role family) so unrelated listings are never
 * surfaced as related roles.
 */
export const minimumSimilarJobScore = 10;

export type SimilarJobsOptions = {
  excludeIds?: ReadonlySet<string>;
  limit?: number;
  now?: Date;
};

export type FallbackOpenRolesOptions = {
  limit?: number;
  now?: Date;
};

const millisecondsPerHour = 3_600_000;
const millisecondsPerDay = 1000 * 60 * 60 * 24;
const maxCachedBuckets = 4;

export const coreEndpointTools: ReadonlySet<EndpointTool> = new Set(
  endpointToolDefinitions
    .filter(identifiesEndpointRole)
    .map(({ tool }) => tool)
);

const toolBitByValue: ReadonlyMap<EndpointTool, number> = new Map(
  endpointToolDefinitions.map(({ tool }, index) => [tool, 1 << index])
);

const coreToolsBitmask = endpointToolDefinitions.reduce((mask, definition, index) => {
  return identifiesEndpointRole(definition) ? mask | (1 << index) : mask;
}, 0);

const platformBitByValue: ReadonlyMap<Platform, number> = new Map(
  platformDefinitions.map(({ platform }, index) => [platform, 1 << index])
);

const seniorityRankByValue: ReadonlyMap<Seniority, number> = new Map(
  seniorityOptions.map((level, index) => [level, index])
);

const corporateSuffixTokens = new Set([
  "inc",
  "incorporated",
  "llc",
  "llp",
  "lp",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "gmbh",
  "ag",
  "sa",
  "sarl",
  "sas",
  "bv",
  "nv",
  "plc",
  "pty",
  "pte",
  "holdings",
  "holding",
  "group"
]);

const genericLocations = new Set([
  "",
  "remote",
  "worldwide",
  "global",
  "anywhere",
  "unspecified",
  "unknown",
  "multiple locations"
]);

const scoreWeights = {
  coreToolOverlap: 22,
  supportingToolOverlap: 9,
  toolJaccardBonus: 6,
  platformOverlap: 10,
  platformJaccardBonus: 4,
  roleFamilyMatch: 16,
  seniorityExact: 10,
  seniorityAdjacent: 4,
  workplaceExact: 8,
  workplaceAdjacent: 2,
  locationExact: 10,
  locationUsState: 7,
  locationCountry: 5,
  sameCompanyRepeatPenalty: 16,
  sameAsTargetCompanyPenalty: 6
} as const;

const fallbackWeights = {
  postedDateKnown: 20,
  postedWithin3Days: 18,
  postedWithin7Days: 14,
  postedWithin14Days: 9,
  postedWithin30Days: 4,
  coreToolBonus: 8,
  maxCoreToolBonuses: 2,
  hasPlatformsBonus: 4,
  shownSalaryBonus: 10,
  fullDescriptionBonus: 6,
  publicApiBonus: 4,
  sameCompanyRepeatPenalty: 18,
  sameRoleFamilyRepeatPenalty: 4
} as const;

type LocationProfile = {
  country: string | undefined;
  exactKey: string | undefined;
  usState: string | undefined;
};

type PreparedJobMeta = {
  companyKey: string;
  coreToolCount: number;
  duplicateRoleKey: string;
  hasFullDescription: boolean;
  hasPlatforms: boolean;
  hasShownSalary: boolean;
  isPublicApi: boolean;
  location: LocationProfile;
  platformCount: number;
  platformsMask: number;
  postedKnown: boolean;
  postedTime: number;
  postingUrl: string | undefined;
  roleFamily: Job["roleFamily"];
  seniorityRank: number | undefined;
  toolCount: number;
  toolsMask: number;
  workdayRequisition: string | undefined;
  workplace: Workplace;
};

type ScoredCandidate = {
  baseScore: number;
  companyKey: string;
  job: Job;
  postedKnown: boolean;
  postedTime: number;
};

type CachedCanonicalPool = {
  byPostingUrl: ReadonlyMap<string, readonly Job[]>;
  byRoleKey: ReadonlyMap<string, readonly Job[]>;
  canonicalIndex: ReadonlyMap<string, string>;
  canonicalJobs: readonly Job[];
  preparedMetas: readonly PreparedJobMeta[];
  sourceLength: number;
};

type CachedFeedSnapshot = {
  fallbackByLimit: Map<number, readonly Job[]>;
  pool: CachedCanonicalPool;
};

const preparedJobMetaCache = new WeakMap<Job, PreparedJobMeta>();
const arrayPoolCache = new WeakMap<readonly Job[], Map<number, CachedCanonicalPool>>();
const feedSnapshotCache = new WeakMap<JobsFeed, Map<number, CachedFeedSnapshot>>();
const canonicalPoolBucketByArray = new WeakMap<readonly Job[], number>();

/**
 * Normalizes a company name for diversity grouping by folding tokens and
 * stripping trailing corporate entity suffixes (Inc, LLC, Corp, Holdings, etc.).
 */
export function normalizeCompanyKey(company: string): string {
  const folded = foldTokens(company);
  if (!folded) {
    return "";
  }

  const tokens = folded.split(" ").filter(Boolean);
  while (tokens.length > 1 && corporateSuffixTokens.has(tokens[tokens.length - 1])) {
    tokens.pop();
  }

  return tokens.join(" ");
}

/**
 * Checks whether a listing is currently open and eligible to be recommended.
 * Delegates to `isActiveJob` so expiry and exclusion rules stay consistent
 * across the codebase.
 */
export function isEligibleOpenRole(job: Job, now = new Date()): boolean {
  return isActiveJob(job, now);
}

/**
 * Prepares a canonical, deduplicated list of open roles suitable for linking
 * from job detail and not-found pages without pointing to redirecting or
 * duplicate cross-source listings.
 *
 * Results are memoized per input array reference and hour bucket, and target
 * duplicate exclusion runs in O(1) via precomputed role/URL fingerprints.
 */
export function getCanonicalOpenRoles(
  jobs: readonly Job[],
  now = new Date(),
  excludeTarget?: Job
): Job[] {
  const bucket = toHourBucket(now);
  const pool = getCachedCanonicalPool(jobs, now, bucket);

  if (!excludeTarget) {
    const copy = [...pool.canonicalJobs];
    canonicalPoolBucketByArray.set(copy, bucket);
    return copy;
  }

  const excludedIds = getExcludedTargetIds(pool, excludeTarget);
  const filtered = pool.canonicalJobs.filter((candidate) => !excludedIds.has(candidate.id));
  canonicalPoolBucketByArray.set(filtered, bucket);
  return filtered;
}

/**
 * Returns up to `limit` active roles most similar to `targetJob` that meet
 * `minimumSimilarJobScore` with at least one domain overlap signal.
 * Deterministic, pure, and independent of input array ordering.
 */
export function getSimilarJobs(
  targetJob: Job,
  activeJobs: readonly Job[],
  options: SimilarJobsOptions = {}
): Job[] {
  const limit = normalizeLimit(options.limit);
  if (limit === 0 || activeJobs.length === 0) {
    return [];
  }

  const now = options.now ?? new Date();
  const bucket = toHourBucket(now);
  const alreadyCanonical = canonicalPoolBucketByArray.get(activeJobs) === bucket;
  const excludeIds = options.excludeIds;

  const candidates = alreadyCanonical
    ? activeJobs
    : dedupeById(activeJobs).filter(
        (candidate) =>
          candidate.id !== targetJob.id &&
          !excludeIds?.has(candidate.id) &&
          isEligibleOpenRole(candidate, now)
      );

  return rankSimilarCandidates(
    targetJob,
    candidates,
    limit,
    alreadyCanonical ? excludeIds : undefined
  );
}

/**
 * Snapshot-memoized helper for detail pages that computes similar open roles
 * directly against a `JobsFeed` snapshot without allocating intermediate
 * filtered candidate arrays on each page render.
 */
export function getMemoizedSimilarJobs(
  feed: JobsFeed,
  targetJob: Job,
  options: SimilarJobsOptions = {}
): Job[] {
  const limit = normalizeLimit(options.limit);
  if (limit === 0 || feed.jobs.length === 0) {
    return [];
  }

  const now = options.now ?? new Date();
  const snapshot = getCachedFeedSnapshot(feed, now);
  const excludedIds = getExcludedTargetIds(snapshot.pool, targetJob, options.excludeIds);

  return rankSimilarCandidates(
    targetJob,
    snapshot.pool.canonicalJobs,
    limit,
    excludedIds,
    snapshot.pool.preparedMetas
  );
}

/**
 * Returns fresh, high-signal open roles for expired or missing job URLs.
 */
export function getFallbackOpenRoles(
  activeJobs: readonly Job[],
  options: FallbackOpenRolesOptions = {}
): Job[] {
  const limit = normalizeLimit(options.limit);
  if (limit === 0 || activeJobs.length === 0) {
    return [];
  }

  const now = options.now ?? new Date();
  const bucket = toHourBucket(now);
  const alreadyCanonical = canonicalPoolBucketByArray.get(activeJobs) === bucket;
  const candidates = alreadyCanonical
    ? activeJobs
    : dedupeById(activeJobs).filter((job) => isEligibleOpenRole(job, now));

  if (candidates.length === 0) {
    return [];
  }

  return rankFallbackCandidates(candidates, limit, now);
}

/**
 * Snapshot-memoized helper for 404/not-found routes so repeated uncached 404
 * requests reuse the canonical pool and ranked fallback roles per feed snapshot
 * and hour bucket.
 */
export function getMemoizedFallbackOpenRoles(
  feed: JobsFeed,
  options: FallbackOpenRolesOptions = {}
): Job[] {
  const limit = normalizeLimit(options.limit);
  if (limit === 0 || feed.jobs.length === 0) {
    return [];
  }

  const now = options.now ?? new Date();
  const snapshot = getCachedFeedSnapshot(feed, now);
  const cached = snapshot.fallbackByLimit.get(limit);
  if (cached) {
    return [...cached];
  }

  const ranked = rankFallbackCandidates(snapshot.pool.canonicalJobs, limit, now);
  snapshot.fallbackByLimit.set(limit, ranked);
  return [...ranked];
}

function getCachedFeedSnapshot(feed: JobsFeed, now: Date): CachedFeedSnapshot {
  const bucket = toHourBucket(now);
  let byBucket = feedSnapshotCache.get(feed);
  if (!byBucket) {
    byBucket = new Map();
    feedSnapshotCache.set(feed, byBucket);
  }

  const existing = byBucket.get(bucket);
  if (existing && existing.pool.sourceLength === feed.jobs.length) {
    return existing;
  }

  const snapshot: CachedFeedSnapshot = {
    pool: getCachedCanonicalPool(feed.jobs, now, bucket),
    fallbackByLimit: new Map()
  };

  setBoundedBucket(byBucket, bucket, snapshot);
  return snapshot;
}

function getCachedCanonicalPool(
  jobs: readonly Job[],
  now: Date,
  bucket: number
): CachedCanonicalPool {
  let byBucket = arrayPoolCache.get(jobs);
  if (!byBucket) {
    byBucket = new Map();
    arrayPoolCache.set(jobs, byBucket);
  }

  const existing = byBucket.get(bucket);
  if (existing && existing.sourceLength === jobs.length) {
    return existing;
  }

  const pool = buildCanonicalPool(jobs, now);
  setBoundedBucket(byBucket, bucket, pool);
  return pool;
}

function buildCanonicalPool(jobs: readonly Job[], now: Date): CachedCanonicalPool {
  const active = jobs.filter((job) => isEligibleOpenRole(job, now));
  const canonicalIndex = getCanonicalSeoIndex(active);
  const seoCanonical = active.filter((job) => canonicalIndex.get(job.id) === job.id);
  const canonicalJobs = dedupeJobs(seoCanonical);

  const byRoleKey = new Map<string, Job[]>();
  const byPostingUrl = new Map<string, Job[]>();
  const preparedMetas: PreparedJobMeta[] = new Array(canonicalJobs.length);

  for (let index = 0; index < canonicalJobs.length; index += 1) {
    const job = canonicalJobs[index];
    const meta = getPreparedJobMeta(job);
    preparedMetas[index] = meta;

    const roleGroup = byRoleKey.get(meta.duplicateRoleKey);
    if (roleGroup) {
      roleGroup.push(job);
    } else {
      byRoleKey.set(meta.duplicateRoleKey, [job]);
    }

    if (meta.postingUrl) {
      const postingGroup = byPostingUrl.get(meta.postingUrl);
      if (postingGroup) {
        postingGroup.push(job);
      } else {
        byPostingUrl.set(meta.postingUrl, [job]);
      }
    }
  }

  return {
    byPostingUrl,
    byRoleKey,
    canonicalIndex,
    canonicalJobs,
    preparedMetas,
    sourceLength: jobs.length
  };
}

function getExcludedTargetIds(
  pool: CachedCanonicalPool,
  excludeTarget: Job,
  extraExcludeIds?: ReadonlySet<string>
): ReadonlySet<string> {
  const excluded = new Set<string>(extraExcludeIds);
  excluded.add(excludeTarget.id);

  const canonicalId = pool.canonicalIndex.get(excludeTarget.id);
  if (canonicalId) {
    excluded.add(canonicalId);
  }

  const targetMeta = getPreparedJobMeta(excludeTarget);
  const roleMatches = pool.byRoleKey.get(targetMeta.duplicateRoleKey);
  if (roleMatches) {
    for (const candidate of roleMatches) {
      const candidateMeta = getPreparedJobMeta(candidate);
      if (
        !hasConflictingWorkdayRequisition(
          targetMeta.workdayRequisition,
          candidateMeta.workdayRequisition
        )
      ) {
        excluded.add(candidate.id);
      }
    }
  }

  if (targetMeta.postingUrl) {
    const postingMatches = pool.byPostingUrl.get(targetMeta.postingUrl);
    if (postingMatches) {
      for (const candidate of postingMatches) {
        const candidateMeta = getPreparedJobMeta(candidate);
        if (
          !hasConflictingWorkdayRequisition(
            targetMeta.workdayRequisition,
            candidateMeta.workdayRequisition
          )
        ) {
          excluded.add(candidate.id);
        }
      }
    }
  }

  return excluded;
}

function rankSimilarCandidates(
  targetJob: Job,
  candidates: readonly Job[],
  limit: number,
  excludeIds?: ReadonlySet<string>,
  preparedMetas?: readonly PreparedJobMeta[]
): Job[] {
  if (candidates.length === 0) {
    return [];
  }

  const targetMeta = getPreparedJobMeta(targetJob);
  const scored: ScoredCandidate[] = [];

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate.id === targetJob.id || excludeIds?.has(candidate.id)) {
      continue;
    }

    const candidateMeta = preparedMetas
      ? preparedMetas[index]
      : getPreparedJobMeta(candidate);
    const baseScore = scoreSimilarity(targetMeta, candidateMeta);
    if (baseScore < minimumSimilarJobScore) {
      continue;
    }

    scored.push({
      job: candidate,
      baseScore,
      companyKey: candidateMeta.companyKey,
      postedKnown: candidateMeta.postedKnown,
      postedTime: candidateMeta.postedTime
    });
  }

  if (scored.length === 0) {
    return [];
  }

  return selectWithDiversity(scored, limit, (candidate, companyCounts) => {
    const companyRepeats = candidate.companyKey
      ? (companyCounts.get(candidate.companyKey) ?? 0)
      : 0;
    const targetCompanyPenalty =
      candidate.companyKey && candidate.companyKey === targetMeta.companyKey
        ? scoreWeights.sameAsTargetCompanyPenalty
        : 0;

    return (
      candidate.baseScore -
      companyRepeats * scoreWeights.sameCompanyRepeatPenalty -
      targetCompanyPenalty
    );
  });
}

function rankFallbackCandidates(
  candidates: readonly Job[],
  limit: number,
  now: Date
): Job[] {
  if (candidates.length === 0) {
    return [];
  }

  const nowMs = now.getTime();
  const scored: ScoredCandidate[] = candidates.map((job) => {
    const meta = getPreparedJobMeta(job);
    return {
      job,
      baseScore: scoreFallbackRole(meta, nowMs),
      companyKey: meta.companyKey,
      postedKnown: meta.postedKnown,
      postedTime: meta.postedTime
    };
  });

  return selectWithDiversity(
    scored,
    limit,
    (candidate, companyCounts, roleFamilyCounts) => {
      const companyRepeats = candidate.companyKey
        ? (companyCounts.get(candidate.companyKey) ?? 0)
        : 0;
      const familyRepeats = roleFamilyCounts.get(candidate.job.roleFamily) ?? 0;

      return (
        candidate.baseScore -
        companyRepeats * fallbackWeights.sameCompanyRepeatPenalty -
        familyRepeats * fallbackWeights.sameRoleFamilyRepeatPenalty
      );
    }
  );
}

function getPreparedJobMeta(job: Job): PreparedJobMeta {
  const cached = preparedJobMetaCache.get(job);
  if (cached) {
    return cached;
  }

  let toolsMask = 0;
  for (const tool of job.tools) {
    const bit = toolBitByValue.get(tool);
    if (bit !== undefined) {
      toolsMask |= bit;
    }
  }

  let platformsMask = 0;
  for (const platform of job.platforms) {
    const bit = platformBitByValue.get(platform);
    if (bit !== undefined) {
      platformsMask |= bit;
    }
  }

  const workplace = getJobWorkplace(job);
  const meta: PreparedJobMeta = {
    companyKey: normalizeCompanyKey(job.company),
    coreToolCount: popcount(toolsMask & coreToolsBitmask),
    duplicateRoleKey: [
      foldTokens(job.company),
      foldTokens(job.title),
      foldTokens(job.location),
      foldTokens(workplace)
    ].join("|"),
    hasFullDescription: (job.description?.trim().length ?? 0) >= 300,
    hasPlatforms: platformsMask !== 0,
    hasShownSalary: hasShownSalary(job),
    isPublicApi: job.termsProfile === "public-api",
    location: buildLocationProfile(job),
    platformCount: popcount(platformsMask),
    platformsMask,
    postedKnown: isPostedDateKnown(job),
    postedTime: parseTimestamp(job.postedAt),
    postingUrl:
      (job.applyUrl && canonicalPostingUrl(job.applyUrl)) ||
      canonicalPostingUrl(job.sourceUrl),
    roleFamily: job.roleFamily,
    seniorityRank: seniorityRankByValue.get(job.seniority),
    toolCount: popcount(toolsMask),
    toolsMask,
    workdayRequisition: workdayRequisitionKey(job),
    workplace
  };

  preparedJobMetaCache.set(job, meta);
  return meta;
}

function toHourBucket(now: Date): number {
  const ms = now.getTime();
  return Number.isFinite(ms) ? Math.floor(ms / millisecondsPerHour) : 0;
}

function setBoundedBucket<T>(map: Map<number, T>, bucket: number, value: T) {
  if (map.size >= maxCachedBuckets) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(bucket, value);
}

function hasConflictingWorkdayRequisition(
  left: string | undefined,
  right: string | undefined
): boolean {
  return Boolean(left && right && left !== right);
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) {
    return defaultSimilarJobsLimit;
  }
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function dedupeById(jobs: readonly Job[]): Job[] {
  const seen = new Set<string>();
  const unique: Job[] = [];

  for (const job of jobs) {
    if (seen.has(job.id)) continue;
    seen.add(job.id);
    unique.push(job);
  }

  return unique;
}

function buildLocationProfile(
  job: Pick<Job, "location" | "mapLocation">
): LocationProfile {
  const folded = foldTokens(job.location);
  const exactKey = genericLocations.has(folded) ? undefined : folded;
  const country = inferAddressCountry(job);
  const usState = country === "US" ? getUsStateSuffix(folded) : undefined;

  return { country, exactKey, usState };
}

function scoreSimilarity(
  target: PreparedJobMeta,
  candidate: PreparedJobMeta
): number {
  const sharedToolsMask = target.toolsMask & candidate.toolsMask;
  const sharedPlatformsMask = target.platformsMask & candidate.platformsMask;
  const roleFamilyMatch = candidate.roleFamily === target.roleFamily;

  // Require at least one domain signal (tool, platform, or role family) so
  // roles that only match on location, workplace, or seniority are excluded.
  if (sharedToolsMask === 0 && sharedPlatformsMask === 0 && !roleFamilyMatch) {
    return 0;
  }

  let score = 0;

  // Tools overlap: strongly weight endpoint management & scripting tools.
  if (sharedToolsMask !== 0) {
    const sharedTools = popcount(sharedToolsMask);
    const sharedCoreTools = popcount(sharedToolsMask & coreToolsBitmask);
    const sharedSupportingTools = sharedTools - sharedCoreTools;
    score +=
      sharedCoreTools * scoreWeights.coreToolOverlap +
      sharedSupportingTools * scoreWeights.supportingToolOverlap;

    const unionTools = target.toolCount + candidate.toolCount - sharedTools;
    score += Math.round((sharedTools / unionTools) * scoreWeights.toolJaccardBonus);
  }

  // Platforms overlap.
  if (sharedPlatformsMask !== 0) {
    const sharedPlatforms = popcount(sharedPlatformsMask);
    score += sharedPlatforms * scoreWeights.platformOverlap;

    const unionPlatforms =
      target.platformCount + candidate.platformCount - sharedPlatforms;
    score += Math.round(
      (sharedPlatforms / unionPlatforms) * scoreWeights.platformJaccardBonus
    );
  }

  // Role family match.
  if (roleFamilyMatch) {
    score += scoreWeights.roleFamilyMatch;
  }

  // Seniority match or adjacency.
  if (
    target.seniorityRank !== undefined &&
    candidate.seniorityRank !== undefined
  ) {
    const distance = Math.abs(target.seniorityRank - candidate.seniorityRank);
    if (distance === 0) {
      score += scoreWeights.seniorityExact;
    } else if (distance === 1) {
      score += scoreWeights.seniorityAdjacent;
    }
  }

  // Workplace match or compatibility.
  if (target.workplace !== "Unknown" && candidate.workplace !== "Unknown") {
    if (target.workplace === candidate.workplace) {
      score += scoreWeights.workplaceExact;
    } else if (
      target.workplace === "Hybrid" ||
      candidate.workplace === "Hybrid"
    ) {
      score += scoreWeights.workplaceAdjacent;
    }
  }

  // Location / country match.
  score += scoreLocationOverlap(target.location, candidate.location);

  return score;
}

function scoreLocationOverlap(
  target: LocationProfile,
  candidate: LocationProfile
): number {
  if (target.exactKey && candidate.exactKey && target.exactKey === candidate.exactKey) {
    return scoreWeights.locationExact;
  }

  if (target.usState && candidate.usState && target.usState === candidate.usState) {
    return scoreWeights.locationUsState;
  }

  if (target.country && candidate.country && target.country === candidate.country) {
    return scoreWeights.locationCountry;
  }

  return 0;
}

function scoreFallbackRole(meta: PreparedJobMeta, nowMs: number): number {
  let score = 0;

  if (meta.postedKnown) {
    score += fallbackWeights.postedDateKnown;
    if (Number.isFinite(meta.postedTime)) {
      const ageDays = Math.max(0, (nowMs - meta.postedTime) / millisecondsPerDay);
      if (ageDays <= 3) {
        score += fallbackWeights.postedWithin3Days;
      } else if (ageDays <= 7) {
        score += fallbackWeights.postedWithin7Days;
      } else if (ageDays <= 14) {
        score += fallbackWeights.postedWithin14Days;
      } else if (ageDays <= 30) {
        score += fallbackWeights.postedWithin30Days;
      }
    }
  }

  score +=
    Math.min(meta.coreToolCount, fallbackWeights.maxCoreToolBonuses) *
    fallbackWeights.coreToolBonus;

  if (meta.hasPlatforms) {
    score += fallbackWeights.hasPlatformsBonus;
  }

  if (meta.hasShownSalary) {
    score += fallbackWeights.shownSalaryBonus;
  }

  if (meta.hasFullDescription) {
    score += fallbackWeights.fullDescriptionBonus;
  }

  if (meta.isPublicApi) {
    score += fallbackWeights.publicApiBonus;
  }

  return score;
}

function selectWithDiversity(
  candidates: readonly ScoredCandidate[],
  limit: number,
  getEffectiveScore: (
    candidate: ScoredCandidate,
    companyCounts: ReadonlyMap<string, number>,
    roleFamilyCounts: ReadonlyMap<Job["roleFamily"], number>
  ) => number
): Job[] {
  const remaining = [...candidates];
  const selected: Job[] = [];
  const companyCounts = new Map<string, number>();
  const roleFamilyCounts = new Map<Job["roleFamily"], number>();
  const count = Math.min(limit, remaining.length);

  for (let slot = 0; slot < count; slot += 1) {
    let bestIndex = 0;
    let bestScore = getEffectiveScore(remaining[0], companyCounts, roleFamilyCounts);

    for (let index = 1; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      const effectiveScore = getEffectiveScore(
        candidate,
        companyCounts,
        roleFamilyCounts
      );

      if (
        compareCandidates(
          candidate,
          effectiveScore,
          remaining[bestIndex],
          bestScore
        ) < 0
      ) {
        bestIndex = index;
        bestScore = effectiveScore;
      }
    }

    const winner = remaining[bestIndex];
    const lastIndex = remaining.length - 1;
    if (bestIndex !== lastIndex) {
      remaining[bestIndex] = remaining[lastIndex];
    }
    remaining.pop();
    selected.push(winner.job);

    if (winner.companyKey) {
      companyCounts.set(
        winner.companyKey,
        (companyCounts.get(winner.companyKey) ?? 0) + 1
      );
    }
    roleFamilyCounts.set(
      winner.job.roleFamily,
      (roleFamilyCounts.get(winner.job.roleFamily) ?? 0) + 1
    );
  }

  return selected;
}

/** Returns negative when `left` ranks ahead of `right`. */
function compareCandidates(
  left: ScoredCandidate,
  leftEffectiveScore: number,
  right: ScoredCandidate,
  rightEffectiveScore: number
): number {
  if (leftEffectiveScore !== rightEffectiveScore) {
    return rightEffectiveScore - leftEffectiveScore;
  }

  if (left.baseScore !== right.baseScore) {
    return right.baseScore - left.baseScore;
  }

  if (left.postedKnown !== right.postedKnown) {
    return left.postedKnown ? -1 : 1;
  }

  if (left.postedTime !== right.postedTime) {
    return right.postedTime - left.postedTime;
  }

  if (left.job.id === right.job.id) {
    return 0;
  }

  return left.job.id < right.job.id ? -1 : 1;
}

function popcount(value: number): number {
  let remaining = value;
  let count = 0;
  while (remaining !== 0) {
    remaining &= remaining - 1;
    count += 1;
  }
  return count;
}

function parseTimestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}
