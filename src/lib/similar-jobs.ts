import { getCanonicalSeoIndex } from "@/lib/canonical-jobs";
import { canonicalPostingUrl, dedupeJobs } from "@/lib/job-trust";
import {
  endpointToolDefinitions,
  identifiesEndpointRole,
  seniorityOptions,
  type EndpointTool
} from "@/lib/job-taxonomy";
import { isActiveJob, isPostedDateKnown } from "@/lib/jobs";
import { getUsStateSuffix } from "@/lib/location-context";
import { inferAddressCountry } from "@/lib/rich-result-schema";
import { hasShownSalary } from "@/lib/shown-salary";
import { foldTokens } from "@/lib/text";
import { workdayRequisitionKey } from "@/lib/workday-requisition";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job, JobsFeed, Workplace } from "@/types/job";

const defaultLimit = 4;
/** A weaker match is left out, even when that leaves fewer roles than the limit. */
const minimumSimilarity = 10;
const millisecondsPerHour = 3_600_000;
const millisecondsPerDay = 24 * millisecondsPerHour;

export const coreEndpointTools: ReadonlySet<EndpointTool> = new Set(
  endpointToolDefinitions.filter(identifiesEndpointRole).map(({ tool }) => tool)
);

const corporateSuffix = new RegExp(`(?: (?:${[
  "inc", "incorporated", "llc", "llp", "lp", "ltd", "limited", "corp", "corporation", "co", "company", "gmbh", "ag",
  "sa", "sarl", "sas", "bv", "nv", "plc", "pty", "pte", "holdings", "holding", "group"
].join("|")}))+$`);
const genericLocations = new Set([
  "", "remote", "worldwide", "global", "anywhere", "unspecified", "unknown", "multiple locations"
]);

/** A job with the values that ranking compares. */
type Role = {
  job: Job;
  companyKey: string | undefined;
  country: string | undefined;
  /** The folded location, unless it names no place. */
  place: string | undefined;
  postedKnown: boolean;
  postedTime: number;
  postingUrl: string | undefined;
  requisition: string | undefined;
  roleKey: string;
  usState: string | undefined;
  workplace: Workplace;
};

type RankedRole = {
  role: Role;
  /** The score before any penalty. It breaks ties. */
  baseScore: number;
  score: number;
};

type RolePool = {
  hour: number;
  canonicalIds: ReadonlyMap<string, string>;
  roles: readonly Role[];
};

type RankingOptions = { limit?: number; now?: Date };

/** The open roles most like `targetJob`, without other copies of the same opening. */
export function getMemoizedSimilarJobs(
  feed: JobsFeed,
  targetJob: Job,
  { limit = defaultLimit, now = new Date(), excludeIds }: RankingOptions & { excludeIds?: ReadonlySet<string> } = {}
): Job[] {
  const { canonicalIds, roles } = getRolePool(feed, now);
  const target = describeRole(targetJob);
  const canonicalId = canonicalIds.get(targetJob.id);

  const ranked = roles.flatMap((role) => {
    const { id } = role.job;
    if (id === canonicalId || excludeIds?.has(id) || isSameOpening(role, target)) return [];
    const baseScore = scoreSimilarity(target, role);
    if (baseScore < minimumSimilarity) return [];
    const isSameCompany = isSameValue(role.companyKey, target.companyKey);
    return [{ role, baseScore, score: baseScore - (isSameCompany ? 6 : 0) }];
  });
  return pickDiverse(ranked, limit, { company: 16, roleFamily: 0 });
}

/** Fresh, well-described open roles for expired or missing job URLs. */
export function getMemoizedFallbackOpenRoles(
  feed: JobsFeed,
  { limit = defaultLimit, now = new Date() }: RankingOptions = {}
): Job[] {
  const ranked = getRolePool(feed, now).roles.map((role) => {
    const score = scoreFallbackRole(role, now);
    return { role, baseScore: score, score };
  });
  return pickDiverse(ranked, limit, { company: 18, roleFamily: 4 });
}

// Reading every description takes about 100 ms, and a build renders about 1,000 job
// pages from one feed. Openings expire during the day, so a pool lasts for one hour.
const rolePools = new WeakMap<JobsFeed, RolePool>();

function getRolePool(feed: JobsFeed, now: Date): RolePool {
  const hour = Math.floor(now.getTime() / millisecondsPerHour);
  const cached = rolePools.get(feed);
  if (cached?.hour === hour) return cached;

  const active = feed.jobs.filter((job) => isActiveJob(job, now));
  const canonicalIds = getCanonicalSeoIndex(active);
  const canonicalJobs = active.filter((job) => canonicalIds.get(job.id) === job.id);
  const pool = { hour, canonicalIds, roles: dedupeJobs(canonicalJobs).map(describeRole) };
  rolePools.set(feed, pool);
  return pool;
}

