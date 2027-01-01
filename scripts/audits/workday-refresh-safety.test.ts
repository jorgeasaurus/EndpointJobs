import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

for (const { provider, detailStatus, searchFailure = false, searchTimeout = false, malformedDetail = false, malformedSearch = false } of [
  { provider: "workday", detailStatus: 500 },
  { provider: "workday", detailStatus: 500, searchFailure: true },
  { provider: "workday", detailStatus: 500, searchFailure: true, searchTimeout: true },
  { provider: "workday", detailStatus: 200, malformedDetail: true },
  { provider: "workday", detailStatus: 404 },
  { provider: "oraclehcm", detailStatus: 500 },
  { provider: "oraclehcm", detailStatus: 200, malformedSearch: true },
  { provider: "workday", detailStatus: 200, malformedSearch: true }
]) {
  test(`refresh ${(detailStatus === 500 || malformedDetail || malformedSearch) ? "preserves the previous feed on failed" : "omits closed"} ${provider} ${malformedSearch ? "malformed search" : malformedDetail ? "malformed details" : searchTimeout ? "search timeout" : searchFailure ? "search" : "details"}`, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "endpoint-refresh-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const output = join(directory, "jobs.json");
    const previous = JSON.stringify({ updatedAt: "2026-09-12", source: { name: "Previous" }, jobs: [{ id: "previous-job" }] });
    await writeFile(output, previous);
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      if (${searchTimeout}) AbortSignal.timeout = (milliseconds) => {
        if (!(milliseconds > 0 && milliseconds <= 30000)) throw new Error("Unbounded search timeout");
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException("Search timed out", "TimeoutError")), 5);
        return controller.signal;
      };
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes("boards-api.greenhouse.io")) return Response.json({ jobs: [{
          id: 123, title: "Endpoint Engineer", absolute_url: "https://example.com/jobs/123",
          updated_at: new Date().toISOString(), location: { name: "Chicago, IL" },
          content: "Manage Windows endpoints with Intune."
        }] });
        if (url.includes("example.wd1.myworkdayjobs.com")) {
          if (init?.method === "POST" && ${malformedSearch}) return Response.json({jobPostings: [{}]});
          if (init?.method === "POST" && ${searchTimeout}) {
            if (!init.signal) throw new Error("Missing search signal");
            return new Promise((resolve, reject) => {
              init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
            });
          }
          if (init?.method === "POST" && ${searchFailure}) return new Response(null, { status: 500 });
          if (init?.method === "POST") return Response.json({ jobPostings: [{
            title: "Endpoint Engineer", externalPath: "/job/Chicago/Endpoint_456"
          }], total: 1 });
          if (${malformedDetail}) return Response.json({jobPostingInfo: {title: "Endpoint Engineer", startDate: new Date().toISOString().slice(0,10), location: "Chicago", additionalLocations: {unexpected: true}, jobDescription: "Manage Windows endpoints with Intune."}});
          return new Response(null, { status: ${detailStatus} });
        }
        if (url.includes("fa-etum-saasfaprod1.fa.ocs.oraclecloud.com")) {
          if (url.includes("recruitingCEJobRequisitions?")) return Response.json({
            items: [{ TotalJobsCount: 1, requisitionList: ${malformedSearch} ? [{}] : [{ Id: "41900", Title: "Endpoint Engineer" }] }]
          });
          return new Response(null, { status: ${detailStatus} });
        }
        throw new Error("Unexpected network request: " + url);
      };
      await import("./scripts/refresh-jobs.ts");
    `], {
      cwd: process.cwd(), encoding: "utf8", timeout: 15_000,
      env: {
        ...process.env, JOB_PROVIDERS: `greenhouse,${provider}`, JOB_OUTPUT_PATH: output,
        JOB_ORACLEHCM_API_URL: "https://fa-etum-saasfaprod1.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest",
        JOB_GREENHOUSE_BOARDS: "test", JOB_GREENHOUSE_API_URL: "https://boards-api.greenhouse.io/v1/boards",
        JOB_WORKDAY_SITES: "Example|https://example.wd1.myworkdayjobs.com/wday/cxs/example/Careers/jobs|Endpoint|true"
      }
    });
    assert.equal(result.error, undefined);
    const written = await readFile(output, "utf8");
    if (detailStatus === 500 || malformedDetail || malformedSearch) {
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, provider === "workday" ? (searchFailure || malformedSearch) ? /WorkdayIncompleteSnapshotError/ : /WorkdayDetailError/ : /OracleHcmIncompleteSnapshotError/);
      if (searchTimeout) assert.match(result.stderr, /Search timed out/);
      assert.equal(written, previous, "No successful provider may overwrite the feed after incomplete details");
    } else {
      assert.equal(result.status, 0, result.stderr);
      const feed = JSON.parse(written);
      assert.equal(feed.jobs.length, 1);
      assert.equal(feed.jobs[0].source, "Greenhouse");
    }
  });
}

test("refresh keeps a throttled strict Workday site's jobs from the previous feed", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "endpoint-refresh-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "jobs.json");
  const runRefresh = (detailThrottled: boolean) => spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("boards-api.greenhouse.io")) return Response.json({ jobs: [{
        id: 123, title: "Endpoint Engineer", absolute_url: "https://example.com/jobs/123",
        updated_at: new Date().toISOString(), location: { name: "Chicago, IL" },
        content: "Manage Windows endpoints with Intune."
      }] });
      if (url.includes("example.wd1.myworkdayjobs.com")) {
        if (init?.method === "POST") return Response.json({ jobPostingInfo: undefined, jobPostings: [{
          title: "Endpoint Engineer", externalPath: "/job/Chicago/Endpoint_456"
        }], total: 1 });
        if (${detailThrottled}) return new Response(null, { status: 429 });
        return Response.json({ jobPostingInfo: {
          title: "Endpoint Engineer", startDate: new Date().toISOString().slice(0, 10), location: "Chicago, IL",
          jobDescription: "Manage enterprise Windows and macOS endpoints with Microsoft Intune and Jamf."
        } });
      }
      throw new Error("Unexpected network request: " + url);
    };
    await import("./scripts/refresh-jobs.ts");
  `], {
    cwd: process.cwd(), encoding: "utf8", timeout: 15_000,
    env: {
      ...process.env, JOB_PROVIDERS: "greenhouse,workday", JOB_OUTPUT_PATH: output,
      JOB_PREVIOUS_FEED_PATH: "", JOB_WORKDAY_THROTTLE_DELAYS_MS: "0,0,0",
      JOB_GREENHOUSE_BOARDS: "test", JOB_GREENHOUSE_API_URL: "https://boards-api.greenhouse.io/v1/boards",
      JOB_WORKDAY_SITES: "Example|https://example.wd1.myworkdayjobs.com/wday/cxs/example/Careers/jobs|Endpoint|true"
    }
  });

  const first = runRefresh(false);
  assert.equal(first.status, 0, first.stderr);
  const firstFeed = JSON.parse(await readFile(output, "utf8"));
  const workdayIds = firstFeed.jobs.filter((job: { source: string }) => job.source === "Workday").map((job: { id: string }) => job.id);
  assert.equal(workdayIds.length, 1, "The first refresh publishes the Workday job");

  const second = runRefresh(true);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stderr + second.stdout, /Carrying forward 1 Workday\/Example jobs from the previous feed/);
  const secondFeed = JSON.parse(await readFile(output, "utf8"));
  assert.deepEqual(
    secondFeed.jobs.filter((job: { source: string }) => job.source === "Workday").map((job: { id: string }) => job.id),
    workdayIds
  );
});

