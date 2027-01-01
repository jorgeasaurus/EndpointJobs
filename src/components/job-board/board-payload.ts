import type { BoardMapJob, BoardPage } from "@/lib/board-page";
import { fieldsOf } from "@/lib/json";

// Like the feed snapshot, an answer is checked by its envelope and its listings are trusted. A tab can stay open
// across a deploy that adds a role family, and one odd listing must not cost the visitor the whole page.

const counts = ["page", "pageSize", "total", "totalPages", "trackedJobsCount"];

function isListings(value: unknown) {
  return Array.isArray(value) && value.every((job) => Boolean(fieldsOf(job)?.id));
}

function isMetrics(value: unknown) {
  const metrics = fieldsOf(value);
  return Array.isArray(metrics?.toolCounts)
    && Array.isArray(metrics.topLocations)
    && fieldsOf(metrics.seniorityCounts) !== undefined;
}

function isPage(value: unknown) {
  const page = fieldsOf(value);
  return page !== undefined
    && counts.every((count) => typeof page[count] === "number")
    && typeof page.updatedAt === "string"
    && fieldsOf(page.workplaceCounts) !== undefined
    && isMetrics(page.metrics)
    && isListings(page.jobs);
}

/** Throws on a payload that is not ours, and the board answers that with its retry alert. */
function trust<Payload>(value: unknown, isOurs: boolean) {
  if (!isOurs) throw new TypeError("The board answered with an unexpected payload");
  // zod would add 5 KB of gzipped script to the board to make this same assertion.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  return value as Payload;
}

export const readBoardPage = (value: unknown) => trust<BoardPage>(value, isPage(value));
export const readBoardMap = (value: unknown) => trust<{ jobs: BoardMapJob[] }>(value, isListings(fieldsOf(value)?.jobs));