function describeRole(job: Job): Role {
  const company = foldTokens(job.company);
  const location = foldTokens(job.location);
  const workplace = getJobWorkplace(job);
  const country = inferAddressCountry(job);
  const postedTime = Date.parse(job.postedAt);

  return {
    job,
    companyKey: company.replace(corporateSuffix, "") || undefined,
    country,
    place: genericLocations.has(location) ? undefined : location,
    postedKnown: isPostedDateKnown(job),
    postedTime: Number.isNaN(postedTime) ? Number.NEGATIVE_INFINITY : postedTime,
    postingUrl: (job.applyUrl && canonicalPostingUrl(job.applyUrl)) || canonicalPostingUrl(job.sourceUrl),
    requisition: workdayRequisitionKey(job),
    roleKey: [company, foldTokens(job.title), location, workplace].join("|"),
    usState: country === "US" ? getUsStateSuffix(location) : undefined,
    workplace
  };
}

function isSameOpening(role: Role, target: Role) {
  if (role.job.id === target.job.id) return true;
  if (role.requisition && target.requisition && role.requisition !== target.requisition) return false;
  return role.roleKey === target.roleKey || isSameValue(role.postingUrl, target.postingUrl);
}

/** Two unknown values are not the same. */
function isSameValue(left: string | undefined, right: string | undefined) {
  return left !== undefined && left === right;
}

function scoreSimilarity(target: Role, role: Role) {
  const tools = compareLists(target.job.tools, role.job.tools);
  const platforms = compareLists(target.job.platforms, role.job.platforms);
  const isSameFamily = target.job.roleFamily === role.job.roleFamily;
  // Place, workplace and seniority alone do not make two roles similar.
  if (tools.shared.length === 0 && platforms.shared.length === 0 && !isSameFamily) return 0;

  const coreTools = tools.shared.filter((tool) => coreEndpointTools.has(tool)).length;
  return coreTools * 22
    + (tools.shared.length - coreTools) * 9
    + Math.round(tools.shareOfAll * 6)
    + platforms.shared.length * 10
    + Math.round(platforms.shareOfAll * 4)
    + (isSameFamily ? 16 : 0)
    + scoreSeniority(target.job, role.job)
    + scoreWorkplace(target.workplace, role.workplace)
    + scoreLocation(target, role);
}

function compareLists<T>(left: readonly T[], right: readonly T[]) {
  const shared = left.filter((item) => right.includes(item));
  const all = left.length + right.length - shared.length;
  return { shared, shareOfAll: all === 0 ? 0 : shared.length / all };
}

function scoreSeniority(target: Job, job: Job) {
  const distance = Math.abs(seniorityOptions.indexOf(target.seniority) - seniorityOptions.indexOf(job.seniority));
  return [10, 4][distance] ?? 0;
}

function scoreWorkplace(target: Workplace, workplace: Workplace) {
  if (target === "Unknown" || workplace === "Unknown") return 0;
  if (target === workplace) return 8;
  return target === "Hybrid" || workplace === "Hybrid" ? 2 : 0;
}

function scoreLocation(target: Role, role: Role) {
  if (isSameValue(target.place, role.place)) return 10;
  if (isSameValue(target.usState, role.usState)) return 7;
  return isSameValue(target.country, role.country) ? 5 : 0;
}

const freshnessPoints = [[3, 18], [7, 14], [14, 9], [30, 4]] as const;

function scoreFallbackRole({ job, postedKnown, postedTime }: Role, now: Date) {
  const ageDays = (now.getTime() - postedTime) / millisecondsPerDay;
  const freshness = freshnessPoints.find(([days]) => ageDays <= days)?.[1] ?? 0;
  const coreTools = job.tools.filter((tool) => coreEndpointTools.has(tool)).length;
  return (postedKnown ? 20 + freshness : 0)
    + Math.min(coreTools, 2) * 8
    + (job.platforms.length > 0 ? 4 : 0)
    + (hasShownSalary(job) ? 10 : 0)
    + ((job.description?.trim().length ?? 0) >= 300 ? 6 : 0)
    + (job.termsProfile === "public-api" ? 4 : 0);
}

/** Picks the best roles one at a time, and marks down each repeat of a picked company or role family. */
function pickDiverse(
  ranked: readonly RankedRole[],
  limit: number,
  penalty: { company: number; roleFamily: number }
): Job[] {
  const picked: Job[] = [];
  let remaining = ranked;

  while (picked.length < Math.floor(limit) && remaining.length > 0) {
    const best = remaining.reduce((left, right) => (compareRanked(left, right) <= 0 ? left : right));
    picked.push(best.role.job);
    remaining = remaining.filter((other) => other !== best).map((other) => {
      const repeatsCompany = isSameValue(other.role.companyKey, best.role.companyKey);
      const repeatsFamily = other.role.job.roleFamily === best.role.job.roleFamily;
      const markdown = (repeatsCompany ? penalty.company : 0) + (repeatsFamily ? penalty.roleFamily : 0);
      return markdown === 0 ? other : { ...other, score: other.score - markdown };
    });
  }

  return picked;
}

/** Negative when `left` ranks first. Ties go to the known, then the newest, posting date. */
function compareRanked(left: RankedRole, right: RankedRole) {
  return right.score - left.score
    || right.baseScore - left.baseScore
    || Number(right.role.postedKnown) - Number(left.role.postedKnown)
    || right.role.postedTime - left.role.postedTime
    || (left.role.job.id < right.role.job.id ? -1 : 1);
}
