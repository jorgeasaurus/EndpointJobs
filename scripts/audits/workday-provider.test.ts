import assert from "node:assert/strict";
import test from "node:test";
import type { Job } from "../../src/types/job";

import { initialFilterState } from "../../src/components/job-board/filter-model";
import { filterJobs } from "../../src/lib/job-filters";
import { isPostedDateKnown } from "../../src/lib/jobs";
import { workdayProvider, WorkdayDetailError, WorkdayIncompleteSnapshotError } from "../job-refresh/providers/workday";
import { defaultWorkdaySites } from "../job-refresh/providers/workday-sites";
import { itemAt } from "./item-at";

test("Workday details preserve original dates, qualify generic titles, and exclude closed or stale postings", async () => {
  const originalFetch = globalThis.fetch;
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.wd1.myworkdayjobs.com/wday/cxs/example/Careers/jobs|Endpoint;Intune|true";
  const details = [
    { startDate: "2026-04-13", endDate: "2026-09-21", canApply: true },
    { startDate: "2026-09-11", endDate: "2026-09-11", canApply: true },
    { startDate: "2026-09-11", canApply: false },
    { startDate: "2026-09-11", posted: false },
    { startDate: "2026-09-11", endDate: "2026-09-12", canApply: true },
    { startDate: "2026-09-13", canApply: true },
    { startDate: "2026-09-11", remoteType: undefined, jobDescription: "Manage enterprise endpoints using Intune and Jamf. Remote work available once a week after 90-day onboarding period." },
    { startDate: "2026-09-11", remoteType: "Hybrid", jobDescription: "Manage enterprise endpoints using Intune and Jamf. Support remote users across offices." },
    { startDate: "2026-09-11", jobDescription: "Develop clinical trial endpoints for pharmaceutical research." }
  ];
  let detailRequests = 0;
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") {
      return workdaySearchResponse(details.map((_, index) => ({ title: "Enterprise Systems Administrator", externalPath: `/job/Chicago/Administrator_${index}`, postedOn: "Posted 30+ Days Ago" })));
    }
    detailRequests += 1;
    const index = Number(String(input).split("_").at(-1));
    return Response.json({ jobPostingInfo: {
      title: "Enterprise Systems Administrator", jobDescription: "<p>Manage enterprise endpoints with Microsoft Intune, Jamf and Windows Autopilot. Own device lifecycle provisioning, policy configuration, patch deployment, application packaging, compliance monitoring, automation, and technical escalations for the company workstation fleet. Work with security and infrastructure teams to improve employee computing experiences, manage software updates, document operational standards, and develop reliable deployment workflows for Windows and macOS devices across all corporate offices.</p>",
      location: "Chicago, IL", remoteType: "Hybrid", timeType: "Full time", ...details[index]
    } });
  };
  try {
    const jobs = (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") })).filter((job) => job !== null);
    assert.equal(detailRequests, details.length, "Details are fetched once across overlapping queries");
    assert.equal(jobs.length, 3);
    assert.equal(itemAt(jobs, 0).postedAt, "2026-09-11T00:00:00.000Z");
    assert.equal(itemAt(jobs, 0).expiresAt, "2026-09-12T23:59:59.999Z");
    assert.equal(itemAt(jobs, 0).staleAfter, itemAt(jobs, 0).expiresAt);
    assert.equal(itemAt(jobs, 0).employmentType, "Full-time");
    assert.equal(itemAt(jobs, 1).workplace, "Hybrid");
    assert.equal(itemAt(jobs, 2).workplace, "Hybrid");
    assert.match(itemAt(jobs, 0).description ?? "", /Microsoft Intune/);
    assert.ok(itemAt(jobs, 0).tools.includes("Intune"));
    assert.equal(itemAt(jobs, 0).location, "Chicago, IL");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  }
});

test("Workday detail text falls back when cleaned fields are empty", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/External/jobs|Endpoint|true";
  globalThis.fetch = async (_input, init) => init?.method === "POST"
    ? workdaySearchResponse([{ title: "Endpoint Administrator", externalPath: "/job/Example/Search-title", postedOn: "Posted Today", bulletFields: ["Manage enterprise endpoints with Intune and Jamf. ".repeat(12)] }])
    : Response.json({ jobPostingInfo: { title: "   ", jobDescription: "   ", startDate: "2026-09-11", canApply: true } });
  try {
    const [job] = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    assert.equal(job?.title, "Endpoint Administrator");
    assert.match(job?.description ?? "", /Manage enterprise endpoints/);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
});

test("Workday detail locations ignore blanks and fall back to search metadata", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/External/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  const postings = [
    { ...detailPosting, externalPath: `${detailPosting.externalPath}-additional`, locationsText: "Chicago, IL" },
    { ...detailPosting, externalPath: `${detailPosting.externalPath}-fallback`, locationsText: "Chicago, IL" },
  ];
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") return workdaySearchResponse(postings);
    const additionalLocations = String(input).endsWith("-additional")
      ? [" New York, NY "]
      : ["   "];
    return Response.json({
      jobPostingInfo: {
        ...validDetail,
        location: "   ",
        additionalLocations,
      },
    });
  });

  const jobs = await workdayProvider.fetchJobs({
    url: workdayProvider.defaultUrl,
    fetchedAt: new Date("2026-09-12T12:00:00Z"),
  });

  assert.deepEqual(jobs.map((job) => job?.location), ["New York, NY", "Chicago, IL"]);
});

test("Workday defaults include GEICO's focused endpoint searches", () => {
  assert.deepEqual(
    defaultWorkdaySites.find((site) => site.name === "GEICO"),
    {
      name: "GEICO",
      url: "https://geico.wd1.myworkdayjobs.com/wday/cxs/geico/External/jobs",
      queries: ["Endpoint", "Intune"]
    }
  );
});

test("Workday normalizes GEICO roles and sends its required language header", async () => {

  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  process.env.JOB_WORKDAY_SITES =
    "GEICO|https://geico.wd1.myworkdayjobs.com/wday/cxs/geico/External/jobs|Intune";
  globalThis.fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);

    if (headers.get("accept-language") !== "en-US,en;q=0.9") {
      return new Response(null, { status: 500 });
    }

    return Response.json({
      jobPostings: [
        {
          title: "Endpoint Automation Staff Engineer",
          externalPath: "/job/Palo-Alto-CA/Endpoint-Automation-Staff-Engineer_R0064292",
          postedOn: "Posted 30+ Days Ago",
          bulletFields: ["R0064292"]
        }
      ]
    });
  };

  try {
    const jobs = await workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });

    assert.equal(jobs.filter(Boolean).length, 1);
    assert.equal(jobs[0]?.company, "GEICO");
    assert.equal(jobs[0]?.title, "Endpoint Automation Staff Engineer");
    assert.equal(
      jobs[0]?.sourceUrl,
      "https://geico.wd1.myworkdayjobs.com/External/job/Palo-Alto-CA/Endpoint-Automation-Staff-Engineer_R0064292"
    );
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, originalEnv);
  }
});

