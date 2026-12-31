import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { serpApiJobSourceName } from "../../src/lib/job-sources";
import { jobsFeedReadUrl } from "../../src/lib/jobs-feed-config";
import { parsePublishedJobsFeed } from "../../src/lib/published-jobs-feed";
import type { Job } from "../../src/types/job";
import { getValidatedPreviousSourceJobs } from "./retained-jobs";
import { formatProviderError } from "./shared";

type RetentionLoadResult = { status: "skipped" | "missing" | "loaded" | "failed"; detail: string };

type RetentionEnv = Record<string, string | undefined>;

/**
 * Use the downloaded blob when it is current, and the committed file when that
 * commit is newer. A failed blob upload can leave an older public object behind.
 */
export async function resolveRetentionFeedPath(outputPath: string, env: RetentionEnv = process.env) {
  const downloadPath = env.JOB_PREVIOUS_FEED_PATH?.trim();
  if (!downloadPath) return outputPath;

  const downloadedAt = await readUpdatedAt(downloadPath);
  if (downloadedAt === undefined) return outputPath;
  const committedAt = await readUpdatedAt(outputPath);
  if (committedAt === undefined || committedAt <= downloadedAt) return downloadPath;
  console.log("Committed jobs feed is newer than the published blob. Retention will use the committed snapshot.");
  return outputPath;
}

async function readUpdatedAt(path: string) {
  const updatedAt = Date.parse((await readFeed(path))?.updatedAt ?? "");
  return Number.isNaN(updatedAt) ? undefined : updatedAt;
}

async function readFeed(path: string) {
  try {
    return parsePublishedJobsFeed(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

export async function readPreviousFeedJobs(path: string): Promise<Job[]> {
  return await readPreviousFeedSourceJobs(path, serpApiJobSourceName) ?? [];
}

/**
 * Jobs from one source in the previous feed, or undefined when that feed is
 * missing or invalid. Callers that fall back to these jobs must treat
 * undefined as "nothing to fall back on", not as "the source had no jobs".
 */
export async function readPreviousFeedSourceJobs(path: string, source: string): Promise<Job[] | undefined> {
  try {
    const feed = await readFeed(path);
    if (feed) return getValidatedPreviousSourceJobs(feed, source);
    console.warn(`No previous ${source} jobs are available because ${path} is missing or not a jobs feed`);
  } catch (error) {
    console.warn(`No previous ${source} jobs are available because ${path} is invalid: ${formatProviderError(error)}`);
  }
  return undefined;
}

const fallback = "Retention will use the committed snapshot.";

export async function loadPublishedRetentionSnapshot(
  { env = process.env, read = readPublishedSnapshot }: { env?: RetentionEnv; read?: typeof readPublishedSnapshot } = {}
): Promise<RetentionLoadResult> {
  const destination = env.JOB_PREVIOUS_FEED_PATH?.trim();
  if (!destination) return { status: "skipped", detail: `JOB_PREVIOUS_FEED_PATH is unset. ${fallback}` };
  const url = jobsFeedReadUrl(env);
  if (!url) return { status: "skipped", detail: `No published jobs feed is configured. ${fallback}` };
  try {
    return await saveSnapshot(await read(url), destination);
  } catch (error) {
    const reason = formatProviderError(error);
    return { status: "failed", detail: `Could not load the published jobs feed: ${reason}. ${fallback}` };
  }
}

async function saveSnapshot(
  { status, body }: { status: number; body: string },
  destination: string
): Promise<RetentionLoadResult> {
  if (status === 404) return { status: "missing", detail: `The blob store has no jobs feed yet. ${fallback}` };
  if (status !== 200) throw new Error(`the request returned status ${status}`);
  if (!parsePublishedJobsFeed(body)) throw new Error("the payload is not a jobs snapshot");
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, body, "utf8");
  return { status: "loaded", detail: `Loaded the published jobs feed into ${destination} for retention.` };
}

async function readPublishedSnapshot(url: string) {
  const response = await fetch(url, {
    headers: { accept: "application/json", "accept-encoding": "identity", "cache-control": "no-cache" },
    signal: AbortSignal.timeout(15_000)
  });
  return { status: response.status, body: await response.text() };
}
