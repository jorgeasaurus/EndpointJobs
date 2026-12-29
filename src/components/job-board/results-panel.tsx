import { Layers3 } from "lucide-react";

import type { BoardListing } from "@/lib/board-page";

import { AnimatedNumber } from "./animated-number";
import { maximumComparedJobs } from "./comparison-selection";
import { JobCard } from "./job-card";
import { sortOptions, type FilterState, type SortKey } from "./filter-model";
import { toSortKey } from "./filter-url";
import { PaginationControls, type PaginationState } from "./pagination-controls";
import { RssFeedLink } from "./rss-feed-link";

export function ResultsPanel({
  clearFilters,
  currentPage,
  emptyMessage,
  filters,
  headingLabel,
  hideViewed,
  onPageChange,
  onSortChange,
  onToggleHideViewed,
  onToggleSaved,
  onToggleSavedOnly,
  savedOnly,
  savedIds,
  sort,
  pageEnd,
  pageStart,
  totalJobs,
  totalPages,
  query,
  selectedJobIds,
  toggleComparison,
  viewedIds,
  visibleJobs
}: PaginationState & {
  clearFilters: () => void;
  emptyMessage: string;
  filters: FilterState;
  headingLabel: string;
  hideViewed?: boolean;
  onPageChange: (page: number) => void;
  onSortChange: (sort: SortKey) => void;
  onToggleHideViewed?: () => void;
  onToggleSaved?: (job: BoardListing) => void;
  onToggleSavedOnly?: () => void;
  savedOnly?: boolean;
  savedIds?: ReadonlySet<string>;
  sort: SortKey;
  query: string;
  selectedJobIds: Set<string>;
  toggleComparison: (job: BoardListing) => void;
  viewedIds?: ReadonlySet<string>;
  visibleJobs: readonly BoardListing[];
}) {
  return (
    <section className="results-panel" aria-label="Job listings">
      <div className="results-heading">
        <div>
          <div className="results-heading-meta">
            <span className="section-kicker">Open roles</span>
            {totalJobs > 0 ? (
              <span className="results-range-summary">
                Showing {pageStart}–{pageEnd} of {totalJobs}
              </span>
            ) : null}
          </div>
          <h1>
            <span className="sr-only">{totalJobs} </span>
            <AnimatedNumber
              className="slot-number slot-number--heading"
              value={totalJobs}
            />{" "}
            {headingLabel}
          </h1>
        </div>
        <div className="results-heading-controls">
          <label className="results-sort">
            <span className="sr-only">Sort by</span>
            <select
              id="results-sort"
              name="resultsSort"
              value={sort}
              onChange={(event) => onSortChange(toSortKey(event.currentTarget.value))}
            >
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <RssFeedLink
            filters={filters}
            hideViewed={hideViewed}
            savedOnly={savedOnly}
          />
          {onToggleHideViewed ? (
            <button
              aria-pressed={hideViewed ? "true" : "false"}
              className="action-button hide-viewed-button"
              type="button"
              onClick={onToggleHideViewed}
            >
              {hideViewed ? "Showing unseen" : "Hide viewed"}
            </button>
          ) : null}
          {onToggleSavedOnly ? (
            <button
              aria-label="Saved jobs only"
              aria-pressed={savedOnly ? "true" : "false"}
              className={`action-button saved-only-button${savedOnly ? " is-active" : ""}`}
              type="button"
              onClick={onToggleSavedOnly}
            >
              {savedOnly ? "Showing saved" : "Saved jobs only"}
            </button>
          ) : null}
        </div>
      </div>

      {totalJobs > 0 ? (
        <>
          <div className="job-list">
            {visibleJobs.map((job) => (
              <JobCard
                compareDisabled={selectedJobIds.size >= maximumComparedJobs && !selectedJobIds.has(job.id)}
                isCompared={selectedJobIds.has(job.id)}
                isSaved={savedIds?.has(job.id) ?? false}
                isViewed={viewedIds?.has(job.id) ?? false}
                key={job.id}
                job={job}
                onToggleComparison={toggleComparison}
                onToggleSaved={onToggleSaved}
                query={query}
              />
            ))}
          </div>
          <PaginationControls
            currentPage={currentPage}
            onPageChange={onPageChange}
            pageEnd={pageEnd}
            pageStart={pageStart}
            totalJobs={totalJobs}
            totalPages={totalPages}
          />
        </>
      ) : (
        <div className="empty-state">
          <Layers3 size={34} aria-hidden="true" />
          <h2>No matching roles</h2>
          <p>{emptyMessage}</p>
          <button className="clear-button" type="button" onClick={clearFilters}>
            Reset filters
          </button>
        </div>
      )}
    </section>
  );
}
