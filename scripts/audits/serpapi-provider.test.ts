import assert from "node:assert/strict";
import test from "node:test";

import type { Job } from "../../src/types/job";
import { serpApiProvider } from "../job-refresh/providers/serpapi";
import { runProvider } from "./refresh-run";
import { publishSerpApiJob } from "./serpapi-job";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

test("SerpAPI does not classify explicit onsite Florence KY listings as Remote", async () => {
  const job = await publishSerpApiJob({
    job_id: "gohpt-florence-ky-senior-windows-endpoint-engineer",
    title: "Senior Windows Endpoint Engineer – MECM/SCCM & Test Lab",
    company_name: "GoHPT",
    location: "Florence, KY",
    description: [
      "We are seeking an experienced Senior Windows Endpoint Engineer to support enterprise Windows endpoint testing, validation, and MECM/SCCM test lab operations.",
      "This position requires full-time onsite support in Florence, KY. This is not a remote or hybrid position.",
      "Ability to Commute: Florence, KY 41042 (Required)",
      "Work Location: In person"
    ].join("\n\n"),
    extensions: ["Work from home", "Full-time"],
    detected_extensions: {
      work_from_home: true,
      schedule_type: "Full-time"
    },
    apply_options: [{
      title: "Indeed",
      link: "https://www.indeed.com/viewjob?jk=27de25e3f30f2c6f"
    }]
  }, "endpoint engineer", new Date("2026-08-27T14:58:25.134Z"));

  assert.ok(job);
  assert.equal(job.workplace, "On-site");
  assert.equal(job.location, "Florence, KY");
});

test("SerpAPI applies verified location corrections without changing stable job IDs", async () => {
  const job = await publishSerpApiJob({
    job_id: "lowes-technology-operations-engineer",
    title: "Technology Operations Engineer",
    company_name: "Lowes",
    location: "Mooresville, IN",
    description: "Manage Windows and macOS endpoint infrastructure for enterprise systems.",
    apply_options: [{
      title: "Talents By Vaia",
      link: "https://talents.vaia.com/companies/lowes/technology-operations-engineer-37989628/?utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic"
    }]
  }, "technology operations engineer", new Date("2026-07-28T11:58:27.732Z"));

  assert.ok(job);
  assert.equal(job.location, "Mooresville, NC");
  assert.equal(job.mapLocation?.label, "Mooresville, NC");
  assert.equal(
    job.id,
    "serpapi-lowes-mooresville-in-technology-operations-engineer-9d8166ab84"
  );
});

test("SerpAPI preserves successful query results when a later query fails", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  let requestCount = 0;

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_QUERIES = "endpoint engineer,intune engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  globalThis.fetch = async () => {
    requestCount += 1;

    if (requestCount === 1) {
      return Response.json({
        jobs_results: [
          {
            job_id: "endpoint-123",
            title: "Endpoint Engineer",
            company_name: "Example Company",
            location: "Remote",
            description: "Manage Microsoft Intune, Windows endpoints, and device automation.",
            apply_options: [{
              title: "Example Company",
              link: "https://example.com/jobs/endpoint-123"
            }]
          },
          {
            job_id: "unrelated-456",
            title: "Account Executive",
            company_name: "Example Company",
            location: "Remote",
            description: "Sell enterprise software subscriptions.",
            apply_options: [{
              title: "Example Company",
              link: "https://example.com/jobs/unrelated-456"
            }]
          }
        ]
      });
    }

    return Response.json({ error: "Your account has run out of searches." });
  };

  let jobs;
  try {
    jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.equal(requestCount, 2);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.title, "Endpoint Engineer");
});

test("SerpAPI still fails when no query returns successfully", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_QUERIES = "endpoint engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  globalThis.fetch = async () => new Response('{"error":"Your account has run out of searches."}', {
    status: 429,
    statusText: "Too Many Requests"
  });

  try {
    await assert.rejects(
      serpApiProvider.fetchJobs({
        url: serpApiProvider.defaultUrl,
        fetchedAt: new Date("2026-07-15T12:00:00.000Z")
      }),
      /429 Too Many Requests.*run out of searches/
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
});

