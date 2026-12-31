import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { z } from "zod";

import { bundledFeed } from "@/lib/bundled-feed";
import {
  jobsFeedCacheTag,
  jobsFeedMemoryTtlMs,
  jobsFeedRetryBackoffMs,
  jobsFeedReadUrl,
  jobsFeedRevalidateSeconds,
  jobsFeedSnapshotUrl,
  jobsFeedVersionUrl
} from "@/lib/jobs-feed-config";
import type { JobsFeed } from "@/types/job";

const maximumFeedBytes = 20_000_000;

type FeedResponse = { body: string; etag: string | null; status: number };
type RemoteFeed = { etag: string; remote: JobsFeed };
/** `feed` is what readers get: the remote feed, or the bundled one while that is newer. */
type Snapshot = RemoteFeed & { feed: JobsFeed; freshUntil: number };

/**
 * What this process knows about the remote feed. A failed read keeps the last good snapshot.
 * It also remembers the version that failed, so only a different one skips the retry delay.
 */
type FeedState =
  | { status: "unread"; snapshot?: undefined }
  | { status: "read"; snapshot: Snapshot }
  | { status: "failed"; snapshot?: Snapshot; retryAt: number; blockedVersion?: string };

type FeedSource = {
  transport: (url: string, headers: Record<string, string>) => Promise<FeedResponse>;
  now: () => number;
  sharedVersion: (feedUrl: string) => Promise<string | undefined>;
};

export type FeedEnv = {
  BLOB_READ_WRITE_TOKEN?: string;
  JOBS_FEED_MEMORY_MS?: string;
  JOBS_FEED_URL?: string;
};

let source = feedSource(requestFeed);
let state: FeedState = { status: "unread" };
/** Separate from `state`: a read can be in flight in every status. */
let flight: { key: string; promise: Promise<JobsFeed> } | undefined;

function feedSource(
  transport: FeedSource["transport"],
  { now = () => Date.now(), sharedVersion = readTaggedSnapshotVersion }: Partial<Omit<FeedSource, "transport">> = {}
): FeedSource {
  return { transport, now, sharedVersion };
}

export function resetPublishedJobsFeedForTests(
  transport = requestFeed,
  options?: Partial<Omit<FeedSource, "transport">>
) {
  source = feedSource(transport, options);
  state = { status: "unread" };
  flight = undefined;
}

/** Bundled snapshot, or the blob feed when publish credentials are configured. */
export async function getPublishedJobsFeed(env: FeedEnv = currentFeedEnv()): Promise<JobsFeed> {
  const url = jobsFeedReadUrl(env);
  if (!url) return bundledFeed;

  const now = source.now();
  const version = await valueOrLog("Jobs feed version could not be read. Using the last cached snapshot.", () => (
    source.sharedVersion(url)
  ));
  const isNewVersion = snapshotTime(version) > snapshotTime(state.snapshot?.remote.updatedAt);
  if (now < nextReadAt(state, isNewVersion ? version : undefined)) return currentFeed();

  const etag = isNewVersion ? undefined : state.snapshot?.etag;
  const key = [url, version, isNewVersion].join(" ");
  return joinFlight(key, () => refreshPublishedFeed({ url, env, now, version, etag }));
}

/** Concurrent readers of the same version share one request. */
async function joinFlight(key: string, read: () => Promise<JobsFeed>) {
  if (flight?.key === key) return flight.promise;
  const promise = read();
  flight = { key, promise };
  try {
    return await promise;
  } finally {
    if (flight?.promise === promise) flight = undefined;
  }
}

/** When the remote feed may be read again. A new version is read at once, unless reading it just failed. */
function nextReadAt(current: FeedState, newVersion: string | undefined) {
  switch (current.status) {
    case "unread":
      return Number.NEGATIVE_INFINITY;
    case "read":
      return newVersion ? Number.NEGATIVE_INFINITY : current.snapshot.freshUntil;
    case "failed":
      if (newVersion && newVersion !== current.blockedVersion) return Number.NEGATIVE_INFINITY;
      return Math.max(current.retryAt, current.snapshot?.freshUntil ?? Number.NEGATIVE_INFINITY);
  }
}

/**
 * The published feed, or an error when a feed is configured but this instance never read it.
 * For crawler output, where a failed request is safer than the old bundled snapshot.
 */
export async function requirePublishedJobsFeed(env: FeedEnv = currentFeedEnv()): Promise<JobsFeed> {
  const feed = await getPublishedJobsFeed(env);
  if (jobsFeedReadUrl(env) && !state.snapshot) throw new Error("Published jobs feed is not readable");
  return feed;
}

type FeedRead = { url: string; env: FeedEnv; now: number; version: string | undefined; etag: string | undefined };

