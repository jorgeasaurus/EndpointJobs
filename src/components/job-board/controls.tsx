import { useState, type ReactNode, type RefObject } from "react";

import { BriefcaseBusiness, Clock3, Cpu, DollarSign, MapPin, SlidersHorizontal, UsersRound, X } from "lucide-react";

import { getEndpointToolPath } from "@/app/site-metadata";
import { platformOptions, toolOptions } from "@/lib/jobs";
import { getEndpointToolLabel } from "@/lib/job-taxonomy";

import { AnimatedNumber } from "./animated-number";
import { JobSearch } from "./job-search";
import { LocationFilters } from "./location-filters";
import { LocationRequestLink } from "./location-request-link";
import { OptionSelect } from "./option-select";
import { ToggleButton } from "./toggle-button";
import { WorkplaceFilters } from "./workplace-filters";
import {
  formatFilter,
  freshnessFilterOptions,
  metroAreaOptions,
  minimumSalaryFilterOptions,
  roleFamilyFilterOptions,
  seniorityFilterOptions,
  sponsorshipFilterOptions,
  type ActiveFilterItem,
  type FilterDispatch,
  type FilterState,
  type WorkplaceFilter
} from "./filter-model";

type FilterControls = { dispatch: FilterDispatch; filters: FilterState };

const modeButton = { activeClassName: "mode-button is-active", inactiveClassName: "mode-button" };
const facetButton = { activeClassName: "facet-button is-active", inactiveClassName: "facet-button" };

export function CommandPanel({
  activeFilterCount,
  activeJobsCount,
  dispatch,
  filters,
  searchInputRef,
  visibleJobsCount,
  workplaceCounts
}: FilterControls & {
  activeFilterCount: number;
  activeJobsCount: number;
  searchInputRef: RefObject<HTMLInputElement | null>;
  visibleJobsCount: number;
  workplaceCounts: Record<WorkplaceFilter, number>;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);

  return (
    <div className={`command-panel${filtersOpen ? " is-filters-open" : ""}`} data-tracked-jobs={activeJobsCount}>
      <div className="command-layout">
        <div className="command-primary">
          <div className="search-strip">
            <JobSearch
              inputRef={searchInputRef}
              onQueryChange={(value) => dispatch({ type: "setQuery", value })}
              query={filters.query}
              resultCount={visibleJobsCount}
            />
            <button
              aria-expanded={filtersOpen}
              aria-label={activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : "Filters"}
              className="filters-toggle"
              type="button"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <SlidersHorizontal size={17} aria-hidden="true" />
              Filters
              {activeFilterCount > 0 ? <strong>{activeFilterCount}</strong> : null}
            </button>
            <SearchModes dispatch={dispatch} filters={filters} />
          </div>
          <div className="command-filter-grid">
            <HighSignalFilters dispatch={dispatch} filters={filters} />
            <LocationFilters dispatch={dispatch} locationQuery={filters.locationQuery} />
          </div>
          <LocationRequestLink />
          <WorkplaceFilters dispatch={dispatch} workplace={filters.workplace} workplaceCounts={workplaceCounts} />
          <PlatformFilters dispatch={dispatch} filters={filters} />
          <AdvancedFilters activeFilterCount={activeFilterCount} dispatch={dispatch} filters={filters} />
        </div>
      </div>
    </div>
  );
}