test("Workday search queries keep endpoint-relevant listings without publishing the query", async () => {
  const fetchedAt = new Date("2026-07-15T12:00:00.000Z");
  const posting = {
    title: "Systems Engineer",
    externalPath: "/job/Example/Systems-Engineer_R123",
    postedOn: "Posted Today",
    bulletFields: ["R123"]
  };

  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  globalThis.fetch = async () => Response.json({ jobPostings: [posting] });

  try {
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/External/jobs|Intune";
    const [admitted] = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt });
    assert.ok(admitted);
    assert.equal(admitted.title, "Systems Engineer");
    assert.deepEqual(admitted.tools, []);
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/External/jobs|Jamf Android senior contract remote security";
    const [otherQuery] = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt });
    assert.deepEqual(otherQuery, admitted, "Search evidence must not change any published field");
    assert.doesNotMatch(`${admitted.summary}\n${admitted.description ?? ""}`, /Intune/i);

    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/External/jobs|Payroll";
    const rejected = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt });
    assert.deepEqual(rejected, [null]);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
});

test("Workday publishes genuine bullet evidence without the search term", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/External/jobs|Intune";
  globalThis.fetch = async () => Response.json({
    jobPostings: [{
      title: "Windows Endpoint Engineer",
      externalPath: "/job/Example/Windows-Endpoint-Engineer_R123",
      postedOn: "Posted Today",
      bulletFields: ["R123", "PowerShell automation", "Manage Windows devices and endpoint deployments across the enterprise. ".repeat(8)]
    }]
  });
  try {
    const [job] = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-07-15T12:00:00.000Z") });
    assert.ok(job);
    assert.deepEqual(job.tools, ["PowerShell"]);
    assert.deepEqual(job.platforms, ["Windows"]);
    assert.ok(!job.tags.includes("Intune"));
    assert.ok(job.tags.includes("PowerShell automation"));
    assert.match(job.summary, /PowerShell automation/);
    assert.match(job.description ?? "", /PowerShell automation/);
    assert.doesNotMatch(`${job.summary}\n${job.description ?? ""}`, /Intune/i);
    assert.equal(job.postedAtEvidence, "Posted Today");
    assert.equal(job.postedAt, "2026-07-15T12:00:00.000Z");
    assert.equal(job.tags.includes("Posted Today"), false);
    assert.equal(isPostedDateKnown(job), true);
    assert.deepEqual(
      filterJobs([job], { ...initialFilterState, freshness: "1" }, new Date(job.fetchedAt)).map((item) => item.id),
      [job.id]
    );
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
});

const detailPosting = {
  title: "Endpoint Engineer",
  externalPath: "/job/Chicago/Endpoint-Engineer_R123",
  postedOn: "Posted Today"
};
const validDetail = { startDate: "2026-09-11", title: "Endpoint Engineer", jobDescription: "Manage Microsoft Intune devices." };

function workdaySearchResponse(jobPostings: unknown[]) {
  return Response.json({ jobPostings, total: jobPostings.length });
}

for (const failure of ["network", "429", "500", "invalid-json", "missing-detail", "invalid-date", "impossible-date"] as const) {
  test(`Workday rejects the entire snapshot on ${failure} detail failures across sites and queries`, async () => {
      const originalFetch = globalThis.fetch;
    const originalSites = process.env.JOB_WORKDAY_SITES;
    const originalRetryDelay = process.env.JOB_WORKDAY_RETRY_DELAY_MS;
    const originalThrottleDelays = process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS;
    process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
    process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "0,0,0";
    process.env.JOB_WORKDAY_SITES = "First|https://first.example/wday/cxs/first/Careers/jobs|Endpoint;Intune|true;;Second|https://second.example/wday/cxs/second/Careers/jobs|Endpoint;Intune|true";
    let detailRequests = 0;
    let searchRequests = 0;
    globalThis.fetch = async (input, init) => {
      if (init?.method === "POST") {
        searchRequests += 1;
        return workdaySearchResponse([{ ...detailPosting, externalPath: `${detailPosting.externalPath}-${searchRequests}` }]);
      }
      detailRequests += 1;
      if (String(input).includes("first.example")) return Response.json({ jobPostingInfo: validDetail });
      if (failure === "network") throw new TypeError("network failed");
      if (failure === "429" || failure === "500") return new Response(null, { status: Number(failure) });
      if (failure === "invalid-json") return new Response("invalid json");
      return Response.json(failure === "missing-detail" ? {} : { jobPostingInfo: { startDate: failure === "impossible-date" ? "2026-02-30" : "invalid" } });
    };
    try {
      await assert.rejects(workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }), WorkdayDetailError);
      assert.equal(searchRequests, 3, "Stops on the failed detail despite already completed queries and sites");
      const expectedDetailRequests = failure === "429" ? 6 : failure === "invalid-json" ? 5 : 3;
      assert.equal(detailRequests, expectedDetailRequests, "429 gets the throttle schedule, non-JSON two short retries, others none");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
      if (originalRetryDelay === undefined) delete process.env.JOB_WORKDAY_RETRY_DELAY_MS;
      else process.env.JOB_WORKDAY_RETRY_DELAY_MS = originalRetryDelay;
      if (originalThrottleDelays === undefined) delete process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS;
      else process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = originalThrottleDelays;
    }
  });
}

test("Workday retries throttled searches and details, then completes the snapshot", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
  process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "0,0,0";
  const responses = {
    search: [
      () => new Response(null, { status: 429, headers: { "retry-after": "0" } }),
      () => new Response("<!DOCTYPE html><html>Checking your browser</html>", { headers: { "content-type": "text/html" } }),
      () => workdaySearchResponse([detailPosting])
    ],
    detail: [
      () => new Response(null, { status: 503 }),
      () => Response.json({ jobPostingInfo: validDetail })
    ]
  };
  const calls = { search: 0, detail: 0 };
  globalThis.fetch = async (_input, init) => {
    const kind = init?.method === "POST" ? "search" : "detail";
    const respond = responses[kind][calls[kind]];
    calls[kind] += 1;
    if (!respond) throw new Error(`Unexpected extra ${kind} request`);
    return respond();
  };
  try {
    const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    assert.equal(jobs.filter(Boolean).length, 1);
    assert.deepEqual(calls, { search: 3, detail: 2 });
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
});

test("Workday skips the rest of a throttled ordinary site and continues with the next site", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Throttled|https://throttled.example/wday/cxs/t/Careers/jobs|Endpoint;Intune;Jamf|false;;Healthy|https://healthy.example/wday/cxs/h/Careers/jobs|Endpoint|false";
  process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "0,0,0";
  const searches: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as { searchText?: string };
    searches.push(`${new URL(url).hostname} ${body.searchText}`);
    if (url.includes("throttled.example")) return new Response(null, { status: 429 });
    return workdaySearchResponse([detailPosting]);
  };
  try {
    const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    assert.ok(jobs.length >= 1, "The healthy site still contributes jobs");
    assert.deepEqual(searches, [
      "throttled.example Endpoint",
      "throttled.example Endpoint",
      "throttled.example Endpoint",
      "throttled.example Endpoint",
      "healthy.example Endpoint"
    ], "One query waits through the schedule, then the site's other queries are skipped");
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
});