test("refresh publishes a healthy Workday site when the previous feed holds a malformed Workday job", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "endpoint-refresh-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "jobs.json");
  const present = {
    applyUrl: "x", fetchedAt: "x", postedAt: "x", staleAfter: "x", attributionLabel: "x", termsProfile: "x", matchReasons: ["x"]
  };
  await writeFile(output, JSON.stringify({
    updatedAt: "2026-09-12T00:00:00.000Z", source: { name: "Previous" },
    jobs: [{ ...present, id: "malformed", source: "Workday", sourceUrl: 5 }]
  }));
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    globalThis.fetch = async (input, init) => {
      if (!String(input).includes("example.wd1.myworkdayjobs.com")) throw new Error("Unexpected network request: " + input);
      if (init?.method === "POST") return Response.json({ jobPostings: [{
        title: "Endpoint Engineer", externalPath: "/job/Chicago/Endpoint_456"
      }] });
      return Response.json({ jobPostingInfo: {
        title: "Endpoint Engineer", startDate: new Date().toISOString().slice(0, 10), location: "Chicago, IL",
        jobDescription: "Manage enterprise Windows and macOS endpoints with Microsoft Intune and Jamf."
      } });
    };
    await import("./scripts/refresh-jobs.ts");
  `], {
    cwd: process.cwd(), encoding: "utf8", timeout: 15_000,
    env: {
      ...process.env, JOB_PROVIDERS: "workday", JOB_OUTPUT_PATH: output, JOB_PREVIOUS_FEED_PATH: "",
      JOB_WORKDAY_SITES: "Example|https://example.wd1.myworkdayjobs.com/wday/cxs/example/Careers/jobs|Endpoint"
    }
  });
  assert.equal(result.status, 0, result.stderr);
  const { jobs } = JSON.parse(await readFile(output, "utf8"));
  assert.deepEqual(jobs.map((job: { source: string; title: string }) => [job.source, job.title]), [["Workday", "Endpoint Engineer"]]);
});