async function refreshPublishedFeed({ url, env, now, version, etag }: FeedRead) {
  const loaded = await valueOrLog("Published jobs feed could not be read. Using the last good snapshot.", () => (
    readRemoteFeed(url, version, etag)
  ));
  if (loaded) return rememberFeed(loaded, now + memoryTtlMs(env));

  state = {
    status: "failed",
    snapshot: state.snapshot,
    retryAt: now + jobsFeedRetryBackoffMs,
    blockedVersion: version || (state.status === "failed" ? state.blockedVersion : undefined)
  };
  return currentFeed();
}

/**
 * Read the published snapshot, then run `revalidate`.
 * Pages stay cached when the expected snapshot is not readable yet.
 */
export async function revalidatePublishedFeed(
  expectedUpdatedAt: string | undefined,
  revalidate: () => void,
  env: FeedEnv = currentFeedEnv(),
  retries?: { attempts?: number; delayMs?: number }
): Promise<{ revalidated: boolean; updatedAt?: string }> {
  const { snapshot } = state;
  state = { status: "unread" };
  const url = jobsFeedReadUrl(env);
  if (!url) {
    const revalidated = isSnapshotCurrent(bundledFeed, expectedUpdatedAt);
    if (revalidated) revalidate();
    else restoreSnapshot(snapshot);
    return { revalidated, updatedAt: bundledFeed.updatedAt };
  }

  // The feed body is the readiness check. revalidateTag then refills the shared
  // version from the newer of the pointer and this timestamp, including custom
  // feed URLs, so warm instances bypass their in-memory snapshot.
  const loaded = await waitForSnapshot(url, expectedUpdatedAt, retries);
  if (!loaded) {
    restoreSnapshot(snapshot);
    return { revalidated: false, updatedAt: snapshot?.feed.updatedAt };
  }
  const feed = rememberFeed(loaded, source.now() + memoryTtlMs(env));
  revalidate();
  return { revalidated: true, updatedAt: feed.updatedAt };
}

/** Undoes a failed revalidation. A reader that failed meanwhile keeps its retry delay. */
function restoreSnapshot(snapshot: Snapshot | undefined) {
  if (state.status === "failed") state = { ...state, snapshot };
  else state = snapshot ? { status: "read", snapshot } : { status: "unread" };
}

async function waitForSnapshot(url: string, updatedAt: string | undefined, { attempts = 4, delayMs = 200 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const loaded = await valueOrLog("Published jobs snapshot was not readable for revalidation.", () => (
      readRemoteFeed(url, updatedAt)
    ));
    if (loaded && isSnapshotCurrent(loaded.remote, updatedAt)) return loaded;
    if (attempt < attempts && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return undefined;
}

const feedEnvelope = z.object({ updatedAt: z.string(), jobs: z.array(z.unknown()) });

export function parsePublishedJobsFeed(body: string): JobsFeed | undefined {
  try {
    const value: unknown = JSON.parse(body);
    // Our own refresh job writes the feed. Rejecting a whole snapshot over one field would leave the old
    // one up, so only the envelope is checked: `source` and the listing fields are asserted, not proven.
    return feedEnvelope.safeParse(value).success ? value as JobsFeed : undefined;
  } catch {
    return undefined;
  }
}

export function cachedPublishedJobsFeedUpdatedAt() {
  return state.snapshot?.feed.updatedAt;
}

/** Daily lifetime so this tagged read does not shorten route ISR below 86400. */
export function jobsFeedVersionCacheProfile() {
  return { revalidate: jobsFeedRevalidateSeconds, tags: [jobsFeedCacheTag] };
}

/** Resolve a feed body, and reject when the socket aborts or errors mid-body. */
export function collectFeedResponse(
  response: IncomingMessage,
  destroyRequest: (error: Error) => void
): Promise<FeedResponse> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const fail = (error: Error) => {
      destroyRequest(error);
      reject(error instanceof Error ? error : new Error("Jobs feed response failed"));
    };
    response.on("data", (chunk: Buffer | string) => {
      if (received > maximumFeedBytes) return;
      const bytes = Buffer.from(chunk);
      received += bytes.length;
      if (received > maximumFeedBytes) fail(new Error("Jobs feed is larger than 20MB"));
      else chunks.push(bytes);
    });
    response.on("error", fail);
    response.on("aborted", () => fail(new Error("Jobs feed response aborted")));
    response.on("end", () => {
      const { etag } = response.headers;
      if (response.aborted || response.complete === false) reject(new Error("Jobs feed response aborted"));
      resolve({
        status: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
        etag: typeof etag === "string" ? etag : null
      });
    });
  });
}

