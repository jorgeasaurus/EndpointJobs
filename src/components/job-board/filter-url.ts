import type { Route } from "next";

import { filterSearchParamKeys, filterSearchParams } from "@/lib/board-search-params";
import { getEndpointToolBySlug, getEndpointToolSlug } from "@/lib/job-taxonomy";

import { filterTable, formatFilter, initialFilterState, type FilterKey, type FilterState } from "./filter-model";

/** In URL order. */
const filterKeys = [
  "query",
  "locationQuery",
  "selectedPlatforms",
  "selectedTools",
  "selectedMetroAreas",
  "workplace",
  "sponsorship",
  "salaryOnly",
  "leadershipOnly",
  "minimumSalary",
  "seniority",
  "roleFamily",
  "freshness",
  "sort"
] as const satisfies readonly FilterKey[];

export function getBoardPathnameForFilters({ selectedTools: [tool, ...others] }: FilterState) {
  return tool && others.length === 0 ? `/${getEndpointToolSlug(tool)}` : "/board";
}

/** Next's typed routes cannot check a path that is built at run time, and its docs call for this cast. */
export function boardHref(pathname: string, searchParams: URLSearchParams, hash = "") {
  const query = searchParams.toString();
  return `${pathname}${query && `?${query}`}${hash}` as Route;
}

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
  if (currentPathname !== "/remote" || pathname !== "/board" || filters.workplace !== "Remote") {
    return { pathname, searchParams };
  }
  searchParams.delete(filterSearchParams.workplace);
  return { pathname: currentPathname, searchParams };
}

export function filterStateFromLocation(pathname: string, searchParams: URLSearchParams): FilterState {
  const filters = filterStateFromSearchParams(searchParams);
  const segment = pathname.replace(/^\/+|\/+$/g, "");
  if (segment === "remote" && !searchParams.has(filterSearchParams.workplace)) {
    return { ...filters, workplace: "Remote" };
  }
  const tool = getEndpointToolBySlug(segment);
  if (!tool || filters.selectedTools.includes(tool)) return filters;
  return { ...filters, selectedTools: [tool, ...filters.selectedTools] };
}

export function filterStateFromSearchParams(searchParams: URLSearchParams): FilterState {
  const filters = { ...initialFilterState };
  for (const key of filterKeys) parseFilter(filters, key, searchParams.get(filterSearchParams[key]) ?? "");
  // Links from before the workplace filter say `remote=1`.
  if (!searchParams.has(filterSearchParams.workplace) && searchParams.get("remote") === "1") {
    filters.workplace = "Remote";
  }
  return filters;
}

function parseFilter<Key extends FilterKey>(filters: FilterState, key: Key, text: string) {
  filters[key] = filterTable[key].parse(text);
}

export function mergeFilterStateIntoSearchParams(currentSearchParams: URLSearchParams, filters: FilterState) {
  const next = new URLSearchParams(currentSearchParams);
  for (const key of filterSearchParamKeys) next.delete(key);
  for (const [key, value] of filterStateToSearchParams(filters)) next.append(key, value);
  return next;
}

/** A single tool is left out: on the board its page's pathname names it. */
function filterStateToSearchParams(filters: FilterState) {
  const params = new URLSearchParams();
  for (const key of filterKeys) {
    const text = formatFilter(filters, key);
    if (text) params.set(filterSearchParams[key], text);
  }
  if (filters.selectedTools.length === 1) params.delete(filterSearchParams.selectedTools);
  return params;
}

export function filterStateToBoardSearchParams(filters: FilterState, page = 1) {
  const params = filterStateToSearchParams(filters);
  if (filters.selectedTools.length === 1) params.set(filterSearchParams.selectedTools, filters.selectedTools.join());
  if (page > 1) params.set("page", String(page));
  return params;
}

const maxRssTextParamLength = 200;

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

/** The feed cannot follow the account toggles, so its labels say "public" while one is on. */
const rssFeedLabels = {
  filtered: {
    board: {
      group: "Filtered RSS feed",
      open: "Open RSS feed for current filters",
      copy: "Copy filtered RSS feed URL"
    },
    account: {
      group: "Filtered public RSS feed",
      open: "Open RSS feed for public board filters",
      copy: "Copy public filtered RSS feed URL"
    }
  },
  all: {
    board: { group: "RSS feed", open: "Open RSS feed for all roles", copy: "Copy RSS feed URL" },
    account: { group: "Public RSS feed", open: "Open RSS feed for all public roles", copy: "Copy public RSS feed URL" }
  }
};

export function getRssFeedLinkMetadata(
  filters: FilterState,
  { hideViewed = false, savedOnly = false }: { hideViewed?: boolean; savedOnly?: boolean } = {}
) {
  const rssPath = getRssFeedPathForFilters(filters);
  const hasFilters = rssPath.includes("?");
  const hasAccountViewFilters = hideViewed || savedOnly;
  const isTextTruncated = [filters.query, filters.locationQuery]
    .some((text) => text.trim().length > maxRssTextParamLength);
  const labels = rssFeedLabels[hasFilters ? "filtered" : "all"][hasAccountViewFilters ? "account" : "board"];
  const caveats = rssFeedCaveats(savedOnly, hideViewed, isTextTruncated);
  const suffix = caveats.length > 0 ? ` (${caveats.join("; ")})` : "";

  return {
    rssPath,
    hasFilters,
    hasAccountViewFilters,
    isTextTruncated,
    groupLabel: labels.group,
    openLabel: `${labels.open}${suffix}`,
    copyLabel: `${labels.copy}${suffix}`
  };
}

function rssFeedCaveats(savedOnly: boolean, hideViewed: boolean, isTextTruncated: boolean) {
  const caveats: string[] = [];
  if (savedOnly && hideViewed) caveats.push("excludes saved-only and hide-viewed toggles");
  else if (savedOnly) caveats.push("excludes saved-only toggle");
  else if (hideViewed) caveats.push("excludes hide-viewed toggle");
  if (isTextTruncated) caveats.push(`search text truncated to ${maxRssTextParamLength} characters`);
  return caveats;
}
