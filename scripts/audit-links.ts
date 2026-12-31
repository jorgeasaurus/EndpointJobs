import { writeFile } from "node:fs/promises";

import { z } from "zod";

import { isActiveJob } from "../src/lib/jobs";
import { getPublishedJobsFeed } from "../src/lib/published-jobs-feed";
import { auditExternal } from "./link-audit/external";
import { auditInternal } from "./link-audit/internal";

const settings = z.object({
  LINK_AUDIT_BASE_URL: z.url().default("https://endpointjobs.dev"),
  LINK_AUDIT_OUTPUT: z.string().default("/tmp/endpointjobs-link-audit.json"),
  LINK_AUDIT_SCOPE: z.enum(["all", "internal", "external"]).default("all")
}).parse(process.env);
const { LINK_AUDIT_BASE_URL: base, LINK_AUDIT_OUTPUT: output, LINK_AUDIT_SCOPE: scope } = settings;

const startedAt = new Date();
// Without credentials this is the committed snapshot.
const feed = await getPublishedJobsFeed({});
const jobs = feed.jobs.filter((job) => isActiveJob(job, startedAt));
const internal = scope === "external" ? undefined : await auditInternal(base);
const external = scope === "internal" ? undefined : await auditExternal(jobs, internal?.externalNavigation);
const summary = { internal: tally(internal?.results), external: tally(external) };

const report = {
  startedAt: startedAt.toISOString(),
  completedAt: new Date().toISOString(),
  base,
  feedUpdatedAt: feed.updatedAt,
  activeListings: jobs.length,
  limits: [
    "External HTTP success proves reachability only, not that a vacancy remains open.",
    "Dead means repeated HTTP 404/410 or recognized ATS closed/not-found response; inspect before excluding.",
    "Bot protection, authentication, rate limits, network errors, and unknown ATS payloads remain unverified.",
    "Internal crawl follows rendered HTML anchor URLs, strips fragments, and preserves queries; it does not exercise "
      + "client-only controls."
  ],
  summary,
  internal,
  external
};
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ output, ...summary }));

const hasBrokenPage = internal?.results.some(({ outcome }) => outcome !== "reachable");
const hasDeadListing = external?.some(({ outcome }) => outcome === "dead");
if (hasBrokenPage || hasDeadListing) process.exitCode = 1;

function tally(results?: ReadonlyArray<{ outcome: string }>) {
  if (!results) return undefined;
  const groups = Map.groupBy(results, ({ outcome }) => outcome);
  return Object.fromEntries(Array.from(groups, ([outcome, { length }]) => [outcome, length]));
}
