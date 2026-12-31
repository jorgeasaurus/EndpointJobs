import { getActiveBoardFeed } from "@/lib/board-page";
import { bundledFeed } from "@/lib/bundled-feed";
import type { JobsFeed } from "@/types/job";

const hourMs = 3_600_000;

/** Runs `prepare` again only for a new feed snapshot or a new hour, so listing expiry still moves. */
export function memoizeHourly<T>(prepare: (source: JobsFeed, now: Date) => T) {
  let cached: { key: string; source: JobsFeed; value: T } | undefined;
  return (source: JobsFeed, now: Date) => {
    const key = `${source.updatedAt} ${Math.floor(now.getTime() / hourMs)}`;
    if (cached?.source !== source || cached.key !== key) cached = { key, source, value: prepare(source, now) };
    return cached.value;
  };
}

const activeBoardFeed = memoizeHourly((source, now) =>
  getActiveBoardFeed(source, new Date(Math.floor(now.getTime() / hourMs) * hourMs))
);

export function getMemoizedActiveBoardFeed(now = new Date(), source = bundledFeed): JobsFeed {
  return activeBoardFeed(source, now);
}