test("Workday does not retry plain 500 search failures", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
  let searchRequests = 0;
  globalThis.fetch = async () => {
    searchRequests += 1;
    return new Response(null, { status: 500 });
  };
  try {
    await assert.rejects(
      workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }),
      WorkdayIncompleteSnapshotError
    );
    assert.equal(searchRequests, 1);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
});

test("Workday treats 404 and 410 details as closed postings and continues", async () => {
  const originalFetch = globalThis.fetch;
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") return workdaySearchResponse([404, 410, 200].map((status) => ({ ...detailPosting, externalPath: `${detailPosting.externalPath}-${status}` })));
    const status = Number(String(input).split("-").at(-1));
    return status === 200 ? Response.json({ jobPostingInfo: validDetail }) : new Response(null, { status });
  };
  try {
    const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    assert.equal(jobs.filter(Boolean).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  }
});

test("Workday bounds detail requests and propagates timeouts", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  const originalRetryDelay = process.env.JOB_WORKDAY_RETRY_DELAY_MS;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint;Intune|true";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
  const controller = new AbortController();
  const timeoutError = new DOMException("Detail timed out", "TimeoutError");
  controller.abort(timeoutError);
  const timeout = t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    assert.ok(milliseconds > 0 && milliseconds <= 30_000);
    return controller.signal;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
    assert.equal(init?.signal, controller.signal);
    init?.signal?.throwIfAborted();
    return Response.json({ jobPostingInfo: validDetail });
  });
  try {
    await assert.rejects(workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }), (error) => error instanceof WorkdayDetailError && error.cause === timeoutError);
    assert.equal(timeout.mock.callCount(), 4);
  } finally {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
    if (originalRetryDelay === undefined) delete process.env.JOB_WORKDAY_RETRY_DELAY_MS;
    else process.env.JOB_WORKDAY_RETRY_DELAY_MS = originalRetryDelay;
  }
});

test("Workday retries transient search and detail timeouts, then completes the snapshot", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
  t.after(() => {
    process.env = originalEnv;
  });
  const calls = { search: 0, detail: 0 };
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      calls.search += 1;
      if (calls.search === 1) {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }
      return workdaySearchResponse([detailPosting]);
    }
    calls.detail += 1;
    if (calls.detail === 1) {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }
    if (calls.detail === 2) {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("Connect Timeout Error"), {
          code: "UND_ERR_CONNECT_TIMEOUT",
          name: "ConnectTimeoutError",
        }),
      });
    }
    return Response.json({ jobPostingInfo: validDetail });
  });

  const jobs = await workdayProvider.fetchJobs({
    url: workdayProvider.defaultUrl,
    fetchedAt: new Date("2026-09-12T12:00:00Z"),
  });
  assert.equal(jobs.filter(Boolean).length, 1);
  assert.deepEqual(calls, { search: 2, detail: 3 });
});

test("Workday retries AggregateError ETIMEDOUT connect failures and rejects non-timeout AggregateErrors immediately", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
  t.after(() => {
    process.env = originalEnv;
  });
  let detailAttempts = 0;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
    detailAttempts += 1;
    if (detailAttempts === 1) {
      throw new TypeError("fetch failed", {
        cause: new AggregateError(
          [
            Object.assign(new Error("connect ENETUNREACH"), { code: "ENETUNREACH" }),
            Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }),
          ],
          "",
        ),
      });
    }
    return Response.json({ jobPostingInfo: validDetail });
  });

  const jobs = await workdayProvider.fetchJobs({
    url: workdayProvider.defaultUrl,
    fetchedAt: new Date("2026-09-12T12:00:00Z"),
  });
  assert.equal(jobs.filter(Boolean).length, 1);
  assert.equal(detailAttempts, 2);

  let nonTimeoutAttempts = 0;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
    nonTimeoutAttempts += 1;
    throw new TypeError("fetch failed", {
      cause: new AggregateError(
        [Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })],
        "",
      ),
    });
  });

  await assert.rejects(
    workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z"),
    }),
    WorkdayDetailError,
  );
  assert.equal(nonTimeoutAttempts, 1);
});

test("Workday stops retrying timeouts when the site deadline leaves no room for backoff", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "1000";
  t.after(() => {
    process.env = originalEnv;
  });
  let now = 0;
  let detailAttempts = 0;
  const timeoutError = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  t.mock.method(Date, "now", () => now);
  t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      now = 104_500;
      return workdaySearchResponse([detailPosting]);
    }
    detailAttempts += 1;
    now = 119_500;
    throw timeoutError;
  });

  await assert.rejects(
    workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z"),
    }),
    (error) => error instanceof WorkdayDetailError && error.cause === timeoutError,
  );
  assert.equal(detailAttempts, 1);
});

test("Workday detail overrides honor explicit false and inherit defaults only when omitted", async () => {
  const site = defaultWorkdaySites.find((site) => "fetchDetails" in site && site.fetchDetails);
  assert.ok(site);
  const originalFetch = globalThis.fetch;
  const originalSites = process.env.JOB_WORKDAY_SITES;
  let detailRequests = 0;
  globalThis.fetch = async (_input, init) => {
    if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
    detailRequests += 1;
    return Response.json({ jobPostingInfo: validDetail });
  };
  try {
    for (const [override, expected] of [["|false", 0], ["", 1], ["|true", 2], ["|TRUE", 3]] as const) {
      process.env.JOB_WORKDAY_SITES = `${site.name}|${site.url}|Endpoint${override}`;
      const jobs: Array<Job | null> = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
      assert.equal(jobs.filter(Boolean).length, 1);
      assert.equal(detailRequests, expected);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  }
});

test("Workday detail overrides reject invalid boolean flags", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|treu";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  await assert.rejects(
    workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }),
    (error) => error instanceof WorkdayIncompleteSnapshotError
      && error.cause instanceof Error
      && /Invalid JOB_WORKDAY_SITES fetchDetails flag/.test(error.cause.message)
  );
});

test("Workday rejects configured sites without normalized queries", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs| ; |true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });

  await assert.rejects(
    workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z"),
    }),
    (error) => error instanceof WorkdayIncompleteSnapshotError
      && error.cause instanceof Error
      && /Invalid JOB_WORKDAY_SITES entry/.test(error.cause.message),
  );
});

test("Workday rejects a configured site whose URL is not a URL", async (t) => {
  useWorkdaySites(t, "Example|example.com/jobs|Endpoint;;Other|https://example.com/wday/cxs/example/Careers/jobs|Endpoint");
  await assert.rejects(
    workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt }),
    (error) => error instanceof WorkdayIncompleteSnapshotError && /Invalid JOB_WORKDAY_SITES entry/.test(error.message)
  );
});

for (const emptySites of [" ", ";;", " ;; ;; "]) {
  test(`Workday rejects empty normalized site configuration ${JSON.stringify(emptySites)}`, async (t) => {
    const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = emptySites;
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    t.mock.method(globalThis, "fetch", async () => {
      throw new Error("No request expected");
    });

    await assert.rejects(
      workdayProvider.fetchJobs({
        url: workdayProvider.defaultUrl,
        fetchedAt: new Date("2026-09-12T12:00:00Z"),
      }),
      (error) => error instanceof WorkdayIncompleteSnapshotError
        && error.cause instanceof Error
        && /at least one site/.test(error.cause.message),
    );
  });
}

