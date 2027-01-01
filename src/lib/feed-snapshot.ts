import { z } from "zod";

import type { JobsFeed } from "@/types/job";

const feedEnvelope = z.object({ updatedAt: z.string(), jobs: z.array(z.unknown()) });

/**
 * Our own refresh job writes and validates every snapshot. Rejecting a whole one over one field would
 * leave the old one up, so only the envelope is checked here and the listings are trusted.
 */
export const feedSnapshot = z.custom<JobsFeed>((value) => feedEnvelope.safeParse(value).success);

export function parsePublishedJobsFeed(body: string): JobsFeed | undefined {
  try {
    return feedSnapshot.safeParse(JSON.parse(body)).data;
  } catch {
    return undefined;
  }
}
