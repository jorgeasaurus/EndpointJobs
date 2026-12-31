import feedData from "@/data/jobs.json";
import { getActiveBoardFeed } from "@/lib/board-page";
import type { JobsFeed } from "@/types/job";

const hourMs = 3_600_000;

let cached: { feed: JobsFeed; hour: number; source: JobsFeed } | undefined;

/**
 * Prepares the active feed once per isolate. A new feed snapshot or a new hour
 * prepares it again, so listing expiry still moves.
 */
export function getMemoizedActiveBoardFeed(now = new Date(), source: JobsFeed = feedData as JobsFeed): JobsFeed {
  const hour = Math.floor(now.getTime() / hourMs);
  if (cached?.source !== source || cached.hour !== hour) {
    cached = { feed: getActiveBoardFeed(source, new Date(hour * hourMs)), hour, source };
  }
  return cached.feed;
}