/** The remote feed, or undefined while nothing is published there. */
async function readRemoteFeed(
  feedUrl: string,
  version: string | undefined,
  etag?: string
): Promise<RemoteFeed | undefined> {
  const url = version ? jobsFeedSnapshotUrl(feedUrl, version) : feedUrl;
  const response = await source.transport(url, {
    "accept-encoding": "identity",
    ...(etag && { "if-none-match": etag })
  });
  if (response.status === 304 && state.snapshot) return state.snapshot;
  if (response.status === 404) return undefined;
  if (response.status !== 200) throw new Error(`Jobs feed request failed with status ${response.status}`);

  const remote = parsePublishedJobsFeed(response.body);
  if (!remote) throw new Error("Jobs feed payload is not a jobs snapshot");
  return { etag: response.etag ?? remote.updatedAt, remote };
}

// Tagged with jobs-feed so revalidateTag drops the version on every instance.
// The value is the newer of the pointer and the feed body, including custom
// feed URLs that have no pointer. A newer value bypasses process-local memory.
async function readTaggedSnapshotVersion(feedUrl: string): Promise<string | undefined> {
  if (!process.env.NEXT_RUNTIME) return undefined;
  const { unstable_cache } = await import("next/cache");
  const readVersion = unstable_cache(
    async () => {
      const pointer = await valueOrLog("Published jobs feed version could not be read.", () => (
        readVersionPointer(feedUrl)
      ));
      const loaded = await valueOrLog("Published jobs feed timestamp could not be read.", () => (
        readRemoteFeed(feedUrl, `validated-${source.now()}`)
      ));
      return selectSharedSnapshotVersion(pointer, loaded?.remote.updatedAt) ?? "";
    },
    ["jobs-feed-version", feedUrl],
    jobsFeedVersionCacheProfile()
  );
  return await readVersion() || undefined;
}

/** Prefer the feed timestamp when the version pointer is missing or older. */
export function selectSharedSnapshotVersion(pointer: string | undefined, feedUpdatedAt: string | undefined) {
  if (!pointer || !feedUpdatedAt) return pointer || feedUpdatedAt;
  return snapshotTime(feedUpdatedAt) >= snapshotTime(pointer) ? feedUpdatedAt : pointer;
}

async function readVersionPointer(feedUrl: string): Promise<string | undefined> {
  const versionUrl = jobsFeedVersionUrl(feedUrl);
  if (!versionUrl) return undefined;
  const probe = new URL(versionUrl);
  probe.searchParams.set("t", String(source.now()));
  const response = await source.transport(probe.toString(), {
    accept: "text/plain",
    "accept-encoding": "identity",
    "cache-control": "no-cache"
  });
  const version = response.body.trim();
  return response.status === 200 && Number.isFinite(Date.parse(version)) ? version : undefined;
}

async function valueOrLog<T>(message: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    console.error(message, error);
    return undefined;
  }
}

function currentFeedEnv(): FeedEnv {
  const { BLOB_READ_WRITE_TOKEN, JOBS_FEED_URL, JOBS_FEED_MEMORY_MS } = process.env;
  return { BLOB_READ_WRITE_TOKEN, JOBS_FEED_URL, JOBS_FEED_MEMORY_MS };
}

function memoryTtlMs(env: FeedEnv) {
  const configured = Number(env.JOBS_FEED_MEMORY_MS);
  return Number.isFinite(configured) && configured >= 0 ? configured : jobsFeedMemoryTtlMs;
}

function rememberFeed({ etag, remote }: RemoteFeed, freshUntil: number) {
  const isOlder = snapshotTime(remote.updatedAt) < snapshotTime(state.snapshot?.remote.updatedAt);
  if (isOlder && state.snapshot) {
    state.snapshot = { ...state.snapshot, freshUntil };
  } else {
    const feed = isSnapshotCurrent(remote, bundledFeed.updatedAt) ? remote : bundledFeed;
    state = { status: "read", snapshot: { etag, remote, feed, freshUntil } };
  }
  return currentFeed();
}

function currentFeed() {
  return state.snapshot?.feed ?? bundledFeed;
}

function isSnapshotCurrent(feed: JobsFeed, expectedUpdatedAt: string | undefined) {
  return snapshotTime(feed.updatedAt) >= snapshotTime(expectedUpdatedAt);
}

/** An unknown or unreadable time is older than every known one. */
function snapshotTime(value: string | undefined) {
  const time = Date.parse(value ?? "");
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function requestFeed(url: string, headers: Record<string, string>): Promise<FeedResponse> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const open = target.protocol === "http:" ? httpRequest : httpsRequest;
    const request = open(target, { headers }, (response) => {
      collectFeedResponse(response, (error) => request.destroy(error)).then(resolve, reject);
    });
    request.setTimeout(15_000, () => {
      request.destroy(new Error("Jobs feed request timed out"));
    });
    request.on("error", reject);
    request.end();
  });
}
