import { useState } from "react";

import type { BoardListing } from "@/lib/board-page";

import { updateComparisonSelection, type ComparisonAction } from "./comparison-selection";

/** Keeps each compared job whole, because it can leave the loaded page, and takes its newest details from `listed`. */
export function useComparison(listed: BoardListing[]) {
  const [state, setState] = useState<{ jobs: BoardListing[]; listed: BoardListing[] }>({ jobs: [], listed });

  if (state.listed !== listed) {
    const newest = (job: BoardListing) => listed.find(({ id }) => id === job.id) ?? job;
    setState({ jobs: state.jobs.map(newest), listed });
  }

  function change(action: ComparisonAction, added: BoardListing[] = []) {
    setState((current) => {
      const ids = updateComparisonSelection(new Set(current.jobs.map(({ id }) => id)), action);
      return { ...current, jobs: [...current.jobs, ...added].filter(({ id }) => ids.has(id)) };
    });
  }

  return {
    clear: () => change({ type: "clear" }),
    jobIds: new Set(state.jobs.map(({ id }) => id)),
    jobs: state.jobs,
    remove: (jobId: string) => change({ type: "remove", jobId }),
    toggle: (job: BoardListing) => change({ type: "toggle", jobId: job.id }, [job])
  };
}
