import { appendFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

import { put } from "@vercel/blob";
import { z } from "zod";

import {
  defaultJobsFeedRevalidateUrl,
  jobsFeedPathname,
  jobsFeedSnapshotUrl,
  jobsFeedVersionPathname,
  jobsFeedVersionUrl
} from "../src/lib/jobs-feed-config";
import { parsePublishedJobsFeed } from "../src/lib/published-jobs-feed";

/** `updatedAt` is undefined when the file does not name a date. It is still published. */
type Snapshot = { feedUrl: string; updatedAt: string | undefined };

const feedSchema = z.object({ updatedAt: z.string().trim().min(1) });
const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();

const snapshot = await uploadFeed();
// Written before the slower follow-up steps: the workflow commits jobs.json only when this is false.
setOutput("published", String(snapshot !== undefined));
if (snapshot) {
  const { feedUrl, updatedAt } = snapshot;
  if (updatedAt) {
    await publishVersion(feedUrl, updatedAt);
    await waitForUpdate(feedUrl, updatedAt, (body) => parsePublishedJobsFeed(body)?.updatedAt);
  }
  await revalidateSite(updatedAt);
}

async function uploadFeed(): Promise<Snapshot | undefined> {
  if (!token) {
    console.log("BLOB_READ_WRITE_TOKEN is unset. The workflow will commit jobs.json instead.");
    return undefined;
  }
  try {
    const body = await readFile("src/data/jobs.json");
    const { url } = await upload(jobsFeedPathname, body, "application/json");
    console.log(`Published jobs feed to ${url}`);
    return { feedUrl: url, updatedAt: readUpdatedAt(body.toString("utf8")) };
  } catch (error) {
    console.error("Blob publish failed. The workflow will commit jobs.json instead.", error);
    return undefined;
  }
}

function readUpdatedAt(body: string) {
  try {
    return feedSchema.parse(JSON.parse(body)).updatedAt;
  } catch {
    return undefined;
  }
}

async function publishVersion(feedUrl: string, updatedAt: string) {
  const versionUrl = jobsFeedVersionUrl(feedUrl);
  if (!versionUrl) return;
  try {
    await upload(jobsFeedVersionPathname, updatedAt, "text/plain");
    await waitForUpdate(versionUrl, updatedAt, (body) => body.trim());
  } catch (error) {
    console.error("Jobs feed version pointer was not updated. Revalidation will wait on the feed snapshot.", error);
  }
}

async function revalidateSite(updatedAt?: string) {
  const secret = process.env.REVALIDATE_SECRET?.trim();
  if (!secret) {
    console.warn("REVALIDATE_SECRET is unset. Pages keep the previous HTML until the daily revalidate backstop.");
    return;
  }
  const url = process.env.REVALIDATE_URL?.trim() || defaultJobsFeedRevalidateUrl;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ updatedAt })
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}. ${(await response.text()).slice(0, 300)}`);
    console.log(`Revalidated ${url}`);
  } catch (error) {
    console.error(`Revalidate request to ${url} failed.`, error);
  }
}

function upload(pathname: string, body: Buffer | string, contentType: string) {
  return put(pathname, body, {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
    contentType,
    token
  });
}

/** Polls until the CDN serves this snapshot, or a newer one. */
async function waitForUpdate(url: string, updatedAt: string, readDate: (body: string) => string | undefined) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt > 0) await sleep(500);
    try {
      const response = await fetch(jobsFeedSnapshotUrl(url, updatedAt), {
        cache: "no-store",
        headers: { "cache-control": "no-cache" }
      });
      const servedAt = response.ok ? readDate(await response.text()) : undefined;
      if (Date.parse(servedAt ?? "") >= Date.parse(updatedAt)) return;
    } catch (error) {
      console.error(error);
    }
  }
  console.error(`Published jobs feed ${updatedAt} was not readable at ${url}`);
}

function setOutput(name: string, value: string) {
  const line = `${name}=${value}`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
  else console.log(line);
}
