import { getCanonicalSeoIndex } from "@/lib/canonical-jobs";
import { canonicalPostingUrl, dedupeJobs } from "@/lib/job-trust";
import {
  endpointToolDefinitions,
  endpointToolOptions,
  identifiesEndpointRole,
  platformOptions,
  seniorityOptions,
  type EndpointTool,
  type Platform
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
const pooledHours = 4;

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
  coreTools: readonly EndpointTool[];
  country: string | undefined;
  /** The folded location, unless it names no place. */
  place: string | undefined;
  platforms: readonly Platform[];
  postedKnown: boolean;
  postedTime: number;
  postingUrl: string | undefined;
  requisition: string | undefined;
  roleFamily: Job["roleFamily"];
  roleKey: string;
  /** The position in `seniorityOptions`, or -1 for a value that is not there. */
  seniority: number;
  tools: readonly EndpointTool[];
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
  jobCount: number;
  canonicalIds: ReadonlyMap<string, string>;
  /** The first fallback list of the hour, by its length, so that a page keeps its links. */
  fallbacks: Map<number, readonly Job[]>;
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
  const target = getRole(targetJob);
  const canonicalId = canonicalIds.get(targetJob.id);

  const ranked = roles.flatMap((role) => {
    const { id } = role.job;
    if (id === canonicalId || excludeIds?.has(id) || isSameOpening(role, target)) return [];
    const baseScore = scoreSimilarity(target, role);
    if (baseScore < minimumSimilarity) return [];
    const isSameCompany = isSameValue(role.companyKey, target.companyKey);
    return [{ role, baseScore, score: baseScore - (isSameCompany ? 6 : 0) }];
  });
  return pickDiverse(ranked, wholeLimit(limit), { company: 16, roleFamily: 0 });
}

/** Fresh, well-described open roles for expired or missing job URLs. */
export function getMemoizedFallbackOpenRoles(
  feed: JobsFeed,
  { limit = defaultLimit, now = new Date() }: RankingOptions = {}
): Job[] {
  const count = wholeLimit(limit);
  const { fallbacks, roles } = getRolePool(feed, now);
  const known = fallbacks.get(count);
  if (known) return [...known];

  const ranked = roles.map((role) => {
    const score = scoreFallbackRole(role, now);
    return { role, baseScore: score, score };
  });
  const picked = pickDiverse(ranked, count, { company: 18, roleFamily: 4 });
  fallbacks.set(count, picked);
  return [...picked];
}

function wholeLimit(limit: number) {
  return Number.isFinite(limit) ? Math.floor(limit) : 0;
}

// Reading every description takes about 100 ms, and a build renders about 1,000 job
// pages from one feed. Openings expire during the day, so a pool lasts for one hour.
const rolePools = new WeakMap<JobsFeed, Map<number, RolePool>>();

function getRolePool(feed: JobsFeed, now: Date): RolePool {
  const hour = Math.floor(now.getTime() / millisecondsPerHour);
  const pools = rolePools.get(feed) ?? new Map<number, RolePool>();
  const cached = pools.get(hour);
  if (cached?.jobCount === feed.jobs.length) return cached;

  const active = feed.jobs.filter((job) => isActiveJob(job, now));
  const canonicalIds = getCanonicalSeoIndex(active);
  const canonicalJobs = active.filter((job) => canonicalIds.get(job.id) === job.id);
  const roles = dedupeJobs(canonicalJobs).map(getRole);
  const pool = { jobCount: feed.jobs.length, canonicalIds, fallbacks: new Map<number, readonly Job[]>(), roles };
  const [oldestHour] = pools.keys();
  if (pools.size >= pooledHours && oldestHour !== undefined) pools.delete(oldestHour);
  rolePools.set(feed, pools.set(hour, pool));
  return pool;
}

/** Kept for as long as the job, because every hour's pool and every page needs the same roles again. */
const describedRoles = new WeakMap<Job, Role>();

function getRole(job: Job) {
  const role = describedRoles.get(job) ?? describeRole(job);
  describedRoles.set(job, role);
  return role;
}

