import { $ZodCustom, _custom, parse } from "zod/v4/core";

import type { BoardMapJob, BoardPage } from "@/lib/board-page";
import { fieldsOf } from "@/lib/json";

// Like the feed snapshot, an answer is checked by its envelope and its listings are trusted. A tab can stay open
// across a deploy that adds a role family, and one odd listing must not cost the visitor the whole page.
// `zod/v4/core` adds 5 KB of gzipped script to the board, where `zod/mini` adds 14 KB.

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

const boardPage = _custom<BoardPage, unknown>($ZodCustom, (value) => {
  const page = fieldsOf(value);
  return page !== undefined
    && counts.every((count) => typeof page[count] === "number")
    && typeof page.updatedAt === "string"
    && fieldsOf(page.workplaceCounts) !== undefined
    && isMetrics(page.metrics)
    && isListings(page.jobs);
}, undefined);

const boardMap = _custom<{ jobs: BoardMapJob[] }, unknown>(
  $ZodCustom,
  (value) => isListings(fieldsOf(value)?.jobs),
  undefined
);

// Both throw on a payload that is not theirs, and the board answers that with its retry alert.
export const readBoardPage = (value: unknown) => parse(boardPage, value);
export const readBoardMap = (value: unknown) => parse(boardMap, value);
