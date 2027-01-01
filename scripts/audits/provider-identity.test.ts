import assert from "node:assert/strict";
import test from "node:test";

import { buildProviderJobId } from "../job-refresh/shared";
import { companyAtsProviders } from "../job-refresh/providers/company-ats";

const longPrefix = "same-prefix-".repeat(12);
const identities = [`${longPrefix}first`, `${longPrefix}second`, "abc-123"];

test("Activate distinguishes long native IDs and preserves short published IDs", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_ACTIVATE_SITES = "example|https://example.com/search|Intune";
  t.mock.method(globalThis, "fetch", async () => Response.json({
    jobsHtml: identities.map((identity) =>
      `<li class="job-item" data-record-key="${identity}"><h3>Intune Endpoint Engineer</h3>`
        + `<a href="https://example.com/jobs/${identity}" class="view-details-link">View</a></li>`).join("")
  }));
  try {
    const provider = companyAtsProviders.find(({ id }) => id === "activate");
    assert.ok(provider);
    const jobs = await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt: new Date("2026-07-15T12:00:00.000Z") });
    assert.equal(jobs.length, 3);
    assert.ok(jobs.every(Boolean));
    assert.equal(new Set(jobs.map((job) => job?.id)).size, 3);
    assert.equal(jobs[2]?.id, "activate-example-abc-123");
  } finally {
    process.env = originalEnv;
  }
});

test("provider IDs preserve only unambiguous lossless short identities", () => {
  assert.equal(buildProviderJobId("activate", "example", "abc-123"), "activate-example-abc-123");
  assert.equal(
    buildProviderJobId("workday", "Booz Allen", "/job/McLean-VA/Engineer_R0254919"),
    "workday-booz-allen--1983c1c8d8"
  );
  const identityPairs = [
    ["A-B", "same-id", "A B", "same-id"],
    ["Example", "same-id", "example", "same-id"],
    ["example", "ABC-123", "example", "abc-123"],
    ["example", " abc-123 ", "example", "abc-123"],
    ["a-b", "c", "a", "b-c"],
    [`${"a".repeat(96)}first`, "same-id", `${"a".repeat(96)}second`, "same-id"],
    ["A-B", `${longPrefix}same`, "A B", `${longPrefix}same`]
  ] as const;
  for (const [accountA, nativeA, accountB, nativeB] of identityPairs) {
    assert.notEqual(
      buildProviderJobId("activate", accountA, nativeA),
      buildProviderJobId("activate", accountB, nativeB),
      `distinct identity tuples: ${JSON.stringify([accountA, nativeA, accountB, nativeB])}`
    );
  }
});

test("hashed fallback IDs cannot collide with readable native IDs", () => {
  const fallback = buildProviderJobId("activate", "example", "ABC-123");
  assert.match(fallback, /^activate-example--[a-f0-9]{10}$/);

  const hash = fallback.slice(fallback.lastIndexOf("--") + 2);
  const collidingNativeId = hash;
  const readableTwin = buildProviderJobId("activate", "example", collidingNativeId);

  assert.equal(readableTwin, `activate-example-${collidingNativeId}`);
  assert.notEqual(fallback, readableTwin);
  assert.notEqual(
    fallback,
    buildProviderJobId("activate", "example", `--${hash}`)
  );
});
