import assert from "node:assert/strict";
import test from "node:test";

import { validateFeed } from "../job-refresh/feed-safety";
import { runRefresh } from "./refresh-run";
import { feed, makeJob } from "./shared";

/** A feed file can hold any JSON, so its jobs reach validation without matching their type. */
function validateStoredJob(overrides: Record<string, unknown>) {
  const stored = JSON.stringify({ ...feed, jobs: [{ ...makeJob({ id: "stored" }), ...overrides }] });
  validateFeed(JSON.parse(stored));
}

test("a stored job with unusable coordinates is rejected", () => {
  validateStoredJob({ mapLocation: { label: "Seattle, WA", latitude: 47.6, longitude: -122.3 } });
  validateStoredJob({ mapLocation: null });
  for (const latitude of [null, "47.6", true, [47.6], undefined, 91, -90.1]) {
    assert.throws(
      () => validateStoredJob({ mapLocation: { label: "Seattle, WA", latitude, longitude: 0 } }),
      /Job stored has invalid mapLocation coordinates/
    );
  }
});

test("a stored job without a list of match reasons is rejected by name", () => {
  for (const matchReasons of [undefined, null, [], "x", {}, { length: 1 }]) {
    assert.throws(() => validateStoredJob({ matchReasons }), /^Error: Job stored is missing matchReasons$/);
  }
});

test("a feed with one successful provider names that provider's configured URL", async () => {
  const posting = {
    id: "1",
    position: "Endpoint Engineer",
    company: "Example",
    description: "Manage Windows endpoints with Intune.",
    url: "https://remoteok.com/remote-jobs/1",
    date: new Date().toISOString()
  };
  const legacyUrl = "https://legacy.example/api";
  const responses = { "https://remoteok.com/api": [posting], [legacyUrl]: [posting] };
  const sourceUrl = async (env: Record<string, string>) => (await runRefresh({ env, responses })).feed.source.url;
  assert.deepEqual(
    await Promise.all([
      sourceUrl({ JOB_PROVIDERS: "remoteok,theirstack" }),
      sourceUrl({ JOB_PROVIDERS: "remoteok,theirstack", JOB_API_URL: legacyUrl }),
      sourceUrl({ JOB_PROVIDERS: "remoteok", JOB_API_URL: legacyUrl })
    ]),
    ["https://remoteok.com/api", legacyUrl, legacyUrl]
  );
});
