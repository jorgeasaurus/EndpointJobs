import type { SponsorshipStatus } from "./visa-sponsorship";
import { getSalarySortValue, getSearchText, isPostedDateKnown, isPostedWithinDays } from "@/lib/jobs";
import { isLeadershipTitle } from "@/lib/job-taxonomy";
import { metroAreaMatcher, type MetroAreaFilter } from "@/lib/metro-areas";
import { foldTokens } from "@/lib/text";
import { getJobWorkplace } from "@/lib/workplace";
import type { EndpointTool, Job, Platform, RoleFamily, Seniority, Workplace } from "@/types/job";

export type SortKey = "newest" | "salary" | "company";
export const freshnessFilterDayValues = ["1", "7", "14", "30"] as const;
export const freshnessFilterValues = ["Any", ...freshnessFilterDayValues] as const;
export type FreshnessFilter = (typeof freshnessFilterValues)[number];
const freshnessFilterValueSet: ReadonlySet<string> = new Set(freshnessFilterValues);
export const minimumSalaryFilterValues = ["Any", "80000", "100000", "120000", "150000", "180000", "200000"] as const;
export type MinimumSalaryFilter = (typeof minimumSalaryFilterValues)[number];

export { metroAreaOptions } from "@/lib/metro-areas";
export type { MetroAreaFilter } from "@/lib/metro-areas";

export type JobFilters = {
  query: string;
  locationQuery: string;
  selectedPlatforms: Platform[];
  selectedTools: EndpointTool[];
  selectedMetroAreas: MetroAreaFilter[];
  workplace: "Any" | Exclude<Workplace, "Unknown">;
  sponsorship: "Any" | SponsorshipStatus;
  salaryOnly: boolean;
  leadershipOnly: boolean;
  minimumSalary: MinimumSalaryFilter;
  seniority: "All" | Seniority;
  roleFamily: "All" | RoleFamily;
  freshness: FreshnessFilter;
  sort: SortKey;
};

export function isFreshnessFilter(value: string): value is FreshnessFilter {
  return freshnessFilterValueSet.has(value);
}

export function isLeadershipJob(job: Pick<Job, "title">) {
  return isLeadershipTitle(job.title);
}

// Country names that are strict prefixes of unrelated place names (e.g.
// India vs Indiana/Indianapolis/Indian Head, Niger vs Nigeria, Peru vs Perugia).
const exactBoundaryFinalLocationTokens = new Set(["india", "niger", "peru"]);

function matchesLocationQuery(haystack: string, location: string) {
  const paddedHaystack = ` ${haystack} `;
  const lastSpace = location.lastIndexOf(" ");
  const finalToken = lastSpace >= 0 ? location.slice(lastSpace + 1) : location;

  if (exactBoundaryFinalLocationTokens.has(finalToken)) {
    return paddedHaystack.includes(` ${location} `);
  }

  return paddedHaystack.includes(` ${location}`);
}

export function filterJobs(jobs: Job[], filters: JobFilters, now = new Date()) {
  const query = filters.query.trim().toLowerCase();
  const location = foldTokens(filters.locationQuery);
  const selectedPlatforms = new Set(filters.selectedPlatforms);
  const selectedTools = new Set(filters.selectedTools);
  const minimumSalary = filters.minimumSalary === "Any" ? null : Number(filters.minimumSalary);
  const maximumAgeDays = filters.freshness === "Any" ? null : Number(filters.freshness);
  return jobs.filter((job) => {
    const workplace = getJobWorkplace(job);
    if (query) {
      const searchText: string = getSearchText(job);
      if (!searchText.includes(query)) return false;
    }
    if (location) {
      const locationHaystack = foldTokens(`${job.location} ${job.mapLocation?.label ?? ""} ${workplace}`);
      if (!matchesLocationQuery(locationHaystack, location)) return false;
    }
    if (selectedPlatforms.size && !job.platforms.some((value) => selectedPlatforms.has(value))) return false;
    if (selectedTools.size && !job.tools.some((value) => selectedTools.has(value))) return false;
    if (filters.selectedMetroAreas.length && !filters.selectedMetroAreas.some((metro) => metroAreaMatcher.matches(job, metro))) return false;
    if (filters.workplace !== "Any" && workplace !== filters.workplace) return false;
    if (filters.sponsorship !== "Any" && (job.visaSponsorship?.status ?? "not-stated") !== filters.sponsorship) return false;
    if (filters.salaryOnly && typeof job.salary?.min !== "number" && typeof job.salary?.max !== "number") return false;
    if (filters.leadershipOnly && !isLeadershipJob(job)) return false;
    if (minimumSalary !== null && (job.salary?.currency !== "USD" || (job.salary.max ?? job.salary.min ?? 0) < minimumSalary)) return false;
    if (filters.seniority !== "All" && job.seniority !== filters.seniority) return false;
    if (filters.roleFamily !== "All" && job.roleFamily !== filters.roleFamily) return false;
    return maximumAgeDays === null || (isPostedDateKnown(job) && isPostedWithinDays(job.postedAt, maximumAgeDays, now));
  }).sort((a, b) => {
    if (filters.sort === "salary") return getSalarySortValue(b) - getSalarySortValue(a);
    if (filters.sort === "company") return a.company.localeCompare(b.company);
    const knownDelta = Number(isPostedDateKnown(b)) - Number(isPostedDateKnown(a));
    if (knownDelta !== 0) return knownDelta;
    return new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime();
  });
}
