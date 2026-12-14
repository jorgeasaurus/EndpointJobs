import assert from "node:assert/strict";
import test from "node:test";

import { publicJobBoardProviders } from "../job-refresh/providers/public-job-boards";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

const adzunaProvider = publicJobBoardProviders.find((provider) => provider.id === "adzuna");

test("Adzuna queries Singapore and India with per-country queries, SGD/INR currencies, and country-qualified locations", async () => {
  assert.ok(adzunaProvider);
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const requestUrls: URL[] = [];

  process.env.ADZUNA_APP_ID = "test-id";
  process.env.ADZUNA_APP_KEY = "test-key";
  process.env.JOB_ADZUNA_COUNTRIES = "sg,in";
  process.env.JOB_ADZUNA_SG_QUERIES = "endpoint engineer,intune engineer";
  process.env.JOB_ADZUNA_IN_QUERIES = "endpoint engineer";
  delete process.env.JOB_ADZUNA_SG_WHERE;
  delete process.env.JOB_ADZUNA_IN_WHERE;

  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requestUrls.push(url);
    const country = url.pathname.split("/")[4];

    if (country === "sg" && url.searchParams.get("what") === "endpoint engineer") {
      return Response.json({
        results: [
          {
            id: "sg-1",
            title: "Endpoint Engineer",
            company: { display_name: "Merlion Systems" },
            location: { display_name: "Central Region" },
            description: "Manage Microsoft Intune and macOS endpoints.",
            redirect_url: "https://www.adzuna.sg/details/sg-1",
            salary_min: 96000,
            salary_max: 120000
          },
          {
            id: "sg-2",
            title: "Jamf Engineer",
            company: { display_name: "Straits Tech" },
            location: { display_name: "Singapore" },
            description: "Manage Jamf Pro macOS fleet.",
            redirect_url: "https://www.adzuna.sg/details/sg-2"
          }
        ]
      });
    }

    if (country === "in") {
      return Response.json({
        results: [
          {
            id: "in-1",
            title: "Intune Endpoint Engineer",
            company: { display_name: "Deccan Tech" },
            location: { display_name: "Mumbai, Maharashtra" },
            description: "Manage Windows endpoints with Intune and SCCM.",
            redirect_url: "https://www.adzuna.in/details/in-1",
            salary_min: 1800000,
            salary_max: 2400000
          },
          {
            id: "in-2",
            title: "Desktop Engineer",
            company: { display_name: "Bengaluru Cloud" },
            location: { display_name: "Bengaluru, India" },
            description: "Manage enterprise Windows and macOS desktops with Intune.",
            redirect_url: "https://www.adzuna.in/details/in-2"
          }
        ]
      });
    }

    return Response.json({ results: [] });
  };

  let jobs;
  try {
    jobs = (await adzunaProvider.fetchJobs({
      url: adzunaProvider.defaultUrl,
      fetchedAt: new Date("2026-12-13T12:00:00.000Z")
    })).filter((job) => job !== null);
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(
    requestUrls.map((url) => ({
      country: url.pathname.split("/")[4],
      what: url.searchParams.get("what"),
      where: url.searchParams.get("where")
    })),
    [
      { country: "sg", what: "endpoint engineer", where: null },
      { country: "sg", what: "intune engineer", where: null },
      { country: "in", what: "endpoint engineer", where: null }
    ]
  );

  assert.deepEqual(
    jobs.map((job) => ({
      id: job.id,
      location: job.location,
      mapLabel: job.mapLocation?.label,
      currency: job.salary?.currency
    })),
    [
      { id: "adzuna-sg-1", location: "Central Region, Singapore", mapLabel: "Singapore", currency: "SGD" },
      { id: "adzuna-sg-2", location: "Singapore", mapLabel: "Singapore", currency: undefined },
      { id: "adzuna-in-1", location: "Mumbai, Maharashtra, India", mapLabel: "Mumbai, India", currency: "INR" },
      { id: "adzuna-in-2", location: "Bengaluru, India", mapLabel: "Bengaluru, India", currency: undefined }
    ]
  );
});
