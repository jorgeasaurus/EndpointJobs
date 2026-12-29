import { getCanonicalSeoJobs } from "@/lib/canonical-jobs";
import { dedupeJobs } from "@/lib/job-trust";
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
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, Workplace } from "@/types/job";

export const defaultSimilarJobsLimit = 4;

export type SimilarJobsOptions = {
  limit?: number;
  now?: Date;
};

export type FallbackOpenRolesOptions = {
  limit?: number;
  now?: Date;
  slugHint?: string;
};

const millisecondsPerDay = 1000 * 60 * 60 * 24;

const coreEndpointTools: ReadonlySet<EndpointTool> = new Set(
  endpointToolDefinitions
    .filter(identifiesEndpointRole)
    .map(({ tool }) => tool)
);

const seniorityRankByValue: ReadonlyMap<Seniority, number> = new Map(
  seniorityOptions.map((level, index) => [level, index])
);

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
  sameRoleFamilyRepeatPenalty: 4,
  slugCoreToolBonus: 24,
  slugSupportingToolBonus: 10,
  slugPlatformBonus: 12,
  slugRoleFamilyBonus: 8,
  slugTextTokenBonus: 6
} as const;

type LocationProfile = {
  country: string | undefined;
  exactKey: string | undefined;
  usState: string | undefined;
};

type JobSimilarityProfile = {
  companyKey: string;
  location: LocationProfile;
  platforms: ReadonlySet<Platform>;
  roleFamily: Job["roleFamily"];
  seniorityRank: number | undefined;
  tools: ReadonlySet<EndpointTool>;
  workplace: Workplace;
};

type ScoredCandidate = {
  baseScore: number;
  companyKey: string;
  job: Job;
  postedKnown: boolean;
  postedTime: number;
};

/**
 * Checks whether a listing is currently open and eligible to be recommended.
 * Enforces both `isActiveJob` (staleAfter, source freshness, excluded URLs)
 * and any explicit `expiresAt` cutoff.
 */
export function isEligibleOpenRole(job: Job, now = new Date()): boolean {
  if (!isActiveJob(job, now)) {
    return false;
  }

  if (job.expiresAt) {
    const expiresAt = Date.parse(job.expiresAt);
    if (Number.isFinite(expiresAt) && expiresAt <= now.getTime()) {
      return false;
    }
  }

  return true;
}

/**
 * Prepares a canonical, deduplicated list of open roles suitable for linking
 * from job detail and not-found pages without pointing to redirecting or
 * duplicate cross-source listings.
 */
export function getCanonicalOpenRoles(
  jobs: readonly Job[],
  now = new Date(),
  excludeTarget?: Job
): Job[] {
  const active = jobs.filter((job) => isEligibleOpenRole(job, now));
  const canonical = dedupeJobs(getCanonicalSeoJobs(active));

  if (!excludeTarget) {
    return canonical;
  }

  return canonical.filter(
    (candidate) =>
      candidate.id !== excludeTarget.id &&
      !isDuplicateOfTarget(excludeTarget, candidate)
  );
}