test("SerpAPI searches configured markets and city-specific locations", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const requestUrls: URL[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_US_QUERIES = "endpoint engineer";
  process.env.JOB_SERPAPI_AU_QUERIES = "endpoint engineer";
  process.env.JOB_SERPAPI_AU_LOCATIONS = "Sydney, Australia|Melbourne, Australia";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const country = url.searchParams.get("gl") ?? "unknown";
    requestUrls.push(url);

    return Response.json({
      jobs_results: [{
        job_id: `endpoint-${country}`,
        title: "Endpoint Engineer",
        company_name: "Example Company",
        location: country === "au" ? "Sydney, Australia" : "Austin, TX",
        description: "Manage Microsoft Intune and Windows endpoints.",
        detected_extensions: { salary: "$120K–$140K a year" },
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/endpoint-${country}`
        }]
      }]
    });
  };

  let jobs;
  try {
    jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.equal(jobs.length, 3);
  assert.deepEqual(jobs.map((job) => ({
    currency: job?.salary?.currency,
    max: job?.salary?.max,
    min: job?.salary?.min
  })), [
    { currency: "USD", max: 140_000, min: 120_000 },
    { currency: "AUD", max: 140_000, min: 120_000 },
    { currency: "AUD", max: 140_000, min: 120_000 }
  ]);
  assert.deepEqual(
    requestUrls.map((url) => ({
      domain: url.searchParams.get("google_domain"),
      gl: url.searchParams.get("gl"),
      hl: url.searchParams.get("hl"),
      location: url.searchParams.get("location")
    })),
    [
      { domain: "google.com", gl: "us", hl: "en", location: "United States" },
      { domain: "google.com.au", gl: "au", hl: "en", location: "Sydney, Australia" },
      { domain: "google.com.au", gl: "au", hl: "en", location: "Melbourne, Australia" }
    ]
  );
});

test("SerpAPI allocates searches from market-specific query pools", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const searches: string[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_QUERIES = "fallback endpoint engineer";
  process.env.JOB_SERPAPI_US_QUERIES = "endpoint engineer,desktop engineer,jamf engineer";
  process.env.JOB_SERPAPI_AU_QUERIES = "intune engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  process.env.JOB_SERPAPI_MAX_SEARCHES_PER_RUN = "4";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const country = url.searchParams.get("gl") ?? "unknown";
    const query = url.searchParams.get("q") ?? "unknown";
    const key = `${query}/${country}`;
    searches.push(key);

    return Response.json({
      jobs_results: [{
        job_id: key,
        title: "Endpoint Engineer",
        company_name: "Example Company",
        location: country === "au" ? "Sydney, Australia" : "Austin, TX",
        description: "Manage Microsoft Intune and Windows endpoints.",
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/${encodeURIComponent(key)}`
        }]
      }]
    });
  };

  try {
    await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-16T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(searches, [
    "endpoint engineer/us",
    "intune engineer/au",
    "desktop engineer/us",
    "jamf engineer/us"
  ]);
});

test("SerpAPI rotates a bounded US query batch across runs", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const searches: string[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_US_QUERIES = "query one,query two,query three,query four";
  process.env.JOB_SERPAPI_US_QUERY_LIMIT = "2";
  process.env.JOB_SERPAPI_AU_QUERIES = "endpoint engineer";
  process.env.JOB_SERPAPI_AU_LOCATIONS = "Sydney, Australia|Melbourne, Australia";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  process.env.JOB_SERPAPI_MAX_SEARCHES_PER_RUN = "4";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const country = url.searchParams.get("gl") ?? "unknown";
    const query = url.searchParams.get("q") ?? "unknown";
    const location = url.searchParams.get("location") ?? "unknown";
    searches.push(`${query}/${country}/${location}`);

    return Response.json({
      jobs_results: [{
        job_id: `${query}-${country}-${location}`,
        title: "Endpoint Engineer",
        company_name: "Example Company",
        location,
        description: "Manage Microsoft Intune and Windows endpoints.",
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/${encodeURIComponent(`${query}-${country}-${location}`)}`
        }]
      }]
    });
  };

  try {
    for (const rotationIndex of [0, 1, 2]) {
      process.env.JOB_SERPAPI_ROTATION_INDEX = String(rotationIndex);
      await serpApiProvider.fetchJobs({
        url: serpApiProvider.defaultUrl,
        fetchedAt: new Date("2026-07-16T12:00:00.000Z")
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(searches, [
    "query one/us/United States",
    "endpoint engineer/au/Sydney, Australia",
    "query two/us/United States",
    "endpoint engineer/au/Melbourne, Australia",
    "query three/us/United States",
    "endpoint engineer/au/Sydney, Australia",
    "query four/us/United States",
    "endpoint engineer/au/Melbourne, Australia",
    "query one/us/United States",
    "endpoint engineer/au/Sydney, Australia",
    "query two/us/United States",
    "endpoint engineer/au/Melbourne, Australia"
  ]);
});

test("SerpAPI preserves numeric bounds from explicit Australian salary labels", async () => {
  const jobs: Array<Job | null> = [];
  for (const [index, salary] of ["AUD 120K–140K a year", "A$120K–A$140K a year"].entries()) {
    jobs.push(await publishSerpApiJob({
      job_id: `endpoint-au-${index}`,
      title: "Endpoint Engineer",
      company_name: "Example Company",
      location: "Sydney, Australia",
      description: "Manage Microsoft Intune and Windows endpoints.",
      detected_extensions: { salary },
      apply_options: [{
        title: "Example Company",
        link: `https://example.com/jobs/endpoint-au-${index}`
      }]
    }, "endpoint engineer", new Date("2026-07-15T12:00:00.000Z"), "au"));
  }

  assert.deepEqual(jobs.map((job) => job?.salary), [
    { currency: "AUD", currencySource: "source", label: "AUD 120K–140K a year", max: 140_000, min: 120_000 },
    { currency: "AUD", currencySource: "source", label: "A$120K–A$140K a year", max: 140_000, min: 120_000 }
  ]);
});