export function StickyActiveFilters({
  activeFilterItems,
  dispatch
}: {
  activeFilterItems: ActiveFilterItem[];
  dispatch: FilterDispatch;
}) {
  if (activeFilterItems.length === 0) return null;

  return (
    <section className="sticky-active-filters" aria-label="Active filters">
      <div className="active-filter-chips" aria-label="Active filters">
        {activeFilterItems.map((item) => (
          <button
            aria-label={`Remove filter: ${item.label}`}
            className={`active-filter-chip${item.variant ? ` active-filter-chip--${item.variant}` : ""}`}
            key={item.id}
            type="button"
            onClick={() => dispatch(item.clearAction)}
          >
            {item.label}
            <X size={14} aria-hidden="true" />
          </button>
        ))}
        <button
          className="active-filter-chip active-filter-chip--clear"
          type="button"
          onClick={() => dispatch({ type: "clear" })}
        >
          Clear all
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function SearchModes({ dispatch, filters }: FilterControls) {
  return (
    <div className="search-mode-buttons">
      <ToggleButton
        {...modeButton}
        isActive={filters.leadershipOnly}
        onClick={() => dispatch({ type: "toggleLeadershipOnly" })}
      >
        <UsersRound size={18} aria-hidden="true" />
        Leadership
      </ToggleButton>
      <ToggleButton
        {...modeButton}
        isActive={filters.salaryOnly}
        onClick={() => dispatch({ type: "toggleSalaryOnly" })}
      >
        <DollarSign size={18} aria-hidden="true" />
        Salary shown
      </ToggleButton>
    </div>
  );
}

function HighSignalFilters({ dispatch, filters }: FilterControls) {
  return (
    <div className="high-signal-filters">
      <OptionSelect
        className="mini-field"
        id="role-family"
        label={<><BriefcaseBusiness size={17} aria-hidden="true" /><span>Role</span></>}
        name="roleFamily"
        value={filters.roleFamily}
        options={roleFamilyFilterOptions}
        onChange={(value) => dispatch({ type: "setRoleFamily", value })}
      />
      <OptionSelect
        className="mini-field"
        id="freshness"
        label={<><Clock3 size={17} aria-hidden="true" /><span>Freshness</span></>}
        name="freshness"
        value={filters.freshness}
        options={freshnessFilterOptions}
        onChange={(value) => dispatch({ type: "setFreshness", value })}
      />
    </div>
  );
}

function PlatformFilters({ dispatch, filters }: FilterControls) {
  const selected = new Set(filters.selectedPlatforms);
  return (
    <div className="quick-filters" aria-label="Platform filters">
      {platformOptions.map((platform) => (
        <ToggleButton
          {...facetButton}
          key={platform}
          isActive={selected.has(platform)}
          onClick={() => dispatch({ type: "togglePlatform", value: platform })}
        >
          {platform}
        </ToggleButton>
      ))}
    </div>
  );
}

function AdvancedFilters({ activeFilterCount, dispatch, filters }: FilterControls & { activeFilterCount: number }) {
  const [open, setOpen] = useState(false);
  const advancedCount = (["sponsorship", "minimumSalary", "seniority"] as const)
    .filter((key) => formatFilter(filters, key)).length
    + filters.selectedMetroAreas.length
    + filters.selectedTools.length;

  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="advanced-filters hero-filter-stack"
    >
      <summary className="advanced-filters-summary mobile-filter-summary">
        <span>
          <SlidersHorizontal size={17} aria-hidden="true" />
          Advanced filters
        </span>
        <span className="advanced-filters-summary-count mobile-filter-summary-count">
          {advancedCount > 0 ? `${advancedCount} active` : "Optional"}
        </span>
      </summary>

      <div className="advanced-filters-body">
        <AdvancedSelects dispatch={dispatch} filters={filters} />
        <AdvancedFacets dispatch={dispatch} filters={filters} />
        {activeFilterCount > 0 ? (
          <button
            aria-label={`Clear ${activeFilterCount} active ${activeFilterCount === 1 ? "filter" : "filters"}`}
            className="clear-button"
            type="button"
            onClick={() => dispatch({ type: "clear" })}
          >
            <X size={17} aria-hidden="true" />
            <span>Clear</span>
            <AnimatedNumber className="slot-number slot-number--button" value={activeFilterCount} />
          </button>
        ) : null}
      </div>
    </details>
  );
}

function AdvancedSelects({ dispatch, filters }: FilterControls) {
  return (
    <div className="hero-filter-controls">
      <OptionSelect
        className="field"
        id="visa-sponsorship"
        label={<span>Visa sponsorship</span>}
        name="sponsorship"
        value={filters.sponsorship}
        options={sponsorshipFilterOptions}
        onChange={(value) => dispatch({ type: "setSponsorship", value })}
      />
      <OptionSelect
        className="field"
        id="minimum-salary"
        label={<span>Minimum salary</span>}
        name="minimumSalary"
        value={filters.minimumSalary}
        aria-label="Minimum salary"
        options={minimumSalaryFilterOptions}
        onChange={(value) => dispatch({ type: "setMinimumSalary", value })}
      />
      <OptionSelect
        className="field"
        id="seniority"
        label={<span>Seniority</span>}
        name="seniority"
        value={filters.seniority}
        aria-label="Seniority"
        options={seniorityFilterOptions}
        onChange={(value) => dispatch({ type: "setSeniority", value })}
      />
    </div>
  );
}

function AdvancedFacets({ dispatch, filters }: FilterControls) {
  const selectedMetroAreas = new Set(filters.selectedMetroAreas);
  const selectedTools = new Set(filters.selectedTools);
  return (
    <>
      <FacetGroup icon={<MapPin size={17} aria-hidden="true" />} title="Metro Areas">
        {metroAreaOptions.map((metroArea) => (
          <ToggleButton
            {...facetButton}
            key={metroArea}
            isActive={selectedMetroAreas.has(metroArea)}
            onClick={() => dispatch({ type: "toggleMetroArea", value: metroArea })}
          >
            {metroArea}
          </ToggleButton>
        ))}
      </FacetGroup>
      <FacetGroup icon={<Cpu size={17} aria-hidden="true" />} title="Tools">
        {toolOptions.map((tool) => (
          <ToggleButton
            {...facetButton}
            key={tool}
            href={getEndpointToolPath(tool)}
            isActive={selectedTools.has(tool)}
            onClick={() => dispatch({ type: "toggleTool", value: tool })}
          >
            {getEndpointToolLabel(tool)}
          </ToggleButton>
        ))}
      </FacetGroup>
    </>
  );
}

function FacetGroup({ children, icon, title }: { children: ReactNode; icon: ReactNode; title: string }) {
  return (
    <div className="facet-group hero-tool-group">
      <div className="facet-title">
        {icon}
        {title}
      </div>
      <div className="facet-list">{children}</div>
    </div>
  );
}
