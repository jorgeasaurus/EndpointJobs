import type {
  FreshnessFilter,
  JobFilters,
  MetroAreaFilter,
  MinimumSalaryFilter,
  SortKey
} from "@/lib/job-filters";
import { getEndpointToolLabel } from "@/lib/job-taxonomy";
import { platformOptions, roleFamilyOptions, seniorityOptions, toolOptions } from "@/lib/jobs";
import { metroAreaOptions } from "@/lib/metro-areas";
import { sponsorshipLabels, sponsorshipStatuses } from "@/lib/visa-sponsorship";
import type { EndpointTool, Platform } from "@/types/job";

export { filterJobs, metroAreaOptions } from "@/lib/job-filters";
export type { FreshnessFilter, MinimumSalaryFilter } from "@/lib/job-filters";

export type FilterState = JobFilters;
export type FilterKey = keyof FilterState;
export type SeniorityFilter = FilterState["seniority"];
export type RoleFamilyFilter = FilterState["roleFamily"];
export type WorkplaceFilter = FilterState["workplace"];

/** What each action carries. `undefined` means nothing. */
type FilterActionValues = {
  setSponsorship: FilterState["sponsorship"];
  setQuery: string;
  setLocationQuery: string;
  togglePlatform: Platform;
  toggleTool: EndpointTool;
  toggleMetroArea: MetroAreaFilter;
  toggleSalaryOnly: undefined;
  toggleLeadershipOnly: undefined;
  setMinimumSalary: MinimumSalaryFilter;
  setWorkplace: WorkplaceFilter;
  setSeniority: SeniorityFilter;
  setRoleFamily: RoleFamilyFilter;
  setFreshness: FreshnessFilter;
  setSort: SortKey;
  replace: FilterState;
  clear: undefined;
};

type FilterActionType = keyof FilterActionValues;

export type FilterAction = {
  [Type in FilterActionType]: undefined extends FilterActionValues[Type]
    ? { type: Type; value?: undefined }
    : { type: Type; value: FilterActionValues[Type] };
}[FilterActionType];

export type FilterDispatch = (action: FilterAction) => void;

export const initialFilterState: FilterState = {
  query: "",
  locationQuery: "",
  selectedPlatforms: [],
  selectedTools: [],
  selectedMetroAreas: [],
  workplace: "Any",
  sponsorship: "Any",
  salaryOnly: false,
  leadershipOnly: false,
  minimumSalary: "Any",
  seniority: "All",
  roleFamily: "All",
  freshness: "Any",
  sort: "newest"
};

export function withInitialTools(tools: readonly EndpointTool[] = []): FilterState {
  return { ...initialFilterState, selectedTools: [...tools] };
}

const filterChanges: {
  [Type in FilterActionType]: (state: FilterState, value: FilterActionValues[Type]) => FilterState;
} = {
  setSponsorship: (state, sponsorship) => ({ ...state, sponsorship }),
  setQuery: (state, query) => ({ ...state, query }),
  setLocationQuery: (state, locationQuery) => ({ ...state, locationQuery }),
  togglePlatform: (state, value) => ({ ...state, selectedPlatforms: toggleValue(state.selectedPlatforms, value) }),
  toggleTool: (state, value) => ({ ...state, selectedTools: toggleValue(state.selectedTools, value) }),
  toggleMetroArea: (state, value) => ({ ...state, selectedMetroAreas: toggleValue(state.selectedMetroAreas, value) }),
  toggleSalaryOnly: (state) => ({ ...state, salaryOnly: !state.salaryOnly }),
  toggleLeadershipOnly: (state) => ({ ...state, leadershipOnly: !state.leadershipOnly }),
  setMinimumSalary: (state, minimumSalary) => ({ ...state, minimumSalary }),
  setWorkplace: (state, workplace) => ({ ...state, workplace }),
  setSeniority: (state, seniority) => ({ ...state, seniority }),
  setRoleFamily: (state, roleFamily) => ({ ...state, roleFamily }),
  setFreshness: (state, freshness) => ({ ...state, freshness }),
  setSort: (state, sort) => ({ ...state, sort }),
  replace: (_, filters) => filters,
  clear: () => initialFilterState
};

