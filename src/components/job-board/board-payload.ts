import * as z from "zod/mini";

import type { BoardListing, BoardMapJob, BoardMetrics, BoardPage } from "@/lib/board-page";
import { platformOptions, roleFamilyOptions, seniorityOptions, toolOptions } from "@/lib/jobs";
import { metroAreaOptions } from "@/lib/metro-areas";

/** Skips the entries this build does not know: a deploy can add a tool while a tab stays open. */
function known<Item>(item: z.ZodMiniType<Item>) {
  return z.pipe(
    z.array(z.unknown()),
    z.transform((values) => values.map((value) => item.safeParse(value)).flatMap(({ data }) => data ?? []))
  );
}

const optionalText = z.optional(z.string());
const optionalNumber = z.optional(z.number());

const salary = z.object({
  min: optionalNumber,
  max: optionalNumber,
  currency: z.string(),
  label: z.string(),
  currencySource: z.optional(z.enum(["source", "default"]))
});

const visaSponsorship = z.discriminatedUnion("status", [
  z.object({ status: z.literal("not-stated") }),
  z.object({
    status: z.enum(["available", "case-by-case", "unavailable"]),
    evidence: z.string(),
    sourceUrl: z.string()
  })
]);

const listing: z.ZodMiniType<BoardListing> = z.object({
  applyUrl: optionalText,
  attributionLabel: z.string(),
  company: z.string(),
  employmentType: z.string(),
  fetchedAt: z.string(),
  hasDescription: z.boolean(),
  id: z.string(),
  language: optionalText,
  location: z.string(),
  matchReasons: z.array(z.string()),
  platforms: known(z.enum(platformOptions)),
  postedAt: z.string(),
  postedAtEvidence: optionalText,
  roleFamily: z.enum(roleFamilyOptions),
  salary: z.optional(salary),
  seniority: z.enum(seniorityOptions),
  source: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  title: z.string(),
  tools: known(z.enum(toolOptions)),
  visaSponsorship: z.optional(visaSponsorship),
  workplace: z.enum(["Remote", "Hybrid", "On-site", "Unknown"])
});

const metrics: z.ZodMiniType<BoardMetrics> = z.object({
  mappedJobsCount: z.number(),
  remoteJobsCount: z.number(),
  salaryJobsCount: z.number(),
  leadershipJobsCount: z.number(),
  seniorityCounts: z.record(z.enum(seniorityOptions), z.number()),
  topLocations: known(z.object({ metroArea: z.enum(metroAreaOptions), count: z.number() })),
  toolCounts: known(z.object({ tool: z.enum(toolOptions), count: z.number() }))
});

export const boardPageSchema: z.ZodMiniType<BoardPage> = z.object({
  jobs: z.array(listing),
  metrics,
  page: z.number(),
  pageSize: z.number(),
  total: z.number(),
  totalPages: z.number(),
  trackedJobsCount: z.number(),
  updatedAt: z.string(),
  workplaceCounts: z.object({ Any: z.number(), Remote: z.number(), Hybrid: z.number(), "On-site": z.number() })
});

const mapJob: z.ZodMiniType<BoardMapJob> = z.object({
  applyUrl: optionalText,
  attributionLabel: z.string(),
  company: z.string(),
  id: z.string(),
  mapLocation: z.optional(z.object({ label: z.string(), latitude: z.number(), longitude: z.number() })),
  salary: z.optional(salary),
  title: z.string()
});

export const boardMapSchema: z.ZodMiniType<{ jobs: BoardMapJob[] }> = z.object({ jobs: z.array(mapJob) });
