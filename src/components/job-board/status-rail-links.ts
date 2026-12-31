import type { MetroAreaFilter } from "@/lib/metro-areas";
import type { EndpointTool, Seniority } from "@/types/job";

import { filterReducer, type FilterAction, type FilterState } from "./filter-model";
import { boardHref, getBoardPathnameForFilters, mergeFilterStateIntoSearchParams } from "./filter-url";

export type BoardStatFilter =
  | { type: "salary" }
  | { type: "leadership" }
  | { type: "seniority"; seniority: Seniority }
  | { type: "metro"; metroArea: MetroAreaFilter }
  | { type: "tool"; tool: EndpointTool };

/** Whether the board already filters by `stat`, and the action that flips it. */
export function readBoardStat(filters: FilterState, stat: BoardStatFilter): { active: boolean; action: FilterAction } {
  switch (stat.type) {
    case "salary":
      return { active: filters.salaryOnly, action: { type: "toggleSalaryOnly" } };
    case "leadership":
      return { active: filters.leadershipOnly, action: { type: "toggleLeadershipOnly" } };
    case "seniority": {
      const active = filters.seniority === stat.seniority;
      return { active, action: { type: "setSeniority", value: active ? "All" : stat.seniority } };
    }
    case "metro":
      return {
        active: filters.selectedMetroAreas.includes(stat.metroArea),
        action: { type: "toggleMetroArea", value: stat.metroArea }
      };
    case "tool":
      return {
        active: filters.selectedTools.includes(stat.tool),
        action: { type: "toggleTool", value: stat.tool }
      };
  }
}

export function boardStatFilterAction(filters: FilterState, stat: BoardStatFilter) {
  return readBoardStat(filters, stat).action;
}

export function boardStatFilterHref(filters: FilterState, stat: BoardStatFilter, currentSearch = "") {
  const next = filterReducer(filters, boardStatFilterAction(filters, stat));
  const searchParams = mergeFilterStateIntoSearchParams(new URLSearchParams(currentSearch), next);
  return boardHref(getBoardPathnameForFilters(next), searchParams);
}
