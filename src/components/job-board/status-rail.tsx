"use client";

import Link from "next/link";
import { useId, useState, useSyncExternalStore, type ReactNode } from "react";

import type { BoardMetrics } from "@/lib/board-page";
import { boardStatPercent } from "@/lib/board-stat-percent";
import { getEndpointToolLabel, seniorityOptions } from "@/lib/job-taxonomy";

import { AnimatedNumber } from "./animated-number";
import type { FilterDispatch, FilterState } from "./filter-model";
import { onPlainClick } from "./link-click";
import { boardStatFilterHref, readBoardStat, type BoardStatFilter } from "./status-rail-links";
import { subscribeToBoardUrl } from "./use-url-synced-filters";

/** A figure with a `stat` links to the board filtered by it. */
type Figure = { label: string; stat?: BoardStatFilter; value: number };

type FigureContext = { filters: FilterState; onFilter: FilterDispatch; search: string; total: number };

/** Only the tool list can be longer: there are six seniority levels, and the top metros are five. */
const shownRowLimit = 5;

export function CommandStatusRail({
  activeJobsCount,
  filters,
  metrics,
  onFilter,
  visibleJobsCount
}: {
  activeJobsCount: number;
  filters: FilterState;
  metrics: BoardMetrics;
  onFilter: FilterDispatch;
  visibleJobsCount: number;
}) {
  const search = useSyncExternalStore(subscribeToBoardUrl, readSearch, () => "");
  const context = { filters, onFilter, search, total: visibleJobsCount };
  const catalogDiffers = activeJobsCount !== visibleJobsCount;

  return (
    <aside className="command-status" aria-label="Search coverage status">
      <div
        className={catalogDiffers ? "status-total" : "status-total sr-only"}
        aria-label={`${activeJobsCount} tracked roles`}
      >
        {catalogDiffers ? (
          <>
            <AnimatedNumber className="slot-number" value={activeJobsCount} />
            <span>open roles on the board</span>
          </>
        ) : (
          <span>{activeJobsCount} tracked roles</span>
        )}
      </div>

      <div className="status-summary">
        {summaryFigures(metrics).map((figure) => (
          <FigureBox key={figure.label} {...context} className="status-tile" figure={figure}>
            <strong>{figure.value}</strong>
            <span>{figure.label} · {boardStatPercent(figure.value, visibleJobsCount)}%</span>
          </FigureBox>
        ))}
      </div>

      <div className="status-breakdowns">
        {breakdowns(metrics).map((breakdown) => (
          <Breakdown key={breakdown.title} {...context} {...breakdown} />
        ))}
      </div>
    </aside>
  );
}

const readSearch = () => window.location.search;

function summaryFigures(metrics: BoardMetrics): Figure[] {
  return [
    { label: "Mapped", value: metrics.mappedJobsCount },
    { label: "Remote / hybrid", value: metrics.remoteJobsCount },
    { label: "Salary shown", value: metrics.salaryJobsCount, stat: { type: "salary" } },
    { label: "Leadership", value: metrics.leadershipJobsCount, stat: { type: "leadership" } }
  ];
}

/** Each list runs from the largest count to the smallest. */
function breakdowns(metrics: BoardMetrics): { figures: Figure[]; title: string }[] {
  return [
    {
      title: "Seniority",
      figures: seniorityOptions
        .map((seniority): Figure => ({
          label: seniority,
          value: metrics.seniorityCounts[seniority],
          stat: { type: "seniority", seniority }
        }))
        .filter(({ value }) => value > 0)
        .sort((left, right) => right.value - left.value)
    },
    {
      title: "Top metros",
      figures: metrics.topLocations.map(({ count, metroArea }) => ({
        label: metroArea,
        value: count,
        stat: { type: "metro", metroArea }
      }))
    },
    {
      title: "Jobs per tool",
      figures: metrics.toolCounts.map(({ count, tool }) => ({
        label: getEndpointToolLabel(tool),
        value: count,
        stat: { type: "tool", tool }
      }))
    }
  ];
}

function Breakdown({ figures, title, ...context }: FigureContext & { figures: Figure[]; title: string }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const [largest] = figures;
  if (!largest) return null;

  // A button that would reveal one row takes the place of that row.
  const canExpand = figures.length > shownRowLimit + 1;
  const shownFigures = canExpand && !expanded ? figures.slice(0, shownRowLimit) : figures;

  return (
    <section className="status-breakdown" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className="status-rows" id={`${id}-rows`}>
        {shownFigures.map((figure) => (
          <FigureBox key={figure.label} {...context} className="status-row" figure={figure}>
            <span
              aria-hidden="true"
              className="status-row-fill"
              style={{ width: `${boardStatPercent(figure.value, largest.value)}%` }}
            />
            <span>{figure.label}</span>
            <strong>{figure.value}</strong>
          </FigureBox>
        ))}
      </div>
      {canExpand ? (
        <button
          type="button"
          className="status-more"
          aria-controls={`${id}-rows`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show fewer tools" : `Show ${figures.length - shownRowLimit} more tools`}
        </button>
      ) : null}
    </section>
  );
}

function FigureBox({
  children,
  className,
  figure: { label, stat, value },
  filters,
  onFilter,
  search,
  total
}: FigureContext & { children: ReactNode; className: string; figure: Figure }) {
  if (!stat) return <div className={className}>{children}</div>;

  const { action, active } = readBoardStat(filters, stat);
  return (
    <Link
      aria-current={active ? "true" : undefined}
      aria-label={`${active ? `Remove ${label} filter` : `Filter by ${label}`}, ${value} of ${total} jobs`}
      className={className}
      href={boardStatFilterHref(filters, stat, search)}
      prefetch={false}
      onClick={onPlainClick(() => onFilter(action))}
    >
      {children}
    </Link>
  );
}
