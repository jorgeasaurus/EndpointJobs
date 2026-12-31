"use client";

import { ChevronDown } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useId, useState, useSyncExternalStore } from "react";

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

export function CommandStatusRail({
  activeJobsCount,
  breakdownsOpen = false,
  filters,
  metrics,
  onFilter,
  visibleJobsCount
}: {
  activeJobsCount: number;
  breakdownsOpen?: boolean;
  filters: FilterState;
  metrics: BoardMetrics;
  onFilter: FilterDispatch;
  visibleJobsCount: number;
}) {
  const search = useSyncExternalStore(subscribeToBoardUrl, () => window.location.search, () => "");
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
            <span className="section-kicker">Open roles</span>
            <AnimatedNumber className="slot-number slot-number--hero" value={activeJobsCount} />
            <small>on the board</small>
          </>
        ) : (
          <span>{activeJobsCount} tracked roles</span>
        )}
      </div>

      <div className="status-card">
        <StatusMeters
          {...context}
          figures={[
            { label: "Mapped", value: metrics.mappedJobsCount },
            { label: "Remote / hybrid", value: metrics.remoteJobsCount },
            { label: "Salary shown", value: metrics.salaryJobsCount, stat: { type: "salary" } }
          ]}
        />
        {statusSections(metrics).map(({ figures, title }) => (
          <StatusSection {...context} defaultOpen={breakdownsOpen} figures={figures} key={title} title={title} />
        ))}
      </div>
    </aside>
  );
}

function statusSections(metrics: BoardMetrics): { figures: Figure[]; title: string }[] {
  return [
    {
      title: "Leadership",
      figures: [{ label: "Leadership", value: metrics.leadershipJobsCount, stat: { type: "leadership" } }]
    },
    {
      title: "Seniority",
      figures: seniorityOptions
        .map((seniority): Figure => ({
          label: seniority,
          value: metrics.seniorityCounts[seniority],
          stat: { type: "seniority", seniority }
        }))
        .filter(({ value }) => value > 0)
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

function StatusSection({
  defaultOpen,
  title,
  ...meters
}: FigureContext & { defaultOpen: boolean; figures: Figure[]; title: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  if (meters.figures.length === 0) return null;

  return (
    <section className="status-section">
      <div className="status-section-title">
        <button
          type="button"
          className="status-section-toggle"
          aria-controls={panelId}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span>{title}</span>
          <span className="sr-only"> breakdown</span>
          <ChevronDown
            aria-hidden="true"
            className={open ? "status-section-chevron is-open" : "status-section-chevron"}
            size={16}
          />
        </button>
      </div>
      <div className="status-section-panel" hidden={!open} id={panelId}>
        <StatusMeters {...meters} />
      </div>
    </section>
  );
}

function StatusMeters({ figures, filters, onFilter, search, total }: FigureContext & { figures: Figure[] }) {
  return figures.map(({ label, stat, value }) => {
    const body = (
      <>
        <div>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
        <span className="status-meter-track" aria-hidden="true">
          <span style={{ width: `${boardStatPercent(value, total)}%` }} />
        </span>
      </>
    );
    if (!stat) return <div className="status-meter" key={label}>{body}</div>;

    const { action, active } = readBoardStat(filters, stat);
    return (
      <Link
        aria-current={active ? "true" : undefined}
        aria-label={`${active ? `Remove ${label} filter` : `Filter by ${label}`}, ${value} of ${total} jobs`}
        className="status-meter"
        // Typed routes cannot check a query that is built at run time.
        href={boardStatFilterHref(filters, stat, search) as Route}
        key={label}
        prefetch={false}
        onClick={onPlainClick(() => onFilter(action))}
      >
        {body}
      </Link>
    );
  });
}
