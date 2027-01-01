import feedData from "@/data/jobs.json";
import { feedSnapshot } from "@/lib/feed-snapshot";

/**
 * The snapshot shipped with the build. The refresh scripts must not import this module: they replace the
 * file, and a bad one would stop them at import.
 */
export const bundledFeed = feedSnapshot.parse(feedData);