function describeRole(job: Job): Role {
  const company = foldTokens(job.company);
  const location = foldTokens(job.location);
  const workplace = getJobWorkplace(job);
  const country = inferAddressCountry(job);
  const postedTime = Date.parse(job.postedAt);
  // The feed is not validated, so lists can repeat a value or hold an unknown one.
  const listedTools = new Set(job.tools);
  const listedPlatforms = new Set(job.platforms);
  const tools = endpointToolOptions.filter((tool) => listedTools.has(tool));

  return {
    job,
    companyKey: company.replace(corporateSuffix, "") || undefined,
    coreTools: tools.filter((tool) => coreEndpointTools.has(tool)),
    country,
    place: genericLocations.has(location) ? undefined : location,
    platforms: platformOptions.filter((platform) => listedPlatforms.has(platform)),
    postedKnown: isPostedDateKnown(job),
    postedTime: Number.isNaN(postedTime) ? Number.NEGATIVE_INFINITY : postedTime,
    postingUrl: (job.applyUrl && canonicalPostingUrl(job.applyUrl)) || canonicalPostingUrl(job.sourceUrl),
    requisition: workdayRequisitionKey(job),
    roleFamily: job.roleFamily,
    roleKey: [company, foldTokens(job.title), location, workplace].join("|"),
    seniority: seniorityOptions.indexOf(job.seniority),
    tools,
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
  const tools = countShared(target.tools, role.tools);
  const platforms = countShared(target.platforms, role.platforms);
  const isSameFamily = target.roleFamily === role.roleFamily;
  // Place, workplace and seniority alone do not make two roles similar.
  if (tools === 0 && platforms === 0 && !isSameFamily) return 0;

  const coreTools = countShared(target.coreTools, role.coreTools);
  return coreTools * 22
    + (tools - coreTools) * 9
    + Math.round(shareOfAll(tools, target.tools, role.tools) * 6)
    + platforms * 10
    + Math.round(shareOfAll(platforms, target.platforms, role.platforms) * 4)
    + (isSameFamily ? 16 : 0)
    + scoreSeniority(target.seniority, role.seniority)
    + scoreWorkplace(target.workplace, role.workplace)
    + scoreLocation(target, role);
}

/** Counts without a new list, because a build compares about a million pairs. */
function countShared<T>(left: readonly T[], right: readonly T[]) {
  let shared = 0;
  for (const item of left) {
    if (right.includes(item)) shared += 1;
  }
  return shared;
}

function shareOfAll(shared: number, left: readonly unknown[], right: readonly unknown[]) {
  return shared === 0 ? 0 : shared / (left.length + right.length - shared);
}

function scoreSeniority(target: number, seniority: number) {
  if (target < 0 || seniority < 0) return 0;
  return [10, 4][Math.abs(target - seniority)] ?? 0;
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

function scoreFallbackRole({ coreTools, job, platforms, postedKnown, postedTime }: Role, now: Date) {
  const ageDays = (now.getTime() - postedTime) / millisecondsPerDay;
  const freshness = freshnessPoints.find(([days]) => ageDays <= days)?.[1] ?? 0;
  return (postedKnown ? 20 + freshness : 0)
    + Math.min(coreTools.length, 2) * 8
    + (platforms.length > 0 ? 4 : 0)
    + (hasShownSalary(job) ? 10 : 0)
    + ((job.description?.trim().length ?? 0) >= 300 ? 6 : 0)
    + (job.termsProfile === "public-api" ? 4 : 0);
}

/** Picks the best roles one at a time, and marks down each repeat of a picked company or role family. */
function pickDiverse(
  ranked: readonly RankedRole[],
  count: number,
  penalty: { company: number; roleFamily: number }
): Job[] {
  const picked: Job[] = [];
  const remaining = [...ranked];

  while (picked.length < count && remaining.length > 0) {
    const best = remaining.reduce((left, right) => (compareRanked(left, right) <= 0 ? left : right));
    picked.push(best.role.job);
    remaining.splice(remaining.indexOf(best), 1);
    for (const other of remaining) {
      if (isSameValue(other.role.companyKey, best.role.companyKey)) other.score -= penalty.company;
      if (other.role.roleFamily === best.role.roleFamily) other.score -= penalty.roleFamily;
    }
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