/**
 * Returns up to `limit` active roles most similar to `targetJob`.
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
  const targetProfile = buildSimilarityProfile(targetJob);
  const candidates = dedupeById(activeJobs).filter(
    (candidate) =>
      candidate.id !== targetJob.id && isEligibleOpenRole(candidate, now)
  );

  if (candidates.length === 0) {
    return [];
  }

  const scored: ScoredCandidate[] = candidates.map((candidate) => {
    const candidateProfile = buildSimilarityProfile(candidate);
    return {
      job: candidate,
      baseScore: scoreSimilarity(targetProfile, candidateProfile),
      companyKey: candidateProfile.companyKey,
      postedKnown: isPostedDateKnown(candidate),
      postedTime: parseTimestamp(candidate.postedAt)
    };
  });

  return selectWithDiversity(scored, limit, (candidate, companyCounts) => {
    const companyRepeats = candidate.companyKey
      ? (companyCounts.get(candidate.companyKey) ?? 0)
      : 0;
    const targetCompanyPenalty =
      candidate.companyKey && candidate.companyKey === targetProfile.companyKey
        ? scoreWeights.sameAsTargetCompanyPenalty
        : 0;

    return (
      candidate.baseScore -
      companyRepeats * scoreWeights.sameCompanyRepeatPenalty -
      targetCompanyPenalty
    );
  });
}

/**
 * Returns fresh, high-signal open roles for expired or missing job URLs.
 * Supports an optional `slugHint` to boost roles matching tokens in a URL slug.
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
  const candidates = dedupeById(activeJobs).filter((job) =>
    isEligibleOpenRole(job, now)
  );

  if (candidates.length === 0) {
    return [];
  }

  const slugHintProfile = options.slugHint
    ? buildSlugHintProfile(options.slugHint)
    : undefined;

  const scored: ScoredCandidate[] = candidates.map((job) => ({
    job,
    baseScore: scoreFallbackRole(job, now, slugHintProfile),
    companyKey: foldTokens(job.company),
    postedKnown: isPostedDateKnown(job),
    postedTime: parseTimestamp(job.postedAt)
  }));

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

function isDuplicateOfTarget(targetJob: Job, candidate: Job): boolean {
  return dedupeJobs([targetJob, candidate]).length === 1;
}

function buildSimilarityProfile(job: Job): JobSimilarityProfile {
  return {
    companyKey: foldTokens(job.company),
    location: buildLocationProfile(job),
    platforms: new Set(job.platforms),
    roleFamily: job.roleFamily,
    seniorityRank: seniorityRankByValue.get(job.seniority),
    tools: new Set(job.tools),
    workplace: getJobWorkplace(job)
  };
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
  target: JobSimilarityProfile,
  candidate: JobSimilarityProfile
): number {
  let score = 0;

  // Tools overlap: strongly weight endpoint management & scripting tools.
  let sharedTools = 0;
  for (const tool of target.tools) {
    if (!candidate.tools.has(tool)) continue;
    sharedTools += 1;
    score += coreEndpointTools.has(tool)
      ? scoreWeights.coreToolOverlap
      : scoreWeights.supportingToolOverlap;
  }
  if (sharedTools > 0) {
    const unionTools = target.tools.size + candidate.tools.size - sharedTools;
    score += Math.round((sharedTools / unionTools) * scoreWeights.toolJaccardBonus);
  }

  // Platforms overlap.
  let sharedPlatforms = 0;
  for (const platform of target.platforms) {
    if (candidate.platforms.has(platform)) {
      sharedPlatforms += 1;
      score += scoreWeights.platformOverlap;
    }
  }
  if (sharedPlatforms > 0) {
    const unionPlatforms =
      target.platforms.size + candidate.platforms.size - sharedPlatforms;
    score += Math.round(
      (sharedPlatforms / unionPlatforms) * scoreWeights.platformJaccardBonus
    );
  }

  // Role family match.
  if (candidate.roleFamily === target.roleFamily) {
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

type SlugHintProfile = {
  platforms: ReadonlySet<Platform>;
  tokens: ReadonlySet<string>;
  tools: ReadonlySet<EndpointTool>;
};

const slugStopwords = new Set([
  "job",
  "jobs",
  "role",
  "roles",
  "id",
  "the",
  "and",
  "for",
  "with",
  "engineer",
  "senior",
  "lead",
  "staff",
  "manager",
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "adzuna",
  "serpapi",
  "remotive",
  "smartrecruiters"
]);

function buildSlugHintProfile(slugHint: string): SlugHintProfile | undefined {
  const folded = foldTokens(slugHint);
  if (!folded) return undefined;

  const padded = ` ${folded} `;
  const tools = new Set<EndpointTool>();
  for (const definition of endpointToolDefinitions) {
    const names = [definition.tool, ...definition.aliases];
    if (names.some((name) => padded.includes(` ${foldTokens(name)} `))) {
      tools.add(definition.tool);
    }
  }

  const platforms = new Set<Platform>();
  for (const definition of platformDefinitions) {
    const names = [definition.platform, ...definition.aliases];
    if (names.some((name) => padded.includes(` ${foldTokens(name)} `))) {
      platforms.add(definition.platform);
    }
  }

  const tokens = new Set(
    folded
      .split(" ")
      .filter((token) => token.length >= 3 && !slugStopwords.has(token) && !/^\d+$/.test(token))
  );

  if (tools.size === 0 && platforms.size === 0 && tokens.size === 0) {
    return undefined;
  }

  return { platforms, tokens, tools };
}

function scoreFallbackRole(
  job: Job,
  now: Date,
  slugHint?: SlugHintProfile
): number {
  let score = 0;

  if (isPostedDateKnown(job)) {
    score += fallbackWeights.postedDateKnown;
    const postedTime = parseTimestamp(job.postedAt);
    if (Number.isFinite(postedTime)) {
      const ageDays = Math.max(0, (now.getTime() - postedTime) / millisecondsPerDay);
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

  const coreToolCount = job.tools.filter((tool) => coreEndpointTools.has(tool)).length;
  score +=
    Math.min(coreToolCount, fallbackWeights.maxCoreToolBonuses) *
    fallbackWeights.coreToolBonus;

  if (job.platforms.length > 0) {
    score += fallbackWeights.hasPlatformsBonus;
  }

  if (hasShownSalary(job)) {
    score += fallbackWeights.shownSalaryBonus;
  }

  if ((job.description?.trim().length ?? 0) >= 300) {
    score += fallbackWeights.fullDescriptionBonus;
  }

  if (job.termsProfile === "public-api") {
    score += fallbackWeights.publicApiBonus;
  }

  if (slugHint) {
    for (const tool of job.tools) {
      if (!slugHint.tools.has(tool)) continue;
      score += coreEndpointTools.has(tool)
        ? fallbackWeights.slugCoreToolBonus
        : fallbackWeights.slugSupportingToolBonus;
    }

    for (const platform of job.platforms) {
      if (slugHint.platforms.has(platform)) {
        score += fallbackWeights.slugPlatformBonus;
      }
    }

    const roleFamilyTokens = new Set(foldTokens(job.roleFamily).split(" ").filter(Boolean));
    for (const token of slugHint.tokens) {
      if (roleFamilyTokens.has(token)) {
        score += fallbackWeights.slugRoleFamilyBonus;
      }
    }

    const titleCompanyTokens = new Set(
      foldTokens(`${job.title} ${job.company}`).split(" ").filter(Boolean)
    );
    let textHits = 0;
    for (const token of slugHint.tokens) {
      if (titleCompanyTokens.has(token)) {
        textHits += 1;
        if (textHits <= 3) {
          score += fallbackWeights.slugTextTokenBonus;
        }
      }
    }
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

    const [winner] = remaining.splice(bestIndex, 1);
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

function parseTimestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}
