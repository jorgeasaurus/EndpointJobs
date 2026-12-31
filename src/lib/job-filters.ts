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
  const finalToken = location.slice(location.lastIndexOf(" ") + 1);
  const boundary = exactBoundaryFinalLocationTokens.has(finalToken) ? " " : "";
  return ` ${haystack} `.includes(` ${location}${boundary}`);
}

function overlaps<T>(selected: readonly T[], values: readonly T[]) {
  return selected.length === 0 || values.some((value) => selected.includes(value));
}

function accepts(filter: string, value: string) {
  return filter === "Any" || filter === "All" || filter === value;
}

export function filterJobs(jobs: Job[], filters: JobFilters, now = new Date()) {
  const query = filters.query.trim().toLowerCase();
  const location = foldTokens(filters.locationQuery);
  const { minimumSalary, freshness, selectedMetroAreas } = filters;
  return jobs.filter((job) => {
    if (query && !getSearchText(job).includes(query)) return false;
    if (location) {
      const locationHaystack = foldTokens(`${job.location} ${job.mapLocation?.label ?? ""} ${getJobWorkplace(job)}`);
      if (!matchesLocationQuery(locationHaystack, location)) return false;
    }
    return accepts(filters.workplace, getJobWorkplace(job))
      && accepts(filters.sponsorship, job.visaSponsorship?.status ?? "not-stated")
      && accepts(filters.seniority, job.seniority)
      && accepts(filters.roleFamily, job.roleFamily)
      && overlaps(filters.selectedPlatforms, job.platforms)
      && overlaps(filters.selectedTools, job.tools)
      && (selectedMetroAreas.length === 0 || selectedMetroAreas.some((metro) => metroAreaMatcher.matches(job, metro)))
      && (!filters.salaryOnly || typeof (job.salary?.min ?? job.salary?.max) === "number")
      && (!filters.leadershipOnly || isLeadershipJob(job))
      && (minimumSalary === "Any" || paysAtLeast(job, Number(minimumSalary)))
      && (freshness === "Any" || (isPostedDateKnown(job) && isPostedWithinDays(job.postedAt, Number(freshness), now)));
  }).sort(jobOrders[filters.sort]);
}

function paysAtLeast({ salary }: Job, minimum: number) {
  return salary?.currency === "USD" && (salary.max ?? salary.min ?? 0) >= minimum;
}

const jobOrders: Record<SortKey, (a: Job, b: Job) => number> = {
  newest: (a, b) => (
    Number(isPostedDateKnown(b)) - Number(isPostedDateKnown(a)) || Date.parse(b.postedAt) - Date.parse(a.postedAt)
  ),
  salary: (a, b) => getSalarySortValue(b) - getSalarySortValue(a),
  company: (a, b) => a.company.localeCompare(b.company)
};
