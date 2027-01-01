import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { smartRecruitersProvider } from "../job-refresh/providers/smartrecruiters";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

test("SmartRecruiters skips malformed list entries without dropping the page", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  process.env.JOB_SMARTRECRUITERS_COMPANIES = "ExampleCompany";
  process.env.JOB_SMARTRECRUITERS_QUERIES = "endpoint";
  process.env.JOB_SMARTRECRUITERS_MAX_PAGES = "1";
  globalThis.fetch = async (input) => {
    const url = String(input);

    if (url.endsWith("/postings/endpoint-123")) {
      return Response.json({
        id: "endpoint-123",
        name: "Endpoint Engineer",
        releasedDate: "2026-07-10T00:00:00.000Z",
        location: { fullLocation: "Berlin, Germany" }
      });
    }

    return Response.json({
      content: [
        { placeholder: true },
        {
          id: "endpoint-123",
          name: "Endpoint Engineer",
          releasedDate: "2026-07-10T00:00:00.000Z",
          location: { fullLocation: "Berlin, Germany" }
        }
      ],
      limit: 100,
      offset: 0,
      totalFound: 2
    });
  };

  let jobs;
  try {
    jobs = await smartRecruitersProvider.fetchJobs({
      url: smartRecruitersProvider.defaultUrl,
      fetchedAt: new Date("2026-07-14T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.title, "Endpoint Engineer");
});

async function fetchPostings(t: TestContext, listing: object, detail: object = listing) {
  const originalEnv = { ...process.env };
  process.env.JOB_SMARTRECRUITERS_COMPANIES = "ExampleCompany";
  process.env.JOB_SMARTRECRUITERS_QUERIES = "endpoint";
  t.after(() => restoreProcessEnv(originalEnv));
  const posting = { id: "743", name: "Endpoint Engineer", releasedDate: "2026-07-10T00:00:00.000Z" };
  const requested: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(String(input));
    requested.push(pathname);
    return Response.json(pathname.endsWith("/postings")
      ? { content: [{ ...posting, ...listing }], limit: 100, offset: 0, totalFound: 1 }
      : { ...posting, ...detail });
  });
  const jobs = await smartRecruitersProvider.fetchJobs({
    url: smartRecruitersProvider.defaultUrl,
    fetchedAt: new Date("2026-07-14T12:00:00.000Z")
  });
  return { jobs: jobs.filter((job) => job !== null), requested };
}

test("SmartRecruiters cleans the posting ID before requesting or linking to it", async (t) => {
  const { jobs, requested } = await fetchPostings(t, { id: " 7&amp;43 " });
  assert.equal(requested.at(-1), "/v1/companies/ExampleCompany/postings/7%2643");
  assert.deepEqual(jobs.map((job) => job.sourceUrl), [
    "https://jobs.smartrecruiters.com/ExampleCompany/7%2643-endpoint-engineer"
  ]);
});

test("SmartRecruiters falls back to the UUID when a posting has no ID", async (t) => {
  const { jobs, requested } = await fetchPostings(t, { id: undefined, uuid: "u-1" });
  assert.equal(requested.at(-1), "/v1/companies/ExampleCompany/postings/u-1");
  assert.deepEqual(jobs.map((job) => job.sourceUrl), ["https://jobs.smartrecruiters.com/ExampleCompany/u-1-endpoint-engineer"]);
});

test("SmartRecruiters keeps the listing's ID when its detail has only a UUID", async (t) => {
  const { jobs } = await fetchPostings(t, {}, { id: undefined, uuid: "u-1", location: { fullLocation: "Berlin" } });
  assert.deepEqual(jobs.map(({ sourceUrl, location }) => [sourceUrl, location]), [
    ["https://jobs.smartrecruiters.com/ExampleCompany/743-endpoint-engineer", "Berlin"]
  ]);
});

test("SmartRecruiters does not request or publish a posting whose ID is blank", async (t) => {
  const { jobs, requested } = await fetchPostings(t, { id: "  " });
  assert.deepEqual(jobs, []);
  assert.equal(requested.length, 1);
});

test("SmartRecruiters does not publish a posting it cannot link to", async (t) => {
  const { jobs } = await fetchPostings(t, { company: { name: "", identifier: "" } });
  assert.deepEqual(jobs, []);
});

test("SmartRecruiters keeps a posting whose detail is exactly as old as the stale period", async (t) => {
  const { jobs } = await fetchPostings(t, {}, { releasedDate: "2026-05-30T12:00:00.000Z" });
  assert.deepEqual(jobs.map((job) => job.postedAt), ["2026-05-30T12:00:00.000Z"]);
});

test("SmartRecruiters drops a posting whose detail is older than the stale period", async (t) => {
  const { jobs } = await fetchPostings(t, {}, { releasedDate: "2026-05-30T11:59:59.999Z" });
  assert.deepEqual(jobs, []);
});
