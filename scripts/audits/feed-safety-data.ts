import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateFeed, writeFeed } from "../job-refresh/feed-safety";
import type { Job, JobsFeed } from "../../src/types/job";

type RunAudit = (
  id: string,
  detail: string,
  audit: () => Promise<void> | void
) => Promise<void>;

export async function auditFeedSafetyData(run: RunAudit) {
  await run("FEAT-073", "Feed validation and empty-write protection reject unsafe output", async () => {
    const validJob = makeValidJob();
    validateFeed(makeFeed([validJob]));
    validateFeed(makeFeed([{
      ...validJob,
      id: "seed-job-without-apply-url",
      applyUrl: undefined,
      termsProfile: "seed"
    }]));
    assertThrows(
      () => validateFeed(makeFeed([{ ...validJob, applyUrl: undefined }])),
      "missing applyUrl"
    );

    assertThrows(
      () => validateFeed(makeFeed([validJob, { ...validJob }])),
      "Duplicate job id"
    );
    assertThrows(
      () => validateFeed(makeFeed([{ ...validJob, matchReasons: [] }])),
      "missing matchReasons"
    );
    assertThrows(
      () => validateFeed(makeFeed([{ ...validJob, mapLocation: { label: "Invalid", latitude: Number.NaN, longitude: 0 } }])),
      "invalid mapLocation coordinates"
    );
    assertThrows(
      () => validateFeed(makeFeed([{ ...validJob, mapLocation: { label: "Invalid", latitude: 91, longitude: 181 } }])),
      "invalid mapLocation coordinates"
    );

    const adzunaJob = makeValidJob({
      id: "adzuna-job",
      source: "Adzuna",
      sourceUrl: "https://www.adzuna.com/details/safe",
      applyUrl: "https://www.adzuna.com/details/safe",
      description: "Clipped provider snippet"
    });
    assertThrows(() => validateFeed(makeFeed([adzunaJob])), "stores a snippet as description");
    assertThrows(
      () => validateFeed(makeFeed([{ ...adzunaJob, description: undefined }]), [adzunaJob.sourceUrl]),
      "is still present in feed"
    );

    await auditFeedWrites(validJob);
  });
}

async function auditFeedWrites(validJob: Job) {
  const directory = await mkdtemp(join(tmpdir(), "feed-safety-"));
  const path = join(directory, "nested", "jobs.json");
  const options = { path, allowEmpty: false, excludedSourceUrls: [] };

  try {
    assertEqual(await writeFeed(makeFeed([validJob]), options), true, "non-empty feed should write");
    const written = await readFile(path, "utf8");
    assertEqual(written, `${JSON.stringify(makeFeed([validJob]), null, 2)}\n`, "feed file should hold the feed");

    assertEqual(await writeFeed(makeFeed([]), options), false, "empty feed should be preserved by default");
    const invalidWrite = writeFeed(makeFeed([validJob, validJob]), options);
    assertEqual(
      await invalidWrite.catch((error: Error) => error.message),
      "Duplicate job id in feed: safe-job",
      "invalid feed should be rejected"
    );
    const adzunaJob = makeValidJob({ source: "Adzuna" });
    const excludedWrite = writeFeed(makeFeed([adzunaJob]), { ...options, excludedSourceUrls: [adzunaJob.sourceUrl] });
    assertEqual(
      await excludedWrite.catch((error: Error) => error.message),
      "Excluded job safe-job is still present in feed",
      "configured exclusions should be rejected"
    );
    assertEqual(await readFile(path, "utf8"), written, "a refused write should leave the previous feed");

    assertEqual(
      await writeFeed(makeFeed([]), { ...options, allowEmpty: true }),
      true,
      "explicit empty-feed override should write"
    );
    assertEqual(await readFile(path, "utf8"), `${JSON.stringify(makeFeed([]), null, 2)}\n`, "override should clear the feed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function makeFeed(jobs: Job[]): JobsFeed {
  return {
    updatedAt: "2026-07-11T00:00:00.000Z",
    source: { name: "Audit", url: "https://example.com/feed" },
    jobs
  };
}

function makeValidJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "safe-job",
    title: "Endpoint Engineer",
    company: "Audit Company",
    location: "Remote",
    workplace: "Remote",
    postedAt: "2026-07-10T00:00:00.000Z",
    fetchedAt: "2026-07-11T00:00:00.000Z",
    staleAfter: "2026-08-10T00:00:00.000Z",
    source: "Audit",
    sourceUrl: "https://example.com/job",
    applyUrl: "https://example.com/job",
    attributionLabel: "Audit",
    termsProfile: "public-api",
    summary: "Endpoint engineering role.",
    tags: ["Endpoint"],
    matchReasons: ["Endpoint engineering"],
    tools: ["Intune"],
    platforms: ["Windows"],
    roleFamily: "Endpoint Engineering",
    seniority: "Mid",
    employmentType: "Full-time",
    ...overrides
  };
}

function assertThrows(action: () => void, expectedMessage: string) {
  try {
    action();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes(expectedMessage)) {
      return;
    }
    throw new Error(`expected error containing ${expectedMessage}, got ${message}`);
  }

  throw new Error(`expected error containing ${expectedMessage}`);
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}
