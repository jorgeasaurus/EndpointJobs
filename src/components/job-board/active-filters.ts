import { filterTable, formatFilter, type ActiveFilterItem, type FilterKey, type FilterState } from "./filter-model";

const chipOrder = [
  "sponsorship",
  "query",
  "locationQuery",
  "workplace",
  "salaryOnly",
  "leadershipOnly",
  "minimumSalary",
  "roleFamily",
  "freshness",
  "seniority",
  "sort",
  "selectedPlatforms",
  "selectedTools",
  "selectedMetroAreas"
] as const satisfies readonly FilterKey[];

export function getActiveFilterItems(filters: FilterState): ActiveFilterItem[] {
  return chipOrder.filter((key) => formatFilter(filters, key)).flatMap((key) => chipsFor(filters, key));
}

function chipsFor<Key extends FilterKey>(filters: FilterState, key: Key) {
  return filterTable[key].chips(filters[key]);
}