test("Workday page limits use strict positive integer configuration", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    process.env = originalEnv;
  });
  const seenLimits: number[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") throw new Error("Detail fetch should not run");
    seenLimits.push((JSON.parse(String(init.body)) as { limit: number }).limit);
    return Response.json({ jobPostings: [], total: 0 });
  });

  for (const configured of ["0.5", "1e2", "100", " 2 "]) {
    process.env.JOB_WORKDAY_RESULTS_PER_QUERY = configured;
    await workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z"),
    });
  }

  assert.deepEqual(seenLimits, [10, 10, 100, 2]);
});

for (const fetchDetails of [true, false]) {
  test(`Workday ${fetchDetails ? "rejects" : "tolerates"} search failures for ${fetchDetails ? "detail-enabled" : "legacy search-only"} sites`, async (t) => {
      const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = `First|https://first.example/wday/cxs/first/Careers/jobs|Endpoint|false;;Second|https://second.example/wday/cxs/second/Careers/jobs|Endpoint;Intune|${fetchDetails}`;
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    t.mock.method(globalThis, "fetch", async (input: unknown) => {
      if (String(input).includes("first.example")) return Response.json({ jobPostings: [detailPosting] });
      return new Response(null, { status: 503 });
    });
    const result = workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    if (fetchDetails) await assert.rejects(result, WorkdayIncompleteSnapshotError);
    else assert.equal((await result).filter(Boolean).length, 1);
  });
}

test("Workday detail-enabled identities survive title edits at the same native path", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  let title = "Endpoint Engineer";
  let externalPath = detailPosting.externalPath;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") return workdaySearchResponse([{ ...detailPosting, title, externalPath }]);
    return Response.json({ jobPostingInfo: { ...validDetail, title } });
  });
  const context = { url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") };
  const [original] = await workdayProvider.fetchJobs(context);
  title = "Senior Endpoint Engineer";
  const [renamed] = await workdayProvider.fetchJobs(context);
  assert.ok(original && renamed);
  assert.notEqual(original.title, renamed.title);
  assert.equal(original.id, renamed.id);
  externalPath += "-different";
  const [other] = await workdayProvider.fetchJobs(context);
  assert.ok(other);
  assert.notEqual(original.id, other.id);
});

for (const suffix of ["/jobs", "/jobs/", "/jobs///"]) {
  test(`Workday detail URLs normalize the configured ${suffix} suffix`, async (t) => {
      const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = `Example|https://example.com/wday/cxs/example/Careers${suffix}|Endpoint|true`;
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    let detailUrl: string | undefined;
    t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
      detailUrl = String(input);
      return Response.json({ jobPostingInfo: validDetail });
    });
    await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    assert.equal(detailUrl, "https://example.com/wday/cxs/example/Careers/job/Chicago/Endpoint-Engineer_R123");
  });
}

for (const malformed of [{ additionalLocations: 42, location: "Chicago" }, { additionalLocations: "New York", location: "Chicago" }, { additionalLocations: ["New York", 42], location: "Chicago" }, { jobDescription: { text: "Intune" } }]) {
  test(`Workday malformed detail ${Object.keys(malformed)[0]} rejects as an incomplete snapshot`, async (t) => {
      const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
      return Response.json({ jobPostingInfo: { ...validDetail, ...malformed } });
    });
    await assert.rejects(workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }), (error) => error instanceof WorkdayDetailError && error.cause instanceof TypeError);
  });
}

for (const suffix of ["/", "///"]) {
  test(`Workday inherits detail-enabled defaults for URL suffix ${suffix}`, async (t) => {
      const site = defaultWorkdaySites.find((site) => "fetchDetails" in site && site.fetchDetails);
    assert.ok(site);
    const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = `${site.name}|${site.url}${suffix}|Endpoint`;
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    let detailRequests = 0;
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
      detailRequests += 1;
      return Response.json({ jobPostingInfo: validDetail });
    });
    await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    assert.equal(detailRequests, 1);
  });
}

for (const postings of [
  [{ unexpected: true }],
  [detailPosting, { title: 42, externalPath: "/job/bad" }],
  [{ ...detailPosting, externalPath: "job/without-leading-slash" }],
  [{ ...detailPosting, externalPath: " /job/leading-space" }],
  [{ ...detailPosting, externalPath: "/job/" }],
  [{ ...detailPosting, externalPath: "/job//title" }],
  [{ ...detailPosting, externalPath: "/job/location/" }],
  [{ ...detailPosting, externalPath: "/job/../traversal" }],
  [{ ...detailPosting, externalPath: "/job/%2e%2e/encoded-traversal" }],
  [{ ...detailPosting, externalPath: "/job/..%2fencoded-separator" }],
  [{ ...detailPosting, externalPath: "/job/%zz-malformed-escape" }],
  [{ ...detailPosting, locationsText: {} }],
  [{ ...detailPosting, postedOn: 42 }],
  [{ ...detailPosting, bulletFields: ["Endpoint", 42] }]
]) {
  test("Workday rejects malformed search entries for detail-enabled sites", async (t) => {
      const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    let detailRequests = 0;
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") return workdaySearchResponse(postings);
      detailRequests += 1;
      return Response.json({ jobPostingInfo: validDetail });
    });
    await assert.rejects(
      workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }),
      (error) => error instanceof WorkdayIncompleteSnapshotError
        && error.cause instanceof Error
        && error.cause.message === "Workday search included an invalid job posting"
    );
    assert.equal(detailRequests, 0);
  });
}

for (const endDate of ["invalid", "2026-02-30", 42, "", "   ", null]) {
  test(`Workday validates a present closing date: ${JSON.stringify(endDate)}`, async (t) => {
      const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
      ? workdaySearchResponse([detailPosting])
      : Response.json({ jobPostingInfo: { ...validDetail, endDate } }));
    const result = workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
    if ((typeof endDate === "string" && !endDate.trim()) || endDate === null) assert.equal((await result).filter(Boolean).length, 1);
    else await assert.rejects(result, WorkdayDetailError);
  });
}

test("Workday detail freshness is anchored to the employer publication date", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
    ? workdaySearchResponse([detailPosting])
    : Response.json({ jobPostingInfo: { ...validDetail, startDate: "2026-07-01" } }));
  const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
  assert.equal(jobs.filter(Boolean).length, 0);
});

test("Workday shares one deadline across searches and details and caps the final request", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint;Intune|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  let elapsed = 0;
  let requests = 0;
  const timeouts: number[] = [];
  t.mock.method(Date, "now", () => elapsed);
  t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    timeouts.push(milliseconds);
    return new AbortController().signal;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    requests += 1;
    elapsed += requests <= 8 ? 14_000 : 8_000;
    if (init?.method === "POST") return workdaySearchResponse(Array.from({ length: 20 }, (_, index) => ({ ...detailPosting, externalPath: `${detailPosting.externalPath}-${index}` })));
    return Response.json({ jobPostingInfo: validDetail });
  });
  await assert.rejects(workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }), WorkdayIncompleteSnapshotError);
  assert.equal(requests, 9, "Includes the search request in the shared budget and stops remaining detail work");
  assert.deepEqual(timeouts, [15_000, 15_000, 15_000, 15_000, 15_000, 15_000, 15_000, 15_000, 8_000]);
});

