import { isLeadershipJob } from "@/lib/job-filters";
import { getEndpointToolLabel } from "@/lib/job-taxonomy";
import { matchingMetroAreas, type MetroAreaFilter } from "@/lib/metro-areas";
import { hasListedSalary } from "@/lib/shown-salary";
import { getJobWorkplace } from "@/lib/workplace";
import type { EndpointTool, Job, Seniority } from "@/types/job";

export { boardStatPercent } from "@/lib/board-stat-percent";

const topLocationLimit = 5;

export type BoardLocationStat = { metroArea: MetroAreaFilter; count: number };
export type BoardToolStat = { tool: EndpointTool; count: number };

export type BoardStats = {
  mappedJobsCount: number;
  remoteJobsCount: number;
  salaryJobsCount: number;
  leadershipJobsCount: number;
  seniorityCounts: Record<Seniority, number>;
  topLocations: BoardLocationStat[];
  toolCounts: BoardToolStat[];
};

export function measureBoardStats(jobs: readonly Job[]): BoardStats {
  const count = (matches: (job: Job) => unknown) => jobs.filter(matches).length;
  const seniorityCounts = { Associate: 0, Mid: 0, Senior: 0, Staff: 0, Lead: 0, Manager: 0 };
  for (const job of jobs) seniorityCounts[job.seniority] += 1;

  return {
    mappedJobsCount: count((job) => job.mapLocation),
    remoteJobsCount: count((job) => ["Remote", "Hybrid"].includes(getJobWorkplace(job))),
    salaryJobsCount: count(hasListedSalary),
    leadershipJobsCount: count(isLeadershipJob),
    seniorityCounts,
    topLocations: rankByCount(jobs.flatMap(matchingMetroAreas), (metroArea) => metroArea)
      .map(([metroArea, count]) => ({ metroArea, count }))
      .slice(0, topLocationLimit),
    toolCounts: rankByCount(jobs.flatMap((job) => [...new Set(job.tools)]), getEndpointToolLabel)
      .map(([tool, count]) => ({ tool, count }))
  };
}

/** Counts equal values, then sorts by count and label. */
function rankByCount<T>(values: readonly T[], label: (value: T) => string) {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(([left, leftCount], [right, rightCount]) => (
    rightCount - leftCount || label(left).localeCompare(label(right), "en")
  ));
}
