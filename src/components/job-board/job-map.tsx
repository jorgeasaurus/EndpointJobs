"use client";

import dynamic from "next/dynamic";

import { ChevronDown } from "lucide-react";

import type { JobMapRecord } from "@/lib/job-map";

import { JobMapCanvasLoading } from "./job-map-loading";
import type { BoardMap } from "./use-board-results";

const LazyJobMapCanvas = dynamic<{ jobs: readonly JobMapRecord[] }>(
  () => import("./job-map-canvas").then((module) => module.JobMapCanvas),
  {
    loading: () => <JobMapCanvasLoading />,
    ssr: false
  }
);

/** The map only loads while it is expanded, so an idle map is a collapsed one. */
export function JobMap({ map, onExpandedChange }: { map: BoardMap; onExpandedChange: (expanded: boolean) => void }) {
  const expanded = map.status !== "idle";

  return (
    <section
      id="map"
      className={`job-map-section job-map-section--${expanded ? "expanded" : "collapsed"}`}
      aria-label="Mapped job locations"
    >
      <div className="job-map-heading">
        <div className="job-map-heading-actions">
          <button
            aria-controls="job-map-canvas"
            aria-expanded={expanded}
            className="map-toggle-button"
            onClick={() => onExpandedChange(!expanded)}
            type="button"
          >
            {expanded ? "Hide map" : "Show map"}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <JobMapBody map={map} />
    </section>
  );
}

function JobMapBody({ map }: { map: BoardMap }) {
  switch (map.status) {
    case "idle":
      return null;
    case "loading":
      return <JobMapCanvasLoading />;
    case "error":
      return (
        <p className="map-load-error" role="alert">
          Map data did not load.{" "}
          <button type="button" onClick={map.retry}>
            Try again
          </button>
        </p>
      );
    case "ready":
      return <LazyJobMapCanvas jobs={map.jobs} />;
  }
}
