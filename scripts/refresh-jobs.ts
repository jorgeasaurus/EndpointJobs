import { resolve } from "node:path";

import { writeFeed } from "./job-refresh/feed-safety";
import { enrichVisaSponsorshipWithJev } from "./job-refresh/jev-sponsorship";
import { limitFeedJobs, selectFeedJobs } from "./job-refresh/job-selection";
import { resolveJobMapLocation } from "./job-refresh/map-location";
import type { ProviderAdapter } from "./job-refresh/provider";
import { OracleHcmIncompleteSnapshotError } from "./job-refresh/providers/oracle-hcm";
import { WorkdayIncompleteSnapshotError } from "./job-refresh/providers/workday";
import { providerUrl, selectProviders, type ProviderId } from "./job-refresh/registry";
import { mergeRetainedSerpApiJobs } from "./job-refresh/retained-jobs";
import {
  readPreviousFeedJobs,
  readPreviousFeedSourceJobs,
  resolveRetentionFeedPath
} from "./job-refresh/retention-snapshot";
import { extractSalaryFromText, formatProviderError, getPositiveInteger } from "./job-refresh/shared";

import { isExcludedJobSourceUrl, isSourceFreshnessExpired, normalizeJobSourceUrl } from "../src/lib/job-exclusions";
import { withResolvedWorkplace } from "../src/lib/workplace";
import type { Job, JobsFeed } from "../src/types/job";

type Provider = ProviderAdapter<ProviderId>;
type ProviderRun = { provider: Provider; jobs: Job[] };

const { env } = process;
const outputPath = resolve(env.JOB_OUTPUT_PATH ?? "src/data/jobs.json");

async function main() {
  const providers = selectProviders(env);
  const fetchedAt = new Date();
  const excludedSourceUrls = (env.JOB_EXCLUDED_SOURCE_URLS ?? "")
    .split(",")
    .map(normalizeJobSourceUrl)
    .filter((url) => url !== undefined);
  const previousFeedPath = await resolveRetentionFeedPath(outputPath);
  const isSelected = (id: ProviderId) => providers.some((provider) => provider.id === id);
  const previousSerpApiJobs = isSelected("serpapi") ? await readPreviousFeedJobs(previousFeedPath) : [];

  const runs = await runProviders(providers, fetchedAt, previousFeedPath);
  const reservedJobIds = new Set(
    runs.filter(({ provider }) => provider.reserveFeedSlots).flatMap(({ jobs }) => jobs.map((job) => job.id))
  );
  const fetchedJobs = runs.flatMap(({ jobs }) => jobs);
  const candidates = mergeRetainedSerpApiJobs(fetchedJobs, previousSerpApiJobs, fetchedAt);
  const current = candidates.filter((job) =>
    !isExcludedJobSourceUrl(job.sourceUrl, excludedSourceUrls)
    && !isSourceFreshnessExpired(job, fetchedAt)
    && Date.parse(job.staleAfter) >= fetchedAt.getTime());
  const selected = limitFeedJobs(
    selectFeedJobs(current, reservedJobIds),
    getPositiveInteger(env.JOB_MAX_RESULTS, 1000),
    reservedJobIds
  );
  const jev = await enrichVisaSponsorshipWithJev(selected);
  const jobs = jev.jobs.map(withExtractedSalary).map(withMapLocation).map(withResolvedWorkplace);

  if (jev.attempted > 0 || jev.skipped > 0) {
    console.log(
      `JEV sponsorship classification: ${jev.classified}/${jev.attempted} accepted, `
        + `${jev.failed} failed, ${jev.skipped} skipped by request cap`
    );
  }
  const retainedJobIds = new Set(candidates.slice(fetchedJobs.length).map((job) => job.id));
  const retainedCount = jobs.filter((job) => retainedJobIds.has(job.id)).length;
  if (retainedCount > 0) console.log(`Retained ${retainedCount} recent SerpAPI jobs from the previous feed`);

  const wasWritten = await writeFeed(
    { updatedAt: fetchedAt.toISOString(), source: describeFeedSource(runs), jobs },
    { path: outputPath, allowEmpty: env.JOB_ALLOW_EMPTY === "true", excludedSourceUrls }
  );
  console.log(wasWritten
    ? `Wrote ${jobs.length} endpoint jobs from ${runs.length} provider(s) to ${outputPath}`
    : "No endpoint jobs matched the configured provider feeds; leaving src/data/jobs.json unchanged.");
}

async function runProviders(providers: Provider[], fetchedAt: Date, previousFeedPath: string) {
  const runs: ProviderRun[] = [];

  for (const provider of providers) {
    const url = providerUrl(provider, env, providers.length === 1);
    const previousJobs = provider.id === "workday"
      ? await readPreviousFeedSourceJobs(previousFeedPath, "Workday")
      : undefined;

    try {
      const jobs = await provider.fetchJobs({ url, fetchedAt, previousJobs });
      runs.push({ provider, jobs: jobs.filter((job) => job !== null) });
      console.log(`Fetched ${jobs.length} raw jobs from ${provider.displayName}`);
    } catch (error) {
      // Publishing without a strict company's jobs would look like the company closed them.
      if (error instanceof WorkdayIncompleteSnapshotError || error instanceof OracleHcmIncompleteSnapshotError) {
        throw error;
      }
      console.warn(`Skipping ${provider.id}: ${formatProviderError(error)}`);
    }
  }

  if (runs.length === 0) throw new Error("All configured job providers failed");
  return runs;
}

function describeFeedSource(runs: ProviderRun[]): JobsFeed["source"] {
  const name = runs.map(({ provider }) => provider.displayName).join(" + ");
  const [only, ...others] = runs;
  return only && others.length === 0
    ? { name, url: providerUrl(only.provider, env, true) }
    : { name, url: env.JOB_FEED_SOURCE_URL ?? "https://github.com/jorgeasaurus/EndpointJobs" };
}

function withExtractedSalary(job: Job): Job {
  if (job.salary?.min || job.salary?.max) return job;
  const salary = extractSalaryFromText(`${job.summary} ${job.description ?? ""}`);
  return salary ? { ...job, salary } : job;
}

function withMapLocation(job: Job): Job {
  const mapLocation = job.mapLocation ?? resolveJobMapLocation(job.location);
  return mapLocation ? { ...job, mapLocation } : job;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
