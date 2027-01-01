import { custom } from "zod/mini";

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

const boardPage = custom<BoardPage>((value) => {
  const page = fieldsOf(value);
  return page !== undefined
    && counts.every((count) => typeof page[count] === "number")
    && typeof page.updatedAt === "string"
    && fieldsOf(page.workplaceCounts) !== undefined
    && isMetrics(page.metrics)
    && isListings(page.jobs);
});

const boardMap = custom<{ jobs: BoardMapJob[] }>((value) => isListings(fieldsOf(value)?.jobs));

// Both throw on a payload that is not theirs, and the board answers that with its retry alert.
export const readBoardPage = (value: unknown) => boardPage.parse(value);
export const readBoardMap = (value: unknown) => boardMap.parse(value);
