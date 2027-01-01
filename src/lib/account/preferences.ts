import type { FilterState } from "@/components/job-board/filter-model";
import { filterStateFromSearchParams, filterStateToBoardSearchParams } from "@/components/job-board/filter-url";
import { filterSearchParamKeys } from "@/lib/board-search-params";
import { fieldsOf } from "@/lib/json";

export const preferenceSchemaVersion = 1;

export type SavedPreferences = {
  filters: FilterState;
  hideViewed: boolean;
  savedOnly: boolean;
};

export function encodePreferences({ filters, hideViewed, savedOnly }: SavedPreferences) {
  const stored: Record<string, string | boolean> = { hideViewed, savedOnly };
  for (const [key, value] of filterStateToBoardSearchParams(filters, 1)) stored[key] = value;
  return stored;
}

export function decodePreferences(value: unknown): SavedPreferences | null {
  const stored = fieldsOf(value);
  if (!stored) return null;
  const params = new URLSearchParams();
  for (const key of filterSearchParamKeys) {
    const item = stored[key];
    if (typeof item === "string" && item) params.set(key, item);
  }
  return {
    filters: filterStateFromSearchParams(params),
    hideViewed: stored.hideViewed === true,
    savedOnly: stored.savedOnly === true
  };
}

/** Only a board URL without filters of its own takes the saved ones. */
export function shouldRestoreSavedFilters(pathname: string, search: string) {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  return /^\/*(?:board)?\/*$/.test(pathname) && !filterSearchParamKeys.some((key) => params.has(key));
}

export function preferenceRow(userId: string, preferences: SavedPreferences, updatedAt: string) {
  return {
    user_id: userId,
    filters: encodePreferences(preferences),
    schema_version: preferenceSchemaVersion,
    updated_at: updatedAt
  };
}
