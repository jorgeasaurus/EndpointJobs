import feedData from "@/data/jobs.json";
import type { JobsFeed } from "@/types/job";

/** The snapshot shipped with the build. A JSON import types every literal as a plain string, hence the assertion. */
export const bundledFeed = feedData as JobsFeed;
