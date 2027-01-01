import { Layers3 } from "lucide-react";

import type { presentBoardResults } from "@/lib/account/records";
import type { BoardListing } from "@/lib/board-page";

import { AnimatedNumber } from "./animated-number";
import { maximumComparedJobs } from "./comparison-selection";
import { getEmptyResultsMessage } from "./empty-results-message";
import { sortOptions, type FilterDispatch, type FilterState } from "./filter-model";
import { JobCard } from "./job-card";
import { OptionSelect } from "./option-select";
import { PaginationControls } from "./pagination-controls";
import { getResultsHeadingLabel } from "./results-heading-label";
import { RssFeedLink } from "./rss-feed-link";
import type { AccountBoard } from "./use-account-board";

export type BoardResults = ReturnType<typeof presentBoardResults<BoardListing>>;

export type ResultsPanelProps = {
  account: Omit<AccountBoard, "savedQuery" | "toggleSavedOnly">;
  dispatch: FilterDispatch;
  filters: FilterState;
  /** Filters behind the listed jobs, which trail `filters` while a query loads or fails. */
  headingFilters: FilterState;
  onPageChange: (page: number) => void;
  onToggleSavedOnly: () => void;
  results: BoardResults;
  selectedJobIds: ReadonlySet<string>;
  toggleComparison: (job: BoardListing) => void;
};

export function ResultsPanel(props: ResultsPanelProps) {
  const { account, filters, headingFilters, onPageChange, results, selectedJobIds, toggleComparison } = props;
  const { pageEnd, pageStart, totalJobs } = results;
  const headingLabel = getResultsHeadingLabel(headingFilters, totalJobs);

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
            <AnimatedNumber className="slot-number slot-number--heading" value={totalJobs} />{" "}
            {headingLabel}
          </h1>
        </div>
        <ResultsControls {...props} />
      </div>

      {totalJobs > 0 ? (
        <>
          <div className="job-list">
            {results.listedJobs.map((job) => (
              <JobCard
                compareDisabled={selectedJobIds.size >= maximumComparedJobs && !selectedJobIds.has(job.id)}
                isCompared={selectedJobIds.has(job.id)}
                isSaved={account.savedIds.has(job.id)}
                isViewed={account.viewedIds.has(job.id)}
                key={job.id}
                job={job}
                onToggleComparison={toggleComparison}
                onToggleSaved={account.signedIn ? account.toggleSaved : undefined}
                query={filters.query}
              />
            ))}
          </div>
          <PaginationControls onPageChange={onPageChange} results={results} />
        </>
      ) : (
        <EmptyResults {...props} />
      )}
    </section>
  );
}

function ResultsControls({ account, dispatch, filters, onToggleSavedOnly }: ResultsPanelProps) {
  const { hideViewed, savedOnly } = account;

  return (
    <div className="results-heading-controls">
      <OptionSelect
        className="results-sort"
        id="results-sort"
        label={<span className="sr-only">Sort by</span>}
        name="resultsSort"
        value={filters.sort}
        options={sortOptions}
        onChange={(value) => dispatch({ type: "setSort", value })}
      />
      <RssFeedLink filters={filters} hideViewed={hideViewed} savedOnly={savedOnly} />
      {account.signedIn ? (
        <>
          <button
            aria-pressed={hideViewed}
            className="action-button hide-viewed-button"
            type="button"
            onClick={account.toggleHideViewed}
          >
            {hideViewed ? "Showing unseen" : "Hide viewed"}
          </button>
          <button
            aria-label="Saved jobs only"
            aria-pressed={savedOnly}
            className={`action-button saved-only-button${savedOnly ? " is-active" : ""}`}
            type="button"
            onClick={onToggleSavedOnly}
          >
            {savedOnly ? "Showing saved" : "Saved jobs only"}
          </button>
        </>
      ) : null}
    </div>
  );
}

function EmptyResults({ account, dispatch, filters, results }: ResultsPanelProps) {
  const clearFilters = () => dispatch({ type: "clear" });

  return (
    <div className="empty-state">
      <Layers3 size={34} aria-hidden="true" />
      <h2>No matching roles</h2>
      <p>
        {getEmptyResultsMessage(filters, { savedOnly: results.viewingSaved, savedJobCount: account.savedIds.size })}
      </p>
      <button className="clear-button" type="button" onClick={clearFilters}>
        Reset filters
      </button>
    </div>
  );
}