test("Workday starts the detail deadline after legacy sites finish", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Legacy|https://legacy.example/wday/cxs/legacy/Careers/jobs|Endpoint|false;;Direct|https://direct.example/wday/cxs/direct/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  let elapsed = 0;
  t.mock.method(Date, "now", () => elapsed);
  t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      if (String(input).includes("legacy.example")) {
        elapsed += 119_000;
        return Response.json({ jobPostings: [detailPosting] });
      }
      elapsed += 1_000;
      return workdaySearchResponse([detailPosting]);
    }
    elapsed += 1_000;
    return Response.json({ jobPostingInfo: validDetail });
  });

  const jobs = await workdayProvider.fetchJobs({
    url: workdayProvider.defaultUrl,
    fetchedAt: new Date("2026-09-12T12:00:00Z"),
  });

  assert.equal(jobs.filter(Boolean).length, 2);
});

test("Workday wraps a deadline crossed after the final detail check", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Direct|https://direct.example/wday/cxs/direct/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  let clockReads = 0;
  t.mock.method(Date, "now", () => ++clockReads >= 6 ? 120_000 : 0);
  t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) =>
    init?.method === "POST"
      ? workdaySearchResponse([detailPosting])
      : Response.json({ jobPostingInfo: validDetail }),
  );

  await assert.rejects(
    workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z"),
    }),
    (error) => error instanceof WorkdayIncompleteSnapshotError
      && error.cause instanceof Error
      && /deadline/.test(error.cause.message),
  );
});

test("Workday paginates detail-enabled searches through the reported total", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RESULTS_PER_QUERY = "2";
  t.after(() => {
    process.env = originalEnv;
  });
  const offsets: number[] = [];
  let detailRequests = 0;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { offset: number };
      offsets.push(body.offset);
      const page = body.offset === 0
        ? [detailPosting, { ...detailPosting, externalPath: `${detailPosting.externalPath}-2` }]
        : [{ ...detailPosting, externalPath: `${detailPosting.externalPath}-3` }];
      return Response.json({ jobPostings: page, total: 3 });
    }
    detailRequests += 1;
    return Response.json({ jobPostingInfo: validDetail });
  });

  const jobs = await workdayProvider.fetchJobs({
    url: workdayProvider.defaultUrl,
    fetchedAt: new Date("2026-09-12T12:00:00Z"),
  });

  assert.deepEqual(offsets, [0, 2]);
  assert.equal(detailRequests, 3);
  assert.equal(jobs.filter(Boolean).length, 3);
});

test("Workday rejects duplicate paths within a paginated detail query", async (t) => {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  process.env.JOB_WORKDAY_RESULTS_PER_QUERY = "2";
  t.after(() => {
    process.env = originalEnv;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") throw new Error("Detail fetch should not run");
    const { offset } = JSON.parse(String(init.body)) as { offset: number };
    return Response.json({
      jobPostings: offset === 0
        ? [detailPosting, { ...detailPosting, externalPath: `${detailPosting.externalPath}-2` }]
        : [detailPosting],
      total: 3,
    });
  });

  await assert.rejects(
    workdayProvider.fetchJobs({
      url: workdayProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z"),
    }),
    (error) => error instanceof WorkdayIncompleteSnapshotError
      && error.cause instanceof Error
      && /repeated job path/.test(error.cause.message),
  );
});

for (const total of [undefined, -1, 0.5, 0, "1"] as const) {
  test(`Workday rejects an invalid detail-search total: ${String(total)}`, async (t) => {
    const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      if (init?.method !== "POST") throw new Error("Detail fetch should not run");
      return Response.json({
        jobPostings: [detailPosting],
        ...(total === undefined ? {} : { total }),
      });
    });

    await assert.rejects(
      workdayProvider.fetchJobs({
        url: workdayProvider.defaultUrl,
        fetchedAt: new Date("2026-09-12T12:00:00Z"),
      }),
      (error) => error instanceof WorkdayIncompleteSnapshotError
        && error.cause instanceof Error
        && error.cause.message === "Workday response included an invalid total",
    );
  });
}

test("Workday legacy search-only sites continue filtering malformed entries", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|false";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({
    jobPostings: [
      detailPosting,
      { unexpected: true },
      { ...detailPosting, externalPath: "/job/%zz" },
      { ...detailPosting, externalPath: "/job/" }
    ]
  }));
  const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
  assert.equal(jobs.filter(Boolean).length, 1);
});

test("Workday preserves literal encoded placeholders through detail normalization", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  const jobDescription = "<p>Manage Intune endpoints using &#60;device&#62; placeholders in PowerShell automation. Build secure endpoint onboarding workflows and maintain deployment documentation for enterprise devices.</p>".repeat(3);
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
    ? workdaySearchResponse([detailPosting])
    : Response.json({ jobPostingInfo: { ...validDetail, jobDescription } }));
  const [job] = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
  assert.ok(job);
  assert.match(job.description ?? "", /<device>/);
  assert.doesNotMatch(job.description ?? "", /<p>/);
});

for (const malformed of [
  { title: 42 }, { title: {} }, { jobDescription: 42 }, { jobDescription: {} },
  { location: 42 }, { location: {} }, { remoteType: 42 }, { remoteType: {} },
  { timeType: 42 }, { timeType: {} }, { endDate: 42 }, { endDate: {} },
  { canApply: "false" }, { canApply: 0 }, { canApply: {} },
  { posted: "false" }, { posted: 0 }, { posted: {} }
]) {
  test(`Workday rejects wrongly typed optional detail ${JSON.stringify(malformed)}`, async (t) => {
      const originalSites = process.env.JOB_WORKDAY_SITES;
    process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
    t.after(() => {
      if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
      else process.env.JOB_WORKDAY_SITES = originalSites;
    });
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
      ? workdaySearchResponse([detailPosting])
      : Response.json({ jobPostingInfo: { ...validDetail, ...malformed } }));
    await assert.rejects(workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") }), (error) => error instanceof WorkdayDetailError && error.cause instanceof TypeError);
  });
}

test("Workday permits null optional detail fields", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
    ? workdaySearchResponse([detailPosting])
    : Response.json({ jobPostingInfo: { startDate: "2026-09-11", title: null, jobDescription: null, location: null, remoteType: null, timeType: null, endDate: null, additionalLocations: null, canApply: null, posted: null } }));
  const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
  assert.equal(jobs.filter(Boolean).length, 1);
});

test("Workday trims a date-only closing date before expanding its deadline", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
    ? workdaySearchResponse([detailPosting])
    : Response.json({ jobPostingInfo: { ...validDetail, endDate: " 2026-09-12 " } }));
  const jobs = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00Z") });
  assert.equal(jobs[0]?.expiresAt, "2026-09-12T23:59:59.999Z");
});

