import assert from "node:assert/strict";
import test from "node:test";

import { qualifyLocationForCountry } from "../job-refresh/country-location";
import { partitionJobCountryCodes } from "../job-refresh/high-volume-countries";
import { theirStackProvider } from "../job-refresh/providers/theirstack";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

test("TheirStack splits US/EU, Spain, LATAM, Singapore, and India country codes into separate limit batches", () => {
  assert.deepEqual(
    partitionJobCountryCodes(["US", "CH", "IT", "ES", "FR", "DE", "BR", "AR", "MX", "EC", "PR", "SG", "IN"]),
    [
      ["US", "CH", "IT", "FR", "DE"],
      ["ES"],
      ["BR", "AR", "MX", "EC", "PR"],
      ["SG"],
      ["IN"]
    ]
  );
  assert.deepEqual(partitionJobCountryCodes(["US", "DE"]), [["US", "DE"]]);
  assert.deepEqual(partitionJobCountryCodes(["ES"]), [["ES"]]);
  assert.deepEqual(partitionJobCountryCodes(["AR", "EC", "DO"]), [["AR", "EC", "DO"]]);
  assert.deepEqual(partitionJobCountryCodes(["SG", "IN"]), [["SG"], ["IN"]]);
});

test("TheirStack role search posts one request per country batch", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const bodies: Array<Record<string, unknown>> = [];

  process.env.THEIRSTACK_API_KEY = "test-key";
  process.env.JOB_THEIRSTACK_TITLE_QUERIES = "endpoint engineer";
  process.env.JOB_THEIRSTACK_COMPANY_NAMES = " ";
  process.env.JOB_THEIRSTACK_COUNTRY_CODES = "US,DE,ES,BR,AR,EC";
  process.env.JOB_THEIRSTACK_LIMIT = "25";
  process.env.JOB_THEIRSTACK_MAX_PAGES = "1";
  globalThis.fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Response.json({ data: [] });
  };

  try {
    await theirStackProvider.fetchJobs({
      url: theirStackProvider.defaultUrl,
      fetchedAt: new Date("2026-08-30T12:00:00.000Z")
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }

  assert.deepEqual(
    bodies.map((body) => body.job_country_code_or),
    [
      ["US", "DE"],
      ["ES"],
      ["BR", "AR", "EC"]
    ]
  );
  assert.equal(bodies[0]?.limit, 25);
  assert.equal(bodies[1]?.limit, 25);
  assert.equal(bodies[2]?.limit, 25);
});

