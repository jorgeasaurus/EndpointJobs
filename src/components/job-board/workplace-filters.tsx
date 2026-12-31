import { MapPin } from "lucide-react";

import { workplaceFilterOptions, type FilterDispatch, type WorkplaceFilter } from "./filter-model";
import { ToggleButton } from "./toggle-button";

const buttonClass = "workplace-filter-button";

export function WorkplaceFilters({
  dispatch,
  workplace,
  workplaceCounts
}: {
  dispatch: FilterDispatch;
  workplace: WorkplaceFilter;
  workplaceCounts: Record<WorkplaceFilter, number>;
}) {
  return (
    <section className="workplace-filter-panel" aria-label="Workplace filters">
      <span className="workplace-filter-label">
        <MapPin size={15} aria-hidden="true" />
        Workplace
      </span>
      <fieldset className="workplace-filter" aria-label="Workplace" style={{ margin: 0 }}>
        {workplaceFilterOptions.map(({ label, value }) => {
          const count = workplaceCounts[value];
          return (
            <ToggleButton
              activeClassName={`${buttonClass} is-active${value === "Any" ? ` ${buttonClass}--default` : ""}`}
              inactiveClassName={buttonClass}
              isActive={workplace === value}
              key={value}
              onClick={() => dispatch({ type: "setWorkplace", value })}
            >
              <span>{label}</span>
              <strong aria-label={`${count} ${count === 1 ? "role" : "roles"}`}>{count}</strong>
            </ToggleButton>
          );
        })}
      </fieldset>
    </section>
  );
}