test("Workday closes a posting at its exact expiry instant", async (t) => {
  const originalSites = process.env.JOB_WORKDAY_SITES;
  process.env.JOB_WORKDAY_SITES = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
  t.after(() => {
    if (originalSites === undefined) delete process.env.JOB_WORKDAY_SITES;
    else process.env.JOB_WORKDAY_SITES = originalSites;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => init?.method === "POST"
    ? workdaySearchResponse([detailPosting])
    : Response.json({ jobPostingInfo: { ...validDetail, endDate: "2026-09-12T12:00:00.000Z" } }));
  const before = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T11:59:59.999Z") });
  assert.equal(before.filter(Boolean).length, 1);
  const atExpiry = await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt: new Date("2026-09-12T12:00:00.000Z") });
  assert.equal(atExpiry.filter(Boolean).length, 0);
});

function previousWorkdayJob(id: string, sourceUrl: string): Job {
  return { id, source: "Workday", sourceUrl, title: "Endpoint Engineer", company: "Example" } as Job;
}

for (const throttledAt of ["search", "detail"] as const) {
  test(`Workday carries forward a strict site's previous jobs when its ${throttledAt} stays throttled`, async () => {
    const originalFetch = globalThis.fetch;
    const originalEnv = { ...process.env };
    process.env.JOB_WORKDAY_SITES = "Throttled|https://throttled.example/wday/cxs/t/Careers/jobs|Endpoint;Intune|true;;Healthy|https://healthy.example/wday/cxs/h/Careers/jobs|Endpoint|true";
    process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "0,0,0";
    let throttledSearches = 0;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const throttled = url.includes("throttled.example");
      if (init?.method === "POST") {
        if (throttled && throttledAt === "search") return new Response(null, { status: 429 });
        if (throttled) throttledSearches += 1;
        return workdaySearchResponse([{ ...detailPosting, externalPath: `${detailPosting.externalPath}-${throttledSearches}` }]);
      }
      // The first throttled query's detail succeeds; the second stays throttled.
      if (throttled && throttledSearches > 1) return new Response(null, { status: 429 });
      return Response.json({ jobPostingInfo: validDetail });
    };
    const previousJobs = [
      previousWorkdayJob("throttled-old", "https://throttled.example/Careers/job/Chicago/Old_1"),
      previousWorkdayJob("other-site-old", "https://elsewhere.example/Careers/job/Chicago/Old_2"),
      { ...previousWorkdayJob("not-workday", "https://throttled.example/Careers/job/x"), source: "Greenhouse" } as Job
    ];
    try {
      const jobs = (await workdayProvider.fetchJobs({
        url: workdayProvider.defaultUrl,
        fetchedAt: new Date("2026-09-12T12:00:00Z"),
        previousJobs
      })).filter((job) => job !== null);
      const throttledJobs = jobs.filter((job) => job.sourceUrl.startsWith("https://throttled.example/"));
      assert.deepEqual(throttledJobs.map((job) => job.id), ["throttled-old"], "Only the site's previous jobs replace its partial results");
      assert.ok(jobs.some((job) => job.sourceUrl.startsWith("https://healthy.example/")), "The next site still runs");
    } finally {
      globalThis.fetch = originalFetch;
      process.env = originalEnv;
    }
  });
}

for (const scenario of ["no previous feed", "non-throttle failure"] as const) {
  test(`Workday still rejects the snapshot for a strict site with ${scenario}`, async () => {
    const originalFetch = globalThis.fetch;
    const originalEnv = { ...process.env };
    process.env.JOB_WORKDAY_SITES = "Throttled|https://throttled.example/wday/cxs/t/Careers/jobs|Endpoint|true";
    process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "0,0,0";
    globalThis.fetch = async () => new Response(null, { status: scenario === "no previous feed" ? 429 : 500 });
    try {
      await assert.rejects(
        workdayProvider.fetchJobs({
          url: workdayProvider.defaultUrl,
          fetchedAt: new Date("2026-09-12T12:00:00Z"),
          previousJobs: scenario === "no previous feed"
            ? undefined
            : [previousWorkdayJob("throttled-old", "https://throttled.example/Careers/job/Chicago/Old_1")]
        }),
        WorkdayIncompleteSnapshotError
      );
    } finally {
      globalThis.fetch = originalFetch;
      process.env = originalEnv;
    }
  });
}

function useWorkdaySites(t: { after: (restore: () => void) => void }, sites: string) {
  const originalEnv = { ...process.env };
  process.env.JOB_WORKDAY_SITES = sites;
  process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "0,0,0";
  process.env.JOB_WORKDAY_RETRY_DELAY_MS = "0";
  t.after(() => {
    process.env = originalEnv;
  });
}

const optionalSite = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint;Intune";
const fetchedAt = new Date("2026-09-12T12:00:00Z");

test("Workday adds descriptions to relevant jobs on sites without a detail setting", async (t) => {
  useWorkdaySites(t, optionalSite);
  const details: string[] = [];
  const jobDescription = `Manage Microsoft Intune devices. ${"Package and patch Windows endpoints. ".repeat(20)}`.trim();
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      return workdaySearchResponse([
        { ...detailPosting, bulletFields: ["R123"] },
        { title: "Pastry Chef", externalPath: "/job/Chicago/Pastry-Chef_R9", bulletFields: ["R9"] }
      ]);
    }
    details.push(new URL(String(input)).pathname);
    return Response.json({ jobPostingInfo: { ...validDetail, jobDescription, startDate: "2026-06-01", location: "Chicago, IL" } });
  });
  const jobs = (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt })).filter((job) => job !== null);

  assert.deepEqual(details, ["/wday/cxs/example/Careers/job/Chicago/Endpoint-Engineer_R123"], "One request, for the relevant job only");
  assert.equal(jobs.length, 1);
  assert.equal(itemAt(jobs, 0).description, jobDescription);
  assert.match(itemAt(jobs, 0).summary, /^Manage Microsoft Intune devices\./);
  assert.equal(itemAt(jobs, 0).postedAt, "2026-06-01T00:00:00.000Z");
  assert.ok(itemAt(jobs, 0).staleAfter > fetchedAt.toISOString(), "An old posting that is still listed stays");
});

test("Workday optional details keep the job ID and drop postings the detail page says are closed", async (t) => {
  useWorkdaySites(t, `${optionalSite}|false`);
  let detail: () => Response = () => new Response(null, { status: 404 });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) =>
    init?.method === "POST" ? workdaySearchResponse([detailPosting]) : detail());
  const run = async () => (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt })).filter((job) => job !== null);
  const searchOnly = itemAt(await run(), 0);

  process.env.JOB_WORKDAY_SITES = optionalSite;
  assert.deepEqual(await run(), [], "404 is closed");
  detail = () => Response.json({ jobPostingInfo: { ...validDetail, canApply: false } });
  assert.deepEqual(await run(), []);
  detail = () => Response.json({ jobPostingInfo: { ...validDetail, startDate: "2026-09-20" } });
  assert.deepEqual((await run()).map((job) => [job.id, job.postedAt]), [[searchOnly.id, fetchedAt.toISOString()]], "A future start date is not closed");
  detail = () => Response.json({ jobPostingInfo: { ...validDetail, title: "Pastry Chef", jobDescription: "Bake bread." } });
  assert.equal((await run()).length, 1, "A listed job stays even if its details would not pass the filters");
  detail = () => Response.json({ jobPostingInfo: { ...validDetail, title: "Endpoint Engineer (Hybrid)" } });
  assert.equal(itemAt(await run(), 0).id, searchOnly.id, "Published URLs survive");
});