export function filterReducer(state: FilterState, { type, value }: FilterAction): FilterState {
  return changeFilters(state, type, value);
}

function changeFilters<Type extends FilterActionType>(
  state: FilterState,
  type: Type,
  value: FilterActionValues[Type]
) {
  return filterChanges[type](state, value);
}

function toggleValue<Value>(values: Value[], value: Value) {
  return values.includes(value) ? values.filter((current) => current !== value) : [...values, value];
}

export type FilterOption<Value> = { value: Value; label: string };

export const workplaceFilterOptions: FilterOption<WorkplaceFilter>[] = [
  { value: "Any", label: "Any" },
  { value: "Remote", label: "Remote" },
  { value: "Hybrid", label: "Hybrid" },
  { value: "On-site", label: "On-site" }
];

export const sponsorshipFilterOptions: FilterOption<FilterState["sponsorship"]>[] = [
  { value: "Any", label: "Any" },
  ...sponsorshipStatuses.map((status) => ({ value: status, label: sponsorshipLabels[status] }))
];

export const minimumSalaryFilterOptions: FilterOption<MinimumSalaryFilter>[] = [
  { value: "Any", label: "Any salary" },
  { value: "80000", label: "$80k+" },
  { value: "100000", label: "$100k+" },
  { value: "120000", label: "$120k+" },
  { value: "150000", label: "$150k+" },
  { value: "180000", label: "$180k+" },
  { value: "200000", label: "$200k+" }
];

export const seniorityFilterOptions: FilterOption<SeniorityFilter>[] = ["All" as const, ...seniorityOptions]
  .map((value) => ({ value, label: value }));

export const roleFamilyFilterOptions: FilterOption<RoleFamilyFilter>[] = ["All" as const, ...roleFamilyOptions]
  .map((value) => ({ value, label: value }));

export const freshnessFilterOptions: FilterOption<FreshnessFilter>[] = [
  { value: "Any", label: "Any" },
  { value: "1", label: "Last 1 day" },
  { value: "7", label: "Last 7 days" },
  { value: "14", label: "Last 14 days" },
  { value: "30", label: "Last 30 days" }
];

export const sortOptions: FilterOption<SortKey>[] = [
  { value: "newest", label: "Newest" },
  { value: "salary", label: "Compensation" },
  { value: "company", label: "Company" }
];

export type ActiveFilterItem = {
  clearAction: FilterAction;
  id: string;
  label: string;
  variant?: "salary";
};

export const maximumSearchLength = 200;

/** What the URL parameter of a filter accepts. The API checks it; the board turns anything else off. */
export type FilterText =
  | { kind: "text"; minimumLength: number; maximumLength: number }
  | { kind: "multi"; values: readonly string[]; separator: string }
  | { kind: "enum"; values: readonly string[]; default?: string };

type FilterSpec<Value> = {
  text: FilterText;
  /** Reads the URL text. Unknown text turns the filter off. */
  parse: (text: string) => Value;
  /** The URL text, "" while the filter is off. */
  format: (value: Value) => string;
  chips: (value: Value) => ActiveFilterItem[];
  /** Names the filter in the "Nothing matches" message. */
  reason: (value: Value) => string;
};

function text(noun: string, chip: ActiveFilterItem): FilterSpec<string> {
  return {
    text: { kind: "text", minimumLength: 1, maximumLength: maximumSearchLength },
    parse: (value) => value,
    format: (value) => (value.trim() ? value : ""),
    chips: (value) => [{ ...chip, label: `${chip.label}${value.trim()}` }],
    reason: (value) => `${noun} “${value.trim()}”`
  };
}

function flag(reason: string, chip: ActiveFilterItem): FilterSpec<boolean> {
  return {
    text: { kind: "enum", values: ["1"] },
    parse: (value) => value === "1",
    format: (value) => (value ? "1" : ""),
    chips: () => [chip],
    reason: () => reason
  };
}

