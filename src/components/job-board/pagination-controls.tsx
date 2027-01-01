import { ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment } from "react";

import type { BoardResults } from "./results-panel";

export function PaginationControls({
  onPageChange,
  results: { currentPage, pageEnd, pageStart, totalJobs, totalPages }
}: {
  onPageChange: (page: number) => void;
  results: BoardResults;
}) {
  if (totalPages <= 1) return null;
  const pages = visiblePages(currentPage, totalPages);

  return (
    <nav className="pagination-bar" aria-label="Job result pages">
      <p className="pagination-summary">
        Showing {pageStart}-{pageEnd} of {totalJobs}
      </p>
      <div className="pagination-controls">
        <button
          aria-label="Go to previous job page"
          className="pagination-button pagination-button--icon"
          disabled={currentPage === 1}
          onClick={() => onPageChange(currentPage - 1)}
          title="Previous page"
          type="button"
        >
          <ChevronLeft size={17} aria-hidden="true" />
        </button>
        <div className="pagination-pages">
          {pages.map((page, index) => (
            <Fragment key={page}>
              {page - (pages[index - 1] ?? 0) > 1 ? (
                <span aria-hidden="true" className="pagination-ellipsis">
                  ...
                </span>
              ) : null}
              <button
                aria-current={page === currentPage ? "page" : undefined}
                aria-label={`Go to job page ${page}`}
                className={page === currentPage ? "pagination-button is-active" : "pagination-button"}
                onClick={() => onPageChange(page)}
                title={`Page ${page}`}
                type="button"
              >
                {page}
              </button>
            </Fragment>
          ))}
        </div>
        <button
          aria-label="Go to next job page"
          className="pagination-button pagination-button--icon"
          disabled={currentPage === totalPages}
          onClick={() => onPageChange(currentPage + 1)}
          title="Next page"
          type="button"
        >
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

/** The first and last page, the current page's neighbours, and three pages at whichever end is near. */
function visiblePages(currentPage: number, totalPages: number) {
  const nearStart = currentPage <= 3 ? [2, 3] : [];
  const nearEnd = currentPage >= totalPages - 2 ? [totalPages - 2, totalPages - 1] : [];
  const pages = new Set([1, ...nearStart, currentPage - 1, currentPage, currentPage + 1, ...nearEnd, totalPages]);
  return [...pages].filter((page) => page >= 1 && page <= totalPages).sort((first, second) => first - second);
}
