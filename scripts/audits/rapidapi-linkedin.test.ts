import assert from "node:assert/strict";
import test from "node:test";

import { getRapidApiLinkedInLocationFilters } from "../job-refresh/high-volume-countries";
import { rapidApiLinkedInProvider } from "../job-refresh/providers/rapidapi-linkedin";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

test("LinkedIn primary location filter treats blank env as unset", () => {
  const originalEnv = { ...process.env };

  delete process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER;

  try {
    process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER = "";
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Remote"'
    ]);

    process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER = "   ";
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Remote"'
    ]);
  } finally {
    restoreProcessEnv(originalEnv);
  }
});

test("LinkedIn Spain location filter treats blank env as unset", () => {
  const originalEnv = { ...process.env };

  process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER =
    '"United States" OR "Germany" OR "Remote"';
  delete process.env.JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER;

  try {
    process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER = "";
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Germany" OR "Remote"'
    ]);

    process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER = "   ";
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Germany" OR "Remote"'
    ]);
  } finally {
    restoreProcessEnv(originalEnv);
  }
});

test("LinkedIn location filters keep US/EU/Remote separate from Spain, LATAM, Singapore, and India batches", () => {
  const originalEnv = { ...process.env };

  process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER =
    '"United States" OR "Germany" OR "Remote"';
  process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER =
    '"Spain" OR "Madrid" OR "Barcelona"';
  process.env.JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER =
    '"Ecuador" OR "Puerto Rico" OR "Caribbean"';
  process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER = '"Singapore"';
  process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER =
    '"India" OR "Bengaluru" OR "Hyderabad"';

  try {
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Germany" OR "Remote"',
      '"Spain" OR "Madrid" OR "Barcelona"',
      '"Ecuador" OR "Puerto Rico" OR "Caribbean"',
      '"Singapore"',
      '"India" OR "Bengaluru" OR "Hyderabad"'
    ]);
    assert.equal(
      getRapidApiLinkedInLocationFilters()[0]?.includes("Spain"),
      false
    );
    process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER = "   ";
    process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER = "";
    assert.deepEqual(getRapidApiLinkedInLocationFilters(), [
      '"United States" OR "Germany" OR "Remote"',
      '"Spain" OR "Madrid" OR "Barcelona"',
      '"Ecuador" OR "Puerto Rico" OR "Caribbean"'
    ]);
  } finally {
    restoreProcessEnv(originalEnv);
  }
});

test("LinkedIn searches each title against primary, Spain, LATAM, Singapore, and India batches", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const urls: URL[] = [];

  process.env.RAPIDAPI_LINKEDIN_JOBS_KEY = "test-key";
  process.env.JOB_RAPIDAPI_LINKEDIN_TITLE_FILTERS = "Endpoint Engineer";
  process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER =
    '"United States" OR "Remote"';
  process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER =
    '"Spain" OR "Madrid"';
  process.env.JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER =
    '"Ecuador" OR "Caribbean"';
  process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER = '"Singapore"';
  process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER =
    '"India" OR "Bengaluru"';
  process.env.JOB_RAPIDAPI_LINKEDIN_LIMIT = "25";
  process.env.JOB_RAPIDAPI_LINKEDIN_MAX_PAGES = "1";
  globalThis.fetch = async (input) => {
    urls.push(new URL(String(input)));
    return Response.json([]);
  };

  try {
    await rapidApiLinkedInProvider.fetchJobs({
      url: rapidApiLinkedInProvider.defaultUrl,
      fetchedAt: new Date("2026-08-30T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.equal(urls.length, 5);
  assert.equal(urls[0]?.searchParams.get("limit"), "25");
  assert.equal(
    urls[0]?.searchParams.get("location_filter"),
    '"United States" OR "Remote"'
  );
  assert.equal(
    urls[1]?.searchParams.get("location_filter"),
    '"Spain" OR "Madrid"'
  );
  assert.equal(
    urls[2]?.searchParams.get("location_filter"),
    '"Ecuador" OR "Caribbean"'
  );
  assert.equal(
    urls[3]?.searchParams.get("location_filter"),
    '"Singapore"'
  );
  assert.equal(
    urls[4]?.searchParams.get("location_filter"),
    '"India" OR "Bengaluru"'
  );
});

test("LinkedIn preserves encoded literal placeholders through normalization", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.RAPIDAPI_LINKEDIN_JOBS_KEY = "test-key";
  process.env.JOB_RAPIDAPI_LINKEDIN_TITLE_FILTERS = "Endpoint Engineer";
  process.env.JOB_RAPIDAPI_LINKEDIN_LOCATION_FILTER = "United States";
  delete process.env.JOB_RAPIDAPI_LINKEDIN_SPAIN_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_LATAM_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_SINGAPORE_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_INDIA_LOCATION_FILTER;
  delete process.env.JOB_RAPIDAPI_LINKEDIN_GROWTH_LOCATION_FILTER;
  process.env.JOB_RAPIDAPI_LINKEDIN_MAX_PAGES = "1";
  globalThis.fetch = async () => Response.json([{
    title: "Endpoint Engineer",
    company: "Example",
    url: "https://example.com/jobs/1",
    location: "Remote",
    description: `<p>Manage Intune endpoints using &#60;device&#62; placeholders.</p><p>${"Automate Windows endpoint deployment and compliance. ".repeat(12)}</p>`
  }]);

  try {
    const [job] = await rapidApiLinkedInProvider.fetchJobs({
      url: rapidApiLinkedInProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z")
    });
    assert.match(job?.description ?? "", /<device>/);
    assert.match(job?.description ?? "", /placeholders\.\n\nAutomate Windows/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
});

/** The search URLs a one-location run sends when only `env` is configured. */
async function requestsWith(env: Record<string, string>) {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const urls: URL[] = [];
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("JOB_RAPIDAPI_LINKEDIN_")) delete process.env[key];
  }
  Object.assign(process.env, {
    RAPIDAPI_LINKEDIN_JOBS_KEY: "test-key",
    JOB_RAPIDAPI_LINKEDIN_TITLE_FILTERS: "MDM",
    ...env
  });
  globalThis.fetch = async (input) => {
    urls.push(new URL(String(input)));
    return Response.json([]);
  };
  try {
    await rapidApiLinkedInProvider.fetchJobs({
      url: rapidApiLinkedInProvider.defaultUrl,
      fetchedAt: new Date("2026-09-12T12:00:00Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
  return urls;
}

test("LinkedIn asks for text descriptions unless another type is configured", async () => {
  const [byDefault] = await requestsWith({});
  assert.equal(byDefault?.searchParams.get("description_type"), "text");

  for (const type of ["html", ""]) {
    const [url] = await requestsWith({ JOB_RAPIDAPI_LINKEDIN_DESCRIPTION_TYPE: type });
    assert.equal(url?.searchParams.get("description_type"), type);
  }
});

test("LinkedIn quotes a title filter unless it already starts and ends with a quote", async () => {
  const urls = await requestsWith({ JOB_RAPIDAPI_LINKEDIN_TITLE_FILTERS: 'MDM,"Jamf Engineer","Open,"' });
  assert.deepEqual(
    urls.map(({ searchParams }) => searchParams.get("title_filter")),
    ['"MDM"', '"Jamf Engineer"', '""Open"', '"']
  );
});