/** `chip.label` is the prefix of the option's own label. */
function choice<Value extends string>(
  options: readonly FilterOption<Value>[],
  off: Value,
  reason: (value: Value) => string,
  chip: ActiveFilterItem
): FilterSpec<Value> {
  return {
    text: { kind: "enum", values: options.map(({ value }) => value).filter((value) => value !== off) },
    parse: (value) => options.find((option) => option.value === value)?.value ?? off,
    format: (value) => (value === off ? "" : value),
    chips: (value) =>
      options
        .filter((option) => option.value === value)
        .map((option) => ({ ...chip, label: `${chip.label}${option.label}` })),
    reason
  };
}

function list<Value extends string>(
  options: readonly Value[],
  separator: string,
  reason: string,
  chip: (value: Value) => ActiveFilterItem
): FilterSpec<Value[]> {
  return {
    text: { kind: "multi", values: options, separator },
    parse: (value) => {
      const items = new Set(value.split(separator).map((item) => item.trim()));
      return [...items].flatMap((item) => options.find((option) => option === item) ?? []);
    },
    format: (values) => values.join(separator),
    chips: (values) => values.map(chip),
    reason: () => reason
  };
}

/** One row per filter: its URL text, its removable chips, and its name when nothing matches. */
export const filterTable: { [Key in FilterKey]: FilterSpec<FilterState[Key]> } = {
  query: text("search", { id: "query", label: "Search: ", clearAction: { type: "setQuery", value: "" } }),
  locationQuery: text("location", {
    id: "location-query",
    label: "Location: ",
    clearAction: { type: "setLocationQuery", value: "" }
  }),
  selectedPlatforms: list(platformOptions, ",", "platform filters", (value) => ({
    id: `platform:${value}`,
    label: value,
    clearAction: { type: "togglePlatform", value }
  })),
  selectedTools: list(toolOptions, ",", "tool filters", (value) => ({
    id: `tool:${value}`,
    label: getEndpointToolLabel(value),
    clearAction: { type: "toggleTool", value }
  })),
  selectedMetroAreas: list(metroAreaOptions, "|", "metro areas", (value) => ({
    id: `metro-area:${value}`,
    label: `Metro: ${value}`,
    clearAction: { type: "toggleMetroArea", value }
  })),
  workplace: choice(workplaceFilterOptions, initialFilterState.workplace, (value) => `${value} workplace`, {
    id: "workplace",
    label: "",
    clearAction: { type: "setWorkplace", value: "Any" }
  }),
  sponsorship: choice(sponsorshipFilterOptions, initialFilterState.sponsorship, () => "visa sponsorship", {
    id: "sponsorship",
    label: "Visa: ",
    clearAction: { type: "setSponsorship", value: "Any" }
  }),
  salaryOnly: flag("salary shown", {
    id: "salary",
    label: "Salary shown",
    clearAction: { type: "toggleSalaryOnly" },
    variant: "salary"
  }),
  leadershipOnly: flag("leadership", {
    id: "leadership",
    label: "Leadership",
    clearAction: { type: "toggleLeadershipOnly" }
  }),
  minimumSalary: choice(minimumSalaryFilterOptions, initialFilterState.minimumSalary, () => "a minimum salary", {
    id: "minimum-salary",
    label: "Minimum: ",
    clearAction: { type: "setMinimumSalary", value: "Any" },
    variant: "salary"
  }),
  seniority: choice(seniorityFilterOptions, initialFilterState.seniority, (value) => `${value} seniority`, {
    id: "seniority",
    label: "",
    clearAction: { type: "setSeniority", value: "All" }
  }),
  roleFamily: choice(roleFamilyFilterOptions, initialFilterState.roleFamily, (value) => value, {
    id: "family",
    label: "",
    clearAction: { type: "setRoleFamily", value: "All" }
  }),
  freshness: choice(freshnessFilterOptions, initialFilterState.freshness, () => "a freshness window", {
    id: "freshness",
    label: "",
    clearAction: { type: "setFreshness", value: "Any" }
  }),
  sort: {
    ...choice(sortOptions, initialFilterState.sort, () => "sorting", {
      id: "sort",
      label: "Sort: ",
      clearAction: { type: "setSort", value: "newest" }
    }),
    text: { kind: "enum", values: sortOptions.map(({ value }) => value), default: initialFilterState.sort }
  }
};

export function formatFilter<Key extends FilterKey>(filters: FilterState, key: Key) {
  return filterTable[key].format(filters[key]);
}
