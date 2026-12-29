import {
  filterSearchParamKeys,
  filterSearchParams
} from "@/lib/board-search-params";
import { isFreshnessFilter } from "@/lib/job-filters";
import {
  platformOptions,
  roleFamilyOptions,
  seniorityOptions,
  toolOptions
} from "@/lib/jobs";
import { getEndpointToolBySlug, getEndpointToolSlug } from "@/lib/job-taxonomy";
import { sponsorshipStatuses } from "@/lib/visa-sponsorship";

import type {
  FilterState,
  FreshnessFilter,
  MinimumSalaryFilter,
  RoleFamilyFilter,
  SeniorityFilter,
  SortKey,
  WorkplaceFilter
} from "./filter-model";
import { isMinimumSalaryFilter, metroAreaOptions } from "./filter-model";

const filterParams = filterSearchParams satisfies Record<keyof FilterState, string>;

export function getBoardPathnameForFilters(filters: FilterState) {
  if (filters.selectedTools.length === 1) {
    return `/${getEndpointToolSlug(filters.selectedTools[0])}`;
  }

  return "/board";
}

const remotePathname = "/remote";

/**
 * Path and query for the next filters. `/remote` keeps its own URL while its preset
 * holds; turning Remote on from another board page stays there as `workplace=Remote`,
 * so the board does not remount.
 */
export function boardLocationForFilters(
  currentPathname: string,
  currentSearchParams: URLSearchParams,
  filters: FilterState
) {
  const searchParams = mergeFilterStateIntoSearchParams(currentSearchParams, filters);
  const pathname = getBoardPathnameForFilters(filters);

  if (currentPathname === remotePathname && pathname === "/board" && filters.workplace === "Remote") {
    searchParams.delete(filterParams.workplace);
    return { pathname: remotePathname, searchParams };
  }

  return { pathname, searchParams };
}

export function filterStateFromLocation(
  pathname: string,
  searchParams: URLSearchParams
): FilterState {
  const filters = filterStateFromSearchParams(searchParams);
  const segment = pathname.replace(/^\/+|\/+$/g, "");

  if (!segment || segment.includes("/")) {
    return filters;
  }

  if (`/${segment}` === remotePathname) {
    return searchParams.has(filterParams.workplace) ? filters : { ...filters, workplace: "Remote" };
  }

  const pathTool = getEndpointToolBySlug(segment);

  if (!pathTool || filters.selectedTools.includes(pathTool)) {
    return filters;
  }

  return {
    ...filters,
    selectedTools: [pathTool, ...filters.selectedTools]
  };
}

export function filterStateFromSearchParams(
  searchParams: URLSearchParams
): FilterState {
  const workplace = searchParams.get(filterParams.workplace);

  return {
    query: searchParams.get(filterParams.query) ?? "",
    locationQuery: searchParams.get(filterParams.locationQuery) ?? "",
    selectedPlatforms: parseMultiFilter(searchParams.get(filterParams.selectedPlatforms), platformOptions),
    selectedTools: parseMultiFilter(searchParams.get(filterParams.selectedTools), toolOptions),
    selectedMetroAreas: parseMultiFilter(searchParams.get(filterParams.selectedMetroAreas), metroAreaOptions, "|"),
    workplace: toWorkplaceFilter(workplace ?? (searchParams.get("remote") === "1" ? "Remote" : "Any")),
    sponsorship: toSponsorshipFilter(searchParams.get(filterParams.sponsorship) ?? "Any"),
    salaryOnly: searchParams.get(filterParams.salaryOnly) === "1",
    leadershipOnly: searchParams.get(filterParams.leadershipOnly) === "1",
    minimumSalary: toMinimumSalaryFilter(searchParams.get(filterParams.minimumSalary) ?? "Any"),
    seniority: toSeniorityFilter(searchParams.get(filterParams.seniority) ?? "All"),
    roleFamily: toRoleFamilyFilter(searchParams.get(filterParams.roleFamily) ?? "All"),
    freshness: toFreshnessFilter(searchParams.get(filterParams.freshness) ?? "Any"),
    sort: toSortKey(searchParams.get(filterParams.sort) ?? "newest")
  };
}

export function mergeFilterStateIntoSearchParams(
  currentSearchParams: URLSearchParams,
  filters: FilterState
) {
  const nextSearchParams = new URLSearchParams(currentSearchParams);
  const filterSearchParams = filterStateToSearchParams(filters);

  for (const key of filterSearchParamKeys) {
    nextSearchParams.delete(key);
  }

  filterSearchParams.forEach((value, key) => {
    nextSearchParams.append(key, value);
  });

  return nextSearchParams;
}

export function toSeniorityFilter(value: string): SeniorityFilter {
  if (value === "All") {
    return "All";
  }

  return seniorityOptions.find((level) => level === value) ?? "All";
}

export function toRoleFamilyFilter(value: string): RoleFamilyFilter {
  if (value === "All") {
    return "All";
  }

  return roleFamilyOptions.find((family) => family === value) ?? "All";
}

export function toFreshnessFilter(value: string): FreshnessFilter {
  return isFreshnessFilter(value) ? value : "Any";
}

function toWorkplaceFilter(value: string): WorkplaceFilter {
  if (value === "Remote" || value === "Hybrid" || value === "On-site") {
    return value;
  }

  return "Any";
}