test("SerpAPI applies its request cap fairly across configured countries", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const searches: string[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_QUERIES = "endpoint engineer,intune engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  process.env.JOB_SERPAPI_MAX_SEARCHES_PER_RUN = "3";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const country = url.searchParams.get("gl") ?? "unknown";
    const query = url.searchParams.get("q") ?? "unknown";
    const key = `${query}/${country}`;
    searches.push(key);

    return Response.json({
      jobs_results: [{
        job_id: key,
        title: query === "intune engineer" ? "Intune Engineer" : "Endpoint Engineer",
        company_name: "Example Company",
        location: country === "au" ? "Sydney, Australia" : "Austin, TX",
        description: "Manage Microsoft Intune and Windows endpoints.",
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/${encodeURIComponent(key)}`
        }]
      }]
    });
  };

  let jobs;
  try {
    jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.equal(jobs.length, 3);
  assert.deepEqual(searches, [
    "endpoint engineer/us",
    "endpoint engineer/au",
    "intune engineer/us"
  ]);
});

test("SerpAPI continues with later queries after a transient market request fails", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const searchedCountries: string[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_QUERIES = "endpoint engineer,intune engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const country = url.searchParams.get("gl") ?? "unknown";
    searchedCountries.push(country);

    if (country === "us") {
      return new Response("upstream unavailable", {
        status: 503,
        statusText: "Service Unavailable"
      });
    }

    const query = url.searchParams.get("q") ?? "unknown";
    return Response.json({
      jobs_results: [{
        job_id: `${query}-au`,
        title: query === "intune engineer" ? "Intune Engineer" : "Endpoint Engineer",
        company_name: "Example Company",
        location: "Sydney, Australia",
        description: "Manage Microsoft Intune and Windows endpoints.",
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/${encodeURIComponent(query)}-au`
        }]
      }]
    });
  };

  let jobs;
  try {
    jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(searchedCountries, ["us", "au", "us", "au"]);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0]?.location, "Sydney, Australia");
});

