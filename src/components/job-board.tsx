"use client";

import { BarChart3, ChevronDown } from "lucide-react";
import { useMemo, useRef, useState, type ComponentProps } from "react";

import { presentBoardResults } from "@/lib/account/records";
import type { BoardListing, BoardPage } from "@/lib/board-page";
import type { EndpointTool } from "@/types/job";

import { getActiveFilterItems } from "./job-board/active-filters";
import { updateComparisonSelection, type ComparisonAction } from "./job-board/comparison-selection";
import { CommandPanel, StickyActiveFilters } from "./job-board/controls";
import { withInitialTools, type FilterAction, type WorkplaceFilter } from "./job-board/filter-model";
import { JobComparison } from "./job-board/job-comparison";
import { JobMap } from "./job-board/job-map";
import { OpenRolesSection } from "./job-board/open-roles";
import { ParallaxBackground } from "./job-board/parallax-background";
import { SiteFooter } from "./job-board/site-footer";
import { CommandStatusRail } from "./job-board/status-rail";
import { Topbar } from "./job-board/topbar";
import { useAccountBoard } from "./job-board/use-account-board";
import { useBoardMap, useBoardPage, useDebouncedFilters } from "./job-board/use-board-results";
import { useSearchFocusShortcut } from "./job-board/use-search-focus-shortcut";
import { useUrlSyncedFilters } from "./job-board/use-url-synced-filters";

const firstPage = { filterKey: "", page: 1 };

type JobBoardProps = {
  initialPage: BoardPage;
  initialSelectedTools?: readonly EndpointTool[];
  initialWorkplace?: WorkplaceFilter;
};

export function JobBoard(props: JobBoardProps) {
  const { account, board, changePage, dispatch, filters, map, results, resultsSectionRef, ...view } = useBoard(props);
  const comparison = useComparison();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSearchFocusShortcut(searchInputRef);
  const snapshot = board.page;
  const activeFilterItems = getActiveFilterItems(filters);

  return (
    <main className="site-frame">
      <ParallaxBackground />

      <div className="site-content">
        <Topbar updatedAt={snapshot.updatedAt} />

        <section className="workbench" id="search" aria-label="Endpoint job search">
          <CommandPanel
            activeFilterCount={activeFilterItems.length}
            activeJobsCount={snapshot.trackedJobsCount}
            dispatch={dispatch}
            filters={filters}
            searchInputRef={searchInputRef}
            visibleJobsCount={results.totalJobs}
            workplaceCounts={snapshot.workplaceCounts}
          />
        </section>

        <StickyActiveFilters activeFilterItems={activeFilterItems} dispatch={dispatch} />

        <div className="board-flow">
          <JobMap map={map} onExpandedChange={view.setMapExpanded} />

          <BoardInsights
            activeJobsCount={snapshot.trackedJobsCount}
            filters={filters}
            metrics={snapshot.metrics}
            onFilter={dispatch}
            visibleJobsCount={results.totalJobs}
          />

          <JobComparison jobs={comparison.jobs} onClear={comparison.clear} onRemove={comparison.remove} />

          <OpenRolesSection
            account={account}
            board={board}
            dispatch={dispatch}
            filters={filters}
            headingFilters={view.headingFilters}
            onPageChange={changePage}
            onToggleSavedOnly={view.toggleSavedOnly}
            results={results}
            resultsRef={resultsSectionRef}
            selectedJobIds={comparison.jobIds}
            toggleComparison={comparison.toggle}
          />
        </div>

        <SiteFooter updatedAt={snapshot.updatedAt} />
      </div>
    </main>
  );
}

/** Everything the board shows, and the actions that change it. */
function useBoard({ initialPage, initialSelectedTools, initialWorkplace = "Any" }: JobBoardProps) {
  const initialFilters = useMemo(
    () => ({ ...withInitialTools(initialSelectedTools), workplace: initialWorkplace }),
    [initialSelectedTools, initialWorkplace]
  );
  const [filters, dispatchFilters] = useUrlSyncedFilters(initialFilters);
  const [pagination, setPagination] = useState(firstPage);
  const [mapExpanded, setMapExpanded] = useState(false);
  const resultsSectionRef = useRef<HTMLElement>(null);

  const account = useAccountBoard(filters, dispatchFilters);
  const { savedQuery } = account;
  const debouncedFilters = useDebouncedFilters(filters);
  const debouncedFilterKey = JSON.stringify(debouncedFilters);
  const requestedPage = pagination.filterKey === debouncedFilterKey ? pagination.page : 1;
  const initialFilterKey = JSON.stringify(initialFilters);
  const board = useBoardPage(initialPage, debouncedFilters, requestedPage, initialFilterKey, savedQuery);
  const map = useBoardMap(debouncedFilters, mapExpanded, savedQuery);
  const results = presentBoardResults({
    ...board.page,
    hideViewed: account.hideViewed,
    loading: board.status === "loading" || board.status === "switching",
    pendingScope: board.status === "switching",
    requestedPage,
    savedIds: account.savedIds,
    savedOnly: account.savedOnly && board.showsSaved,
    viewedIds: account.viewedIds
  });

  function dispatch(action: FilterAction) {
    if (action.type === "setSort") setPagination(firstPage);
    dispatchFilters(action);
  }

  function changePage(nextPage: number) {
    setPagination({ filterKey: debouncedFilterKey, page: nextPage });
    requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      resultsSectionRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    });
  }

  return {
    account,
    board,
    changePage,
    dispatch,
    filters,
    /** The filters behind the listed jobs. */
    headingFilters: board.loadedFilters ?? initialFilters,
    map,
    results,
    resultsSectionRef,
    setMapExpanded,
    toggleSavedOnly() {
      setPagination(firstPage);
      account.toggleSavedOnly();
    }
  };
}

function BoardInsights(rail: ComponentProps<typeof CommandStatusRail>) {
  return (
    <details className="search-coverage-mobile board-insights">
      <summary className="board-insights-summary">
        <span className="board-insights-summary-label">
          <BarChart3 size={16} aria-hidden="true" />
          Board insights
        </span>
        <ChevronDown className="board-insights-chevron" size={16} aria-hidden="true" />
      </summary>
      <CommandStatusRail {...rail} />
    </details>
  );
}

/** Keeps the whole job, because a compared role can leave the loaded page. */
function useComparison() {
  const [jobs, setJobs] = useState<BoardListing[]>([]);
  const jobIds = new Set(jobs.map((job) => job.id));

  function change(action: ComparisonAction, candidates = jobs) {
    const nextIds = updateComparisonSelection(jobIds, action);
    setJobs(candidates.filter((job) => nextIds.has(job.id)));
  }

  return {
    clear: () => change({ type: "clear" }),
    jobIds,
    jobs,
    remove: (jobId: string) => change({ type: "remove", jobId }),
    toggle: (job: BoardListing) => change({ type: "toggle", jobId: job.id }, [...jobs, job])
  };
}