export function toMinimumSalaryFilter(value: string): MinimumSalaryFilter {
  return isMinimumSalaryFilter(value) ? value : "Any";
}

export function toSortKey(value: string): SortKey {
  if (value === "salary" || value === "company") {
    return value;
  }

  return "newest";
}

export function filterStateToBoardSearchParams(filters: FilterState, page = 1) {
  const params = filterStateToSearchParams(filters);

  if (filters.selectedTools.length === 1) {
    params.set(filterParams.selectedTools, filters.selectedTools.join(","));
  }

  if (page > 1) params.set("page", String(page));

  return params;
}

export const maxRssTextParamLength = 200;

export function filterStateToRssSearchParams(filters: FilterState) {
  const params = filterStateToBoardSearchParams({
    ...filters,
    query: filters.query.trim().slice(0, maxRssTextParamLength),
    locationQuery: filters.locationQuery.trim().slice(0, maxRssTextParamLength),
    sort: "newest"
  });
  params.sort();
  return params;
}

export function getRssFeedPathForFilters(filters: FilterState) {
  const query = filterStateToRssSearchParams(filters).toString();
  return query ? `/feed.xml?${query}` : "/feed.xml";
}

export type RssFeedLinkOptions = {
  hideViewed?: boolean;
  savedOnly?: boolean;
};

export function getRssFeedLinkMetadata(
  filters: FilterState,
  options: RssFeedLinkOptions = {}
) {
  const rssPath = getRssFeedPathForFilters(filters);
  const hasFilters = rssPath.includes("?");
  const hideViewed = Boolean(options.hideViewed);
  const savedOnly = Boolean(options.savedOnly);
  const hasAccountViewFilters = hideViewed || savedOnly;
  const isTextTruncated =
    filters.query.trim().length > maxRssTextParamLength ||
    filters.locationQuery.trim().length > maxRssTextParamLength;

  const caveats: string[] = [];
  if (savedOnly && hideViewed) {
    caveats.push("excludes saved-only and hide-viewed toggles");
  } else if (savedOnly) {
    caveats.push("excludes saved-only toggle");
  } else if (hideViewed) {
    caveats.push("excludes hide-viewed toggle");
  }
  if (isTextTruncated) {
    caveats.push(`search text truncated to ${maxRssTextParamLength} characters`);
  }

  const suffix = caveats.length > 0 ? ` (${caveats.join("; ")})` : "";
  const openBase = hasFilters
    ? hasAccountViewFilters
      ? "Open RSS feed for public board filters"
      : "Open RSS feed for current filters"
    : hasAccountViewFilters
      ? "Open RSS feed for all public roles"
      : "Open RSS feed for all roles";
  const copyBase = hasFilters
    ? hasAccountViewFilters
      ? "Copy public filtered RSS feed URL"
      : "Copy filtered RSS feed URL"
    : hasAccountViewFilters
      ? "Copy public RSS feed URL"
      : "Copy RSS feed URL";
  const groupLabel = hasFilters
    ? hasAccountViewFilters
      ? "Filtered public RSS feed"
      : "Filtered RSS feed"
    : hasAccountViewFilters
      ? "Public RSS feed"
      : "RSS feed";

  return {
    rssPath,
    hasFilters,
    hasAccountViewFilters,
    isTextTruncated,
    groupLabel,
    openLabel: `${openBase}${suffix}`,
    copyLabel: `${copyBase}${suffix}`
  };
}

function filterStateToSearchParams(filters: FilterState) {
  const values = {
    query: filters.query.trim() ? filters.query : "",
    locationQuery: filters.locationQuery.trim() ? filters.locationQuery : "",
    selectedPlatforms: filters.selectedPlatforms.join(","),
    selectedTools: filters.selectedTools.length === 1 ? "" : filters.selectedTools.join(","),
    selectedMetroAreas: filters.selectedMetroAreas.join("|"),
    workplace: filters.workplace === "Any" ? "" : filters.workplace,
    sponsorship: filters.sponsorship === "Any" ? "" : filters.sponsorship,
    salaryOnly: filters.salaryOnly ? "1" : "",
    leadershipOnly: filters.leadershipOnly ? "1" : "",
    minimumSalary: filters.minimumSalary === "Any" ? "" : filters.minimumSalary,
    seniority: filters.seniority === "All" ? "" : filters.seniority,
    roleFamily: filters.roleFamily === "All" ? "" : filters.roleFamily,
    freshness: filters.freshness === "Any" ? "" : filters.freshness,
    sort: filters.sort === "newest" ? "" : filters.sort
  } satisfies Record<keyof FilterState, string>;
  const searchParams = new URLSearchParams();

  for (const key of Object.keys(filterParams) as (keyof FilterState)[]) {
    if (values[key]) {
      searchParams.set(filterParams[key], values[key]);
    }
  }

  return searchParams;
}

function parseMultiFilter<T extends string>(
  value: string | null,
  options: readonly T[],
  separator = ","
) {
  if (!value) {
    return [];
  }

  const allowedValues = new Set<string>(options);

  return [...new Set(value
    .split(separator)
    .map((item) => item.trim())
    .filter((item): item is T => allowedValues.has(item)))];
}

export function toSponsorshipFilter(value: string): FilterState["sponsorship"] {
  return sponsorshipStatuses.find((status) => status === value) ?? "Any";
}