test("SerpAPI quota preflight preserves the configured monthly reserve", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const searches: string[] = [];
  let accountRequests = 0;
  let remainingSearches = 102;

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_QUERIES = "endpoint engineer,intune engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "1";
  process.env.JOB_SERPAPI_MAX_SEARCHES_PER_RUN = "28";
  process.env.JOB_SERPAPI_MONTHLY_RESERVE = "100";
  process.env.JOB_SERPAPI_QUOTA_PREFLIGHT = "true";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));

    if (url.pathname === "/account.json") {
      accountRequests += 1;
      return Response.json({ plan_searches_left: remainingSearches });
    }

    const country = url.searchParams.get("gl") ?? "unknown";
    const query = url.searchParams.get("q") ?? "unknown";
    const key = `${query}/${country}`;
    searches.push(key);

    return Response.json({
      jobs_results: [{
        job_id: key,
        title: query === "intune engineer" ? "Intune Engineer" : "Endpoint Engineer",
        company_name: "Example Company",
        location: country === "au" ? "Sydney, Australia" : "Austin, TX",
        description: "Manage Microsoft Intune and Windows endpoints.",
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/${encodeURIComponent(key)}`
        }]
      }]
    });
  };

  let jobs;
  let stoppedJobs;
  try {
    jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
    remainingSearches = 100;
    stoppedJobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.equal(accountRequests, 2);
  assert.equal(jobs.length, 2);
  assert.equal(stoppedJobs.length, 0);
  assert.deepEqual(searches, ["endpoint engineer/us", "endpoint engineer/au"]);
});

test("SerpAPI gives every country a first page before spending on pagination", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const searches: string[] = [];

  process.env.SERPAPI_API_KEY = "test-key";
  process.env.JOB_SERPAPI_COUNTRIES = "us,au";
  process.env.JOB_SERPAPI_QUERIES = "endpoint engineer";
  process.env.JOB_SERPAPI_MAX_PAGES = "2";
  process.env.JOB_SERPAPI_MAX_SEARCHES_PER_RUN = "2";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const country = url.searchParams.get("gl") ?? "unknown";
    const page = url.searchParams.has("next_page_token") ? 2 : 1;
    const key = `${country}/page-${page}`;
    searches.push(key);

    return Response.json({
      jobs_results: [{
        job_id: key,
        title: "Endpoint Engineer",
        company_name: "Example Company",
        location: country === "au" ? "Sydney, Australia" : "Austin, TX",
        description: "Manage Microsoft Intune and Windows endpoints.",
        apply_options: [{
          title: "Example Company",
          link: `https://example.com/jobs/${key}`
        }]
      }],
      serpapi_pagination: { next_page_token: `${country}-next` }
    });
  };

  try {
    await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(searches, ["us/page-1", "au/page-1"]);
});

const endpointJob = {
  job_id: "endpoint",
  title: "Endpoint Engineer",
  company_name: "Example Company",
  location: "Remote",
  description: "Manage Microsoft Intune and Windows endpoints.",
  share_link: "https://example.com/jobs/endpoint"
};

/** The search URLs a run sends, and the jobs it keeps, when only `env` is configured. */
async function runWith(env: Record<string, string>, respond: (url: URL, index: number) => object = () => ({})) {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const urls: URL[] = [];
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("JOB_SERPAPI_")) delete process.env[key];
  }
  Object.assign(process.env, { SERPAPI_API_KEY: "test-key", JOB_SERPAPI_QUERIES: "endpoint engineer", ...env });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    urls.push(url);
    return Response.json(respond(url, urls.length - 1));
  };
  try {
    const jobs = await serpApiProvider.fetchJobs({
      url: serpApiProvider.defaultUrl,
      fetchedAt: new Date("2026-07-15T12:00:00.000Z")
    });
    return { urls, jobs };
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
}

test("SerpAPI single-market settings apply when no countries are configured", async () => {
  const marketParams = ({ searchParams }: URL) =>
    ["google_domain", "gl", "hl", "location"].map((name) => searchParams.get(name));
  const settings = {
    JOB_SERPAPI_GL: "de",
    JOB_SERPAPI_HL: "de",
    JOB_SERPAPI_GOOGLE_DOMAIN: "google.de",
    JOB_SERPAPI_LOCATION: "Berlin, Germany",
    JOB_SERPAPI_DE_QUERIES: "intune engineer"
  };

  const byDefault = await runWith({});
  assert.deepEqual(byDefault.urls.map(marketParams), [["google.com", "us", "en", null]]);

  const configured = await runWith(settings);
  assert.deepEqual(configured.urls.map(marketParams), [["google.de", "de", "de", "Berlin, Germany"]]);
  assert.equal(configured.urls[0]?.searchParams.get("q"), "intune engineer", "the code also names the market's settings");

  const blank = await runWith({ JOB_SERPAPI_HL: "", JOB_SERPAPI_GOOGLE_DOMAIN: "", JOB_SERPAPI_LOCATION: "" });
  assert.deepEqual(blank.urls.map(marketParams), [["", "us", "", null]]);

  const presets = await runWith({ ...settings, JOB_SERPAPI_COUNTRIES: "gb" });
  assert.deepEqual(presets.urls.map(marketParams), [["google.co.uk", "uk", "en", "United Kingdom"]]);
});

test("SerpAPI fails a search whose error has no readable message", async () => {
  for (const error of [" ", [], "&nbsp;"]) {
    const { jobs } = await runWith({ JOB_SERPAPI_QUERIES: "endpoint engineer,intune engineer" }, (_url, index) =>
      index === 0 ? { error, jobs_results: [endpointJob] } : { jobs_results: [endpointJob] });
    assert.equal(jobs.length, 1, JSON.stringify(error));
  }
  await assert.rejects(runWith({}, () => ({ error: " " })), /SerpAPI returned an error/);
  for (const error of [null, "", false]) {
    assert.equal((await runWith({}, () => ({ error, jobs_results: [endpointJob] }))).jobs.length, 1);
  }
});