test("TheirStack normalizes IN and SG country codes to India and Singapore", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  Object.assign(process.env, {
    THEIRSTACK_API_KEY: "test-key",
    JOB_THEIRSTACK_TITLE_QUERIES: "endpoint engineer",
    JOB_THEIRSTACK_COMPANY_NAMES: " ",
    JOB_THEIRSTACK_COUNTRY_CODES: "SG,IN",
    JOB_THEIRSTACK_MAX_PAGES: "1"
  });

  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { job_country_code_or?: string[] };
    const country = body.job_country_code_or?.[0];
    if (country === "SG") {
      return Response.json({
        data: [
          {
            id: "sg-1",
            job_title: "Endpoint Engineer",
            company: "Merlion Tech",
            city: "Singapore",
            country_code: "SG",
            final_url: "https://example.com/jobs/sg-1",
            description: "Manage Intune and Jamf endpoints across Windows and macOS fleets."
          },
          {
            id: "sg-2",
            job_title: "Intune Engineer",
            company: "Marina Systems",
            short_location: "Singapore, SG",
            country_code: "SG",
            final_url: "https://example.com/jobs/sg-2",
            description: "Manage Intune endpoints across Windows devices."
          },
          {
            id: "sg-3",
            job_title: "Jamf Engineer",
            company: "Sentosa IT",
            long_location: "Central Region",
            country_code: "SG",
            final_url: "https://example.com/jobs/sg-3",
            description: "Manage Jamf Pro endpoints across macOS devices."
          },
          {
            id: "sg-4",
            job_title: "MDM Engineer",
            company: "Harbour Cloud",
            locations: [{ display_name: "SG", country_code: "SG" }],
            country_code: "SG",
            final_url: "https://example.com/jobs/sg-4",
            description: "Manage Intune and Jamf MDM fleets."
          }
        ]
      });
    }

    return Response.json({
      data: [
        {
          id: "in-1",
          job_title: "Endpoint Engineer",
          company: "Deccan Cloud",
          city: "Mumbai",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-1",
          description: "Manage Microsoft Intune and SCCM endpoints."
        },
        {
          id: "in-2",
          job_title: "Intune Engineer",
          company: "Bengaluru Corp",
          short_location: "Bengaluru, IN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-2",
          description: "Manage Microsoft Intune endpoints."
        },
        {
          id: "in-3",
          job_title: "Desktop Engineer",
          company: "Pune Systems",
          long_location: "Pune, Maharashtra",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-3",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-4",
          job_title: "Endpoint Administrator",
          company: "Multi City Tech",
          locations: [
            { display_name: "Hyderabad, IN", country_code: "IN" },
            { display_name: "Austin, TX", country_code: "US" }
          ],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-4",
          description: "Manage Windows and macOS endpoints with Intune."
        },
        {
          id: "in-5",
          job_title: "Client Platform Engineer",
          company: "Noida Cloud",
          cities: ["Noida", "Gurugram"],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-5",
          description: "Manage Jamf and Intune endpoints."
        },
        {
          id: "in-6",
          job_title: "SCCM Engineer",
          company: "Bare Code Systems",
          location: "IN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-6",
          description: "Manage Windows endpoints with SCCM and Intune."
        },
        {
          id: "in-7",
          job_title: "Endpoint Engineer",
          company: "Global Office Corp",
          long_location: "Bengaluru, IN; Austin, TX",
          locations: [
            { display_name: "Bengaluru, IN", country_code: "IN" },
            { display_name: "Austin, TX", country_code: "US" }
          ],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-7",
          description: "Manage Windows and macOS endpoints with Intune."
        },
        {
          id: "in-8",
          job_title: "Endpoint Engineer",
          company: "Mixed Direct Corp",
          long_location: "Bengaluru, IN; Austin, TX",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-8",
          description: "Manage Windows and macOS endpoints with Intune."
        },
        {
          id: "in-9",
          job_title: "Desktop Engineer",
          company: "Mixed Cities Corp",
          cities: ["Noida", "London"],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-9",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-10",
          job_title: "Intune Engineer",
          company: "Indiana Guard Corp",
          short_location: "Indianapolis, IN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-10",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-11",
          job_title: "Endpoint Engineer",
          company: "Carmel Guard Corp",
          short_location: "Carmel, IN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-11",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-12",
          job_title: "Endpoint Engineer",
          company: "Fort Wayne Guard Corp",
          long_location: "Bengaluru, India; Fort Wayne, IN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-12",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-13",
          job_title: "Intune Engineer",
          company: "Tamil Nadu Tech",
          short_location: "Chennai, TN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-13",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-14",
          job_title: "Intune Engineer",
          company: "Tamil Nadu Code Tech",
          short_location: "Chennai, TN, IN",
          country_code: "IN",
          final_url: "https://example.com/jobs/in-14",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-15",
          job_title: "Endpoint Engineer",
          company: "Indian Region Codes Corp",
          locations: [
            { display_name: "Dehradun, UK", country_code: "IN" },
            { display_name: "Chandigarh, CH", country_code: "IN" }
          ],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-15",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-16",
          job_title: "Desktop Engineer",
          company: "More Indian Regions Corp",
          locations: [
            { display_name: "Patna, BR", country_code: "IN" },
            { display_name: "Panaji, GA", country_code: "IN" }
          ],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-16",
          description: "Manage Windows endpoints with Intune."
        },
        {
          id: "in-17",
          job_title: "MDM Engineer",
          company: "Nagaland Uttarakhand Corp",
          locations: [
            { display_name: "Kohima, NL", country_code: "IN" },
            { display_name: "Dehradun, UT", country_code: "IN" }
          ],
          country_code: "IN",
          final_url: "https://example.com/jobs/in-17",
          description: "Manage Windows endpoints with Intune."
        }
      ]
    });
  };

  try {
    const jobs = (await theirStackProvider.fetchJobs({
      url: theirStackProvider.defaultUrl,
      fetchedAt: new Date("2026-12-13T12:00:00.000Z")
    })).filter((job) => job !== null);

    assert.deepEqual(
      jobs.map((job) => [job.id, job.location]),
      [
        ["theirstack-sg-1", "Singapore"],
        ["theirstack-sg-2", "Singapore"],
        ["theirstack-sg-3", "Central Region, Singapore"],
        ["theirstack-sg-4", "Singapore"],
        ["theirstack-in-1", "Mumbai, India"],
        ["theirstack-in-2", "Bengaluru, India"],
        ["theirstack-in-3", "Pune, Maharashtra, India"],
        ["theirstack-in-4", "Hyderabad, India; Austin, TX"],
        ["theirstack-in-5", "Noida, India; Gurugram, India"],
        ["theirstack-in-6", "India"],
        ["theirstack-in-7", "Bengaluru, India; Austin, TX"],
        ["theirstack-in-8", "Bengaluru, India; Austin, TX"],
        ["theirstack-in-9", "Noida; London"],
        ["theirstack-in-10", "Indianapolis, IN"],
        ["theirstack-in-11", "Carmel, IN"],
        ["theirstack-in-12", "Bengaluru, India; Fort Wayne, IN"],
        ["theirstack-in-13", "Chennai, TN, India"],
        ["theirstack-in-14", "Chennai, TN, India"],
        ["theirstack-in-15", "Dehradun, UK, India; Chandigarh, CH, India"],
        ["theirstack-in-16", "Patna, BR, India; Panaji, GA, India"],
        ["theirstack-in-17", "Kohima, NL, India; Dehradun, UT, India"]
      ]
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
});