test("Workday keeps published details, then the search result, when optional details are throttled", async (t) => {
  useWorkdaySites(t, optionalSite);
  let detailRequests = 0;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      return workdaySearchResponse([
        detailPosting,
        { ...detailPosting, title: "Intune Engineer", externalPath: "/job/Chicago/Intune-Engineer_R124", bulletFields: ["R124"] }
      ]);
    }
    detailRequests += 1;
    return new Response(null, { status: 429 });
  });
  const run = async (previousJobs?: Job[]) =>
    (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt, previousJobs })).filter((job) => job !== null);

  const searched = await run();
  const [listed, other] = [itemAt(searched, 0), itemAt(searched, 1)];
  assert.equal(detailRequests, 4, "One job waits through the schedule; the rest of the site is not requested");
  assert.equal(other.title, "Intune Engineer");

  const published = { ...listed, description: "Published description", fetchedAt: "2026-09-11T12:00:00.000Z", staleAfter: "2026-09-20T12:00:00.000Z", expiresAt: "2026-09-20T12:00:00.000Z" };
  const [kept, unchanged] = await run([published]);
  assert.ok(kept);
  assert.equal(kept.description, "Published description");
  assert.equal(kept.fetchedAt, listed.fetchedAt);
  assert.equal(kept.expiresAt, listed.expiresAt);
  assert.deepEqual(unchanged, other);

  const shortDetails = { ...listed, description: undefined, location: "Chicago, IL; Austin, TX" };
  assert.equal(itemAt(await run([shortDetails]), 0).location, "Chicago, IL; Austin, TX", "Published details without a stored description are kept too");

  const undated = { ...published, postedAt: published.fetchedAt, postedAtEvidence: undefined };
  assert.equal(isPostedDateKnown(undated), false);
  assert.equal(itemAt(await run([undated]), 0).postedAt, listed.postedAt, "An old fetch time does not become a posting date");
});

test("Workday keeps a throttled ordinary site's unseen jobs for up to 14 days", async (t) => {
  useWorkdaySites(t, `${optionalSite};;Healthy|https://healthy.example/wday/cxs/h/Careers/jobs|Endpoint|false`);
  let throttleFrom = 0;
  let searches = 0;
  let closed = false;
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (String(input).includes("healthy.example")) return workdaySearchResponse([]);
    if (init?.method !== "POST") return closed ? new Response(null, { status: 404 }) : Response.json({ jobPostingInfo: validDetail });
    searches += 1;
    return searches > throttleFrom ? new Response(null, { status: 429 }) : workdaySearchResponse([detailPosting]);
  });
  const run = async (previousJobs?: Job[], answeredSearches = 0) => {
    searches = 0;
    throttleFrom = answeredSearches;
    return (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt, previousJobs })).filter((job) => job !== null);
  };
  const listed = itemAt(await run(undefined, 2), 0);
  const unseen = (id: string, change: Partial<Job> = {}): Job =>
    ({ ...listed, id, sourceUrl: `https://example.com/Careers/job/Chicago/${id}`, fetchedAt: "2026-08-29T12:00:00.000Z", ...change });
  const kept = unseen("kept");
  const previousJobs = [
    listed,
    kept,
    unseen("too-old", { fetchedAt: "2026-08-29T11:59:59.999Z" }),
    unseen("expired", { staleAfter: fetchedAt.toISOString() }),
    unseen("healthy-gone", { sourceUrl: "https://healthy.example/Careers/job/Chicago/Gone_1" })
  ];

  assert.deepEqual(await run(previousJobs), [listed, kept], "Nothing answered: recent jobs keep their published copy unchanged");
  assert.deepEqual((await run(previousJobs, 1)).map((job) => job.id), [listed.id, "kept"], "A partly answered site keeps the rest without duplicates");
  closed = true;
  assert.deepEqual((await run(previousJobs, 1)).map((job) => job.id), ["kept"], "A posting seen closed in this run is not brought back");
  closed = false;
  assert.deepEqual((await run(previousJobs, 2)).map((job) => job.id), [listed.id], "A site that answers every search drops unlisted jobs");
});

test("Workday publishes carried jobs when every site is throttled", async (t) => {
  useWorkdaySites(t, optionalSite);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const previous = { ...previousWorkdayJob("old", "https://example.com/Careers/job/Chicago/Old_1"), fetchedAt: "2026-09-11T12:00:00.000Z", staleAfter: "2026-10-01T12:00:00.000Z" };
  const run = (previousJobs?: Job[]) => workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt, previousJobs });
  assert.deepEqual(await run([previous]), [previous]);
  await assert.rejects(run([]), /No Workday queries completed successfully/);
  await assert.rejects(run(), /No Workday queries completed successfully/);
});

test("Workday does not carry the old URL of a renamed posting this run saw", async (t) => {
  useWorkdaySites(t, "Example|https://example.wd1.myworkdayjobs.com/wday/cxs/example/Careers/jobs|Endpoint;Intune");
  let searches = 0;
  let closed = false;
  let detailsThrottled = false;
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST" && detailsThrottled) return new Response(null, { status: 429 });
    if (init?.method !== "POST") return closed ? new Response(null, { status: 404 }) : Response.json({ jobPostingInfo: validDetail });
    searches += 1;
    return searches > 1 ? new Response(null, { status: 429 }) : workdaySearchResponse([detailPosting]);
  });
  const previous = (id: string, path: string) => {
    const url = `https://example.wd1.myworkdayjobs.com/Careers/job/${path}`;
    return { ...previousWorkdayJob(id, url), applyUrl: url, fetchedAt: "2026-09-11T12:00:00.000Z", staleAfter: "2026-10-01T12:00:00.000Z" };
  };
  const run = async () => {
    searches = 0;
    const previousJobs = [
      { ...previous("renamed", "Austin/Senior-Endpoint-Engineer_R123"), summary: "Published summary", description: "Published description" },
      previous("second-posting", "Austin/Endpoint-Engineer_R123-1"),
      previous("other", "Austin/Endpoint-Engineer_R124")
    ];
    return (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt, previousJobs })).filter((job) => job !== null);
  };

  const listed = await run();
  assert.equal(listed.length, 3);
  assert.match(itemAt(listed, 0).sourceUrl, /Chicago\/Endpoint-Engineer_R123$/);
  assert.deepEqual(listed.slice(1).map((job) => job.id), ["second-posting", "other"], "Another posting of the same requisition is kept");
  detailsThrottled = true;
  const renamed = itemAt(await run(), 0);
  assert.equal(renamed.id, itemAt(listed, 0).id);
  assert.equal(renamed.title, "Endpoint Engineer");
  assert.equal(renamed.description, "Published description", "Its text survives the rename when details fail");
  detailsThrottled = false;
  closed = true;
  assert.deepEqual((await run()).map((job) => job.id), ["second-posting", "other"], "Its closed result counts for the old URL too");
});