test("SerpAPI finishes every page of a round before the next query, one page per market at a time", async () => {
  const { urls } = await runWith({
    JOB_SERPAPI_COUNTRIES: "us,gb,ca",
    JOB_SERPAPI_QUERIES: "endpoint engineer,intune engineer",
    JOB_SERPAPI_GB_QUERIES: "endpoint engineer",
    JOB_SERPAPI_MAX_PAGES: "3"
  }, (url) => {
    const page = Number(url.searchParams.get("next_page_token") ?? 0);
    const isLastPage = url.searchParams.get("gl") === "ca" && page === 1;
    return {
      jobs_results: [endpointJob],
      serpapi_pagination: isLastPage ? {} : { next_page_token: String(page + 1) }
    };
  });

  assert.deepEqual(urls.map(({ searchParams }) =>
    [searchParams.get("q")?.split(" ")[0], searchParams.get("gl"), searchParams.get("next_page_token") ?? 0].join(" ")
  ), [
    "endpoint us 0", "endpoint uk 0", "endpoint ca 0",
    "endpoint us 1", "endpoint uk 1", "endpoint ca 1",
    "endpoint us 2", "endpoint uk 2",
    "intune us 0", "intune ca 0",
    "intune us 1", "intune ca 1",
    "intune us 2"
  ]);
});

test("SerpAPI cuts to the query limit when every query is pinned", async () => {
  const { urls } = await runWith({
    JOB_SERPAPI_QUERIES: "endpoint engineer,endpoint administrator,powershell administrator",
    JOB_SERPAPI_US_QUERY_LIMIT: "2",
    JOB_SERPAPI_ROTATION_INDEX: "5"
  });
  assert.deepEqual(urls.map(({ searchParams }) => searchParams.get("q")), ["endpoint engineer", "endpoint administrator"]);
});

test("SerpAPI keeps a job, and its next page, when a list stands in for its detected extensions", async () => {
  const { urls, jobs } = await runWith({ JOB_SERPAPI_MAX_PAGES: "2" }, () => ({
    jobs_results: [{ ...endpointJob, detected_extensions: [] }],
    serpapi_pagination: { next_page_token: "next" }
  }));
  assert.equal(urls.length, 2);
  assert.equal(jobs.filter(Boolean).length, 2);
});

test("SerpAPI skips a listing without a usable link and keeps the rest of its paid page", async () => {
  for (const unusable of [{}, { apply_options: [{ link: "not a url" }], share_link: "//broken" }]) {
    const { urls, jobs } = await runWith({ JOB_SERPAPI_MAX_PAGES: "2" }, (_url, index) => ({
      jobs_results: [{ ...endpointJob, share_link: undefined, ...unusable }, endpointJob],
      serpapi_pagination: index === 0 ? { next_page_token: "next" } : {}
    }));
    assert.equal(urls.length, 2);
    assert.deepEqual(jobs.map((job) => job?.title), [endpointJob.title, endpointJob.title]);
  }
});

test("SerpAPI ends its run on a spent quota, not on a failure whose text mentions 429", async () => {
  const searchesWhenSecondFails = async (fail: () => Response) => {
    let sent = 0;
    const { requests } = await runProvider(serpApiProvider, {
      env: {
        SERPAPI_API_KEY: "test-key",
        JOB_SERPAPI_QUOTA_PREFLIGHT: "false",
        JOB_SERPAPI_COUNTRIES: undefined,
        JOB_SERPAPI_MAX_SEARCHES_PER_RUN: undefined,
        JOB_SERPAPI_QUERIES: "intune,jamf,endpoint,mdm"
      },
      respond: () => (sent += 1) === 2 ? fail() : { jobs_results: [] }
    });
    return requests.length;
  };
  const failure = (status: number, body: string) => () => new Response(body, { status });
  assert.equal(await searchesWhenSecondFails(failure(429, "")), 2);
  assert.equal(await searchesWhenSecondFails(failure(500, "Your account has run out of searches.")), 2);
  assert.equal(await searchesWhenSecondFails(failure(500, "request id 14291 failed")), 4);
  assert.equal(await searchesWhenSecondFails(failure(500, "upstream said 429 today")), 4);
  assert.equal(await searchesWhenSecondFails(() => { throw new Error("socket hang up after 429"); }), 4);
});