test("TheirStack uses a non-negative integer maximum age or the default", async () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  const bodies: Array<Record<string, unknown>> = [];
  Object.assign(process.env, {
    THEIRSTACK_API_KEY: "test-key",
    JOB_THEIRSTACK_TITLE_QUERIES: "endpoint engineer",
    JOB_THEIRSTACK_COMPANY_NAMES: " ",
    JOB_THEIRSTACK_COUNTRY_CODES: "US",
    JOB_THEIRSTACK_MAX_PAGES: "1"
  });
  globalThis.fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Response.json({ data: [] });
  };
  try {
    for (const value of ["-1", "0", "2.5", "", "not-a-number", "Infinity", "7"]) {
      process.env.JOB_THEIRSTACK_MAX_AGE_DAYS = value;
      await theirStackProvider.fetchJobs({
        url: theirStackProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
    assert.deepEqual(bodies.map((body) => body.posted_at_max_age_days), [30, 0, 30, 30, 30, 30, 7]);
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
});

/** The jobs published from one country batch that returns `rows`. */
async function publishedFrom(rows: object[]) {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  Object.assign(process.env, {
    THEIRSTACK_API_KEY: "test-key",
    JOB_THEIRSTACK_COMPANY_NAMES: " ",
    JOB_THEIRSTACK_COUNTRY_CODES: "US"
  });
  globalThis.fetch = async () => Response.json({
    data: rows.map((row, index) => ({
      id: index + 1,
      job_title: "Endpoint Engineer",
      company: "Acme",
      final_url: `https://example.com/jobs/${index + 1}`,
      description: "Manage Intune endpoints across Windows devices.",
      ...row
    }))
  });
  try {
    const jobs = await theirStackProvider.fetchJobs({
      url: theirStackProvider.defaultUrl,
      fetchedAt: new Date("2026-08-30T12:00:00.000Z")
    });
    return jobs.filter((job) => job !== null);
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
}

test("TheirStack reads epoch milliseconds in closed_at", async () => {
  const closed = ["2026-08-30T12:00:00.000Z", "2026-08-01", Date.parse("2026-08-01")];
  const open = ["2026-09-01", Date.parse("2026-09-01"), 0, "", null, "tomorrow", 8.64e15 + 1];
  const jobs = await publishedFrom([...closed, ...open].map((closed_at) => ({ closed_at })));
  assert.deepEqual(jobs.map(({ id }) => id), open.map((_, index) => `theirstack-${closed.length + index + 1}`));
});

test("TheirStack skips an empty publication date and reads epoch milliseconds", async () => {
  const jobs = await publishedFrom([
    { date_posted: 0, date_reposted: "2026-08-20" },
    { date_posted: Date.parse("2026-08-10"), date_reposted: "2026-08-20" },
    { date_posted: "junk", date_reposted: 0, discovered_at: "2026-08-21T10:00:00Z" }
  ]);
  assert.deepEqual(jobs.map(({ postedAt }) => postedAt), [
    "2026-08-20T00:00:00.000Z",
    "2026-08-10T00:00:00.000Z",
    "2026-08-21T10:00:00.000Z"
  ]);
});

test("TheirStack matches a country name to its code for India and Singapore, but not for Canada", async () => {
  const places = [["India", "IN", "Pune"], ["Singapore", "SG", "Central Region"], ["Canada", "CA", "Toronto"]] as const;
  const jobs = await publishedFrom(places.map(([country, country_code, display_name]) => ({
    country,
    long_location: "Head Office",
    locations: [{ display_name, country_code }]
  })));
  assert.deepEqual(jobs.map(({ location }) => location), [
    "Head Office, India",
    "Head Office, Singapore",
    "Toronto, Canada"
  ]);
});

test("Only the ASCII country code on its own reads as the country", () => {
  assert.equal(qualifyLocationForCountry("in", "IN"), "India");
  assert.equal(qualifyLocationForCountry("Sg", "SG"), "Singapore");
  assert.equal(qualifyLocationForCountry("\u0131n", "IN"), "\u0131n, India");
  assert.equal(qualifyLocationForCountry("\u017Fg", "SG"), "\u017Fg, Singapore");
});

test("TheirStack keeps a job when a list stands in for its company object", async () => {
  assert.equal((await publishedFrom([{ company_object: [] }])).length, 1);
});