const requiredSite = "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true";
const fetchWorkday = async (previousJobs?: Job[]) =>
  (await workdayProvider.fetchJobs({ url: workdayProvider.defaultUrl, fetchedAt, previousJobs })).filter((job) => job !== null);

test("Workday reads only its own posted-on wording as a date", async (t) => {
  useWorkdaySites(t, `${optionalSite}|false`);
  const now = fetchedAt.toISOString();
  const expected: Array<[postedOn: unknown, postedAt: string]> = [
    ["Posted Today", now],
    ["Just posted", now],
    ["Posted Yesterday", "2026-09-11T12:00:00.000Z"],
    ["Updated today, posted yesterday", "2026-09-11T12:00:00.000Z"],
    ["Posted 3 Days Ago", "2026-09-09T12:00:00.000Z"],
    ["Posted 30+ Days Ago", "2026-08-13T12:00:00.000Z"],
    ["Posted 2 Weeks Ago", "2026-08-29T12:00:00.000Z"],
    ["Posted 1 Month Ago", "2026-08-13T12:00:00.000Z"],
    ...["Posted 3", "3", 3, "Posted 1/2", "Posted 2024", "12/25/2026", "Posted on December 25, 2027", "5 days ago",
      "Posted 2 hours ago", "2026-09-01", ""].map((postedOn): [unknown, string] => [postedOn, now])
  ];
  t.mock.method(globalThis, "fetch", async () => workdaySearchResponse(expected.map(([postedOn], index) => (
    { ...detailPosting, externalPath: `/job/Chicago/Endpoint-Engineer_R${index}`, postedOn }
  ))));
  const jobs = await fetchWorkday();
  assert.deepEqual(jobs.map((job, index) => [expected[index]?.[0], job.postedAt]), expected);
});

test("Workday accepts only its known workplace labels", async (t) => {
  useWorkdaySites(t, requiredSite);
  const expected = [
    ["Remote", "Remote"], ["HYBRID", "Hybrid"], ["Onsite", "On-site"], ["On-Site", "On-site"], ["On Site", "On-site"],
    ["Re mote", "On-site"], ["hy-brid", "On-site"], ["constructor", "On-site"]
  ];
  t.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") {
      return workdaySearchResponse(expected.map((_, index) => (
        { ...detailPosting, externalPath: `/job/Chicago/Endpoint-Engineer_R${index}` }
      )));
    }
    const remoteType = expected[Number(String(input).split("_R").at(-1))]?.[0];
    return Response.json({ jobPostingInfo: { ...validDetail, location: "Chicago, IL", remoteType } });
  });
  const jobs = await fetchWorkday();
  assert.deepEqual(jobs.map((job, index) => [expected[index]?.[0], job.workplace]), expected);
});

test("Workday location slugs split on hyphens and underscores, not on encoded spaces", async (t) => {
  useWorkdaySites(t, `${optionalSite}|false`);
  const expected = [
    ["Austin-TX/Engineer_R0", "Austin, TX"],
    ["US-TX-Fort-Worth/Engineer_R1", "Fort Worth, TX"],
    ["Charleston_West_Virginia/Engineer_R2", "Charleston, WV"],
    ["West-Virginia/Engineer_R3", "West Virginia"],
    ["Fort%20Worth-TX/Engineer_R4", "Fort Worth, TX"],
    ["Albany-New%20York/Engineer_R5", "Albany, NY"],
    ["Austin%20TX/Engineer_R6", "Austin Tx"],
    ["US%20TX%20Austin/Engineer_R7", "Us Tx Austin"],
    ["Charleston%20West%20Virginia/Engineer_R8", "Charleston West Virginia"],
    ["%20/Austin-TX_R9", "Austin Tx R9"]
  ];
  t.mock.method(globalThis, "fetch", async () => workdaySearchResponse(expected.map(([path]) => (
    { ...detailPosting, externalPath: `/job/${path}`, locationsText: "2 Locations" }
  ))));
  const jobs = await fetchWorkday();
  assert.deepEqual(jobs.map((job, index) => [expected[index]?.[0], job.location]), expected);
});

const cyclicCause = new Error("socket");
cyclicCause.cause = cyclicCause;
const coded = (code: string) => Object.assign(new Error("connect"), { code });
for (const [label, error, requests] of [
  ["a TypeError caused by a named timeout", new TypeError("fetch failed", { cause: { name: "HeadersTimeoutError" } }), 2],
  ["a TypeError caused by a plain timeout code", new TypeError("fetch failed", { cause: { code: "ETIMEDOUT" } }), 2],
  ["a TypeError caused by a list of timeouts", new TypeError("fetch failed", { cause: { errors: [{ code: "ETIMEDOUT" }] } }), 2],
  ["a TypeError with a nested timeout", new TypeError("fetch failed", { cause: new Error("socket", { cause: coded("ETIMEDOUT") }) }), 2],
  ["a TypeError with a cyclic cause", new TypeError("fetch failed", { cause: cyclicCause }), 1],
  ["an Error that is not from fetch", coded("ETIMEDOUT"), 1],
  ["a SyntaxError that is not from the body", new SyntaxError("Unexpected token"), 1]
] as const) {
  test(`Workday ${requests === 2 ? "retries" : "does not retry"} ${label}`, async (t) => {
    useWorkdaySites(t, requiredSite);
    let searches = 0;
    t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ jobPostingInfo: validDetail });
      searches += 1;
      if (searches === 1) throw error;
      return workdaySearchResponse([detailPosting]);
    });
    if (requests === 2) assert.equal((await fetchWorkday()).length, 1);
    else await assert.rejects(fetchWorkday(), (failure: Error) => failure.cause === error);
    assert.equal(searches, requests);
  });
}

test("Workday ignores an infinite Retry-After and follows its own schedule", async (t) => {
  useWorkdaySites(t, requiredSite);
  process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS = "7";
  const delays: unknown[] = [];
  t.mock.method(globalThis, "setTimeout", (resolve: () => void, delay: number) => {
    delays.push(delay);
    queueMicrotask(resolve);
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ jobPostingInfo: validDetail });
    return delays.length === 0
      ? new Response(null, { status: 429, headers: { "retry-after": "Infinity" } })
      : workdaySearchResponse([detailPosting]);
  });
  assert.equal((await fetchWorkday()).length, 1);
  assert.deepEqual(delays, [7]);
});

test("Workday names the posting whose closed detail arrives past the deadline", async (t) => {
  useWorkdaySites(t, requiredSite);
  let now = 0;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    if (init?.method === "POST") return workdaySearchResponse([detailPosting]);
    now = 120_000;
    return new Response(null, { status: 404 });
  });
  await assert.rejects(fetchWorkday(), (error: unknown) => (
    error instanceof WorkdayDetailError && error.message.includes(detailPosting.externalPath) && /deadline/.test(error.message)
  ));
});

test("Workday labels a body that is not JSON", async (t) => {
  useWorkdaySites(t, requiredSite);
  t.mock.method(globalThis, "fetch", async () => new Response("<!DOCTYPE html>"));
  await assert.rejects(fetchWorkday(), /query Endpoint failed: Workday returned a non-JSON response: /);
});
