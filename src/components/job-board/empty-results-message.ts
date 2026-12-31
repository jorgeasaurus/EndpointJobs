import { filterTable, formatFilter, type FilterKey, type FilterState } from "./filter-model";

/** Sorting is absent: it never hides a job. */
const reasonOrder = [
  "query",
  "locationQuery",
  "selectedTools",
  "selectedPlatforms",
  "selectedMetroAreas",
  "workplace",
  "seniority",
  "roleFamily",
  "freshness",
  "salaryOnly",
  "leadershipOnly",
  "minimumSalary",
  "sponsorship"
] as const satisfies readonly FilterKey[];

export function getEmptyResultsMessage(
  filters: FilterState,
  { savedOnly, savedJobCount }: { savedOnly: boolean; savedJobCount: number } = { savedOnly: false, savedJobCount: 0 }
) {
  if (savedOnly) {
    return savedJobCount === 0
      ? "You have no saved jobs yet. Turn off Saved jobs only and press Save on a role to keep it here."
      : "None of your saved jobs match these filters. Broaden the search or turn off Saved jobs only.";
  }
  const reasons = reasonOrder.filter((key) => formatFilter(filters, key)).map((key) => reasonFor(filters, key));
  if (reasons.length === 0) return "Try fewer tool filters or search for a broader platform term.";
  return `Nothing matches ${reasons.join(", ")}. Broaden the search or reset filters.`;
}

function reasonFor<Key extends FilterKey>(filters: FilterState, key: Key) {
  return filterTable[key].reason(filters[key]);
}
