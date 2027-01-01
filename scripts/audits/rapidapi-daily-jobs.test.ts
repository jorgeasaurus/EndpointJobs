import assert from "node:assert/strict";
import test from "node:test";

import type { Job } from "../../src/types/job";
import { prioritizeRapidApiCountryCodes } from "../job-refresh/high-volume-countries";
import { rapidApiDailyJobsProvider } from "../job-refresh/providers/rapidapi-daily-jobs";

const defaultTitle = "intune,jamf,mdm,uem,endpoint";

function restoreProcessEnv(originalEnv: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) {
      delete process.env[key];
    }
  }

  Object.assign(process.env, originalEnv);
}

function emptyPage() {
  return Response.json({ result: [] });
}

function jobPage(count = 10, page = 1) {
  return Response.json({
    result: Array.from({ length: count }, (_, index) => ({
      title: `Endpoint Engineer ${page}-${index}`,
      company: "Acme",
      url: `https://example.com/jobs/${page}-${index}`
    }))
  });
}

function rateLimitedResponse(onCancel: () => void) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("Too Many Requests"));
      },
      cancel() {
        onCancel();
      }
    }),
    {
      status: 429,
      statusText: "Too Many Requests"
    }
  );
}

async function withRapidApiEnv(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
  run: () => Promise<void>
) {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  process.env.RAPIDAPI_DAILY_JOBS_KEY = "test-key";
  process.env.JOB_RAPIDAPI_REQUEST_DELAY_MS = "0";
  process.env.JOB_RAPIDAPI_RETRY_DELAY_MS = "0";

  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  globalThis.fetch = fetchImpl;

  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    restoreProcessEnv(originalEnv);
  }
}

const scheduledSettings = [
  "QUERIES", "LATAM_QUERIES", "SPAIN_QUERIES", "HAS_SALARY", "LATAM_HAS_SALARY", "QUERY_PARAM", "LOOKBACK_DAYS",
  "DATE_CREATED", "MAX_PAGES", "LATAM_MAX_PAGES", "SPAIN_MAX_PAGES", "MONTHLY_REQUEST_BUDGET", "MAX_REQUESTS_PER_RUN"
];
const unsetEnv = Object.fromEntries(scheduledSettings.map((name) => [`JOB_RAPIDAPI_${name}`, undefined]));

/** The search URLs a run sends, and the jobs it keeps, when only `env` is configured. */
async function runWith(env: Record<string, string | undefined>, respond: () => Response = emptyPage) {
  const urls: URL[] = [];
  const jobs: Job[] = [];
  await withRapidApiEnv({ ...unsetEnv, ...env }, async (input) => {
    urls.push(new URL(String(input)));
    return respond();
  }, async () => {
    const fetched = await rapidApiDailyJobsProvider.fetchJobs({
      url: rapidApiDailyJobsProvider.defaultUrl,
      fetchedAt: new Date("2026-08-30T12:00:00.000Z")
    });
    jobs.push(...fetched.filter((job) => job !== null));
  });
  return { urls, jobs };
}

async function requestsWith(env: Record<string, string | undefined>, respond?: () => Response) {
  return (await runWith(env, respond)).urls;
}

function paramByCountry(urls: URL[], name: string) {
  return Object.fromEntries(urls.map(({ searchParams }) => [searchParams.get("countryCode"), searchParams.get(name)]));
}

function pagesByCountry(urls: URL[]) {
  const pages: Record<string, number> = {};
  for (const { searchParams } of urls) {
    const country = searchParams.get("countryCode") ?? "";
    pages[country] = (pages[country] ?? 0) + 1;
  }
  return pages;
}

test("RapidAPI Daily keeps salary-required empty queries for US/EU and relaxes Spain and LATAM", async () => {
  const urls = await requestsWith({ JOB_RAPIDAPI_COUNTRY_CODES: "us,de,ch,it,fr,es,ar,ec,pr,mx,do,sg,in" });

  assert.equal(urls.length, 13, "title terms stay one request per country");
  assert.deepEqual(paramByCountry(urls, "title"), {
    us: null, de: null, ch: null, it: null, fr: null,
    es: defaultTitle, ar: defaultTitle, ec: defaultTitle, pr: defaultTitle,
    mx: defaultTitle, do: defaultTitle, sg: defaultTitle, in: defaultTitle
  });
  assert.deepEqual(paramByCountry(urls, "hasSalary"), {
    us: "true", de: "true", ch: "true", it: "true", fr: "true",
    es: "false", ar: "false", ec: "false", pr: "false",
    mx: "false", do: "false", sg: "false", in: "false"
  });
  for (const { searchParams } of urls) {
    assert.equal(searchParams.get("dateCreatedMin"), "2026-07-31");
    assert.equal(searchParams.get("dateCreatedMax"), "2026-08-30");
  }
});

test("RapidAPI Daily query param trims whitespace and falls back to title when empty", async () => {
  for (const [configured, expected] of [
    [undefined, "title"],
    ["  title  ", "title"],
    ["   ", "title"],
    ["", "title"],
    ["  skills  ", "skills"]
  ] as const) {
    const [url] = await requestsWith({
      JOB_RAPIDAPI_COUNTRY_CODES: "es",
      JOB_RAPIDAPI_QUERY_PARAM: configured
    });
    assert.equal(url?.searchParams.get(expected), defaultTitle);
    assert.equal(url?.searchParams.has("title"), expected === "title");
  }
});

test("RapidAPI Daily Spain queries fall back to the LATAM list unless JOB_RAPIDAPI_SPAIN_QUERIES is set", async () => {
  const env = { JOB_RAPIDAPI_COUNTRY_CODES: "es,mx", JOB_RAPIDAPI_LATAM_QUERIES: "intune, jamf,mdm" };

  assert.deepEqual(paramByCountry(await requestsWith(env), "title"), {
    es: "intune,jamf,mdm",
    mx: "intune,jamf,mdm"
  });
  assert.deepEqual(
    paramByCountry(await requestsWith({ ...env, JOB_RAPIDAPI_SPAIN_QUERIES: "intune,ingeniero endpoint" }), "title"),
    { es: "intune,ingeniero endpoint", mx: "intune,jamf,mdm" }
  );
});

test("RapidAPI Daily pagination settings keep US/EU conservative and raise Spain/LATAM", async () => {
  const JOB_RAPIDAPI_COUNTRY_CODES = "us,de,es,ar,mx,sg,in";

  assert.deepEqual(pagesByCountry(await requestsWith({ JOB_RAPIDAPI_COUNTRY_CODES }, jobPage)), {
    us: 1, de: 1, es: 1, ar: 1, mx: 1, sg: 1, in: 1
  });
  assert.deepEqual(pagesByCountry(await requestsWith({
    JOB_RAPIDAPI_COUNTRY_CODES,
    JOB_RAPIDAPI_MAX_PAGES: "1",
    JOB_RAPIDAPI_LATAM_MAX_PAGES: "3",
    JOB_RAPIDAPI_SPAIN_MAX_PAGES: "5"
  }, jobPage)), { us: 1, de: 1, es: 5, ar: 3, mx: 3, sg: 3, in: 3 });
});

test("RapidAPI Daily budget leaves Pro headroom and derives a per-run cap", async () => {
  const everyPage = { JOB_RAPIDAPI_COUNTRY_CODES: "es", JOB_RAPIDAPI_SPAIN_MAX_PAGES: "500" };
  const requestCount = async (env: Record<string, string>) =>
    (await requestsWith({ ...everyPage, ...env }, jobPage)).length;

  assert.equal(await requestCount({}), 87);
  assert.equal(await requestCount({ JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET: "2700" }), 87);
  assert.equal(await requestCount({ JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET: "310" }), 10);
  assert.equal(await requestCount({
    JOB_RAPIDAPI_MONTHLY_REQUEST_BUDGET: "2700",
    JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN: "80"
  }), 80);

  assert.deepEqual(
    prioritizeRapidApiCountryCodes(["us", "ch", "es", "ar", "mx"]),
    ["es", "ar", "mx", "us", "ch"]
  );
});

test("RapidAPI Daily repeats a throttled page only, not a failure whose text holds the digits 429", async () => {
  const env = { JOB_RAPIDAPI_COUNTRY_CODES: "es", JOB_RAPIDAPI_SPAIN_MAX_PAGES: "5" };
  const requestsWhenPageThreeFails = async (body: string, status: number) => {
    let sent = 0;
    const respond = () => (sent += 1) === 3 ? new Response(body, { status }) : jobPage(10, sent);
    return (await requestsWith(env, respond)).length;
  };
  assert.equal(await requestsWhenPageThreeFails("", 429), 6, "page 3 is repeated, then pages 4 and 5 are read");
  assert.equal(await requestsWhenPageThreeFails("upstream said 429 today", 500), 6);
  assert.equal(await requestsWhenPageThreeFails("request id 14291 failed", 500), 3);
  assert.equal(await requestsWhenPageThreeFails("Internal Server Error", 500), 3);
});

test("RapidAPI Daily waits 650 ms between requests and 1500 ms before a retry unless configured", async (t) => {
  const waits: Array<number | undefined> = [];
  const runImmediately = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback: () => void, ms?: number) => {
    waits.push(ms);
    return runImmediately(callback, 0);
  });
  const waitsWith = async (delays: Record<string, string | undefined>) => {
    waits.length = 0;
    let requests = 0;
    await requestsWith({ JOB_RAPIDAPI_COUNTRY_CODES: "es,ar", ...delays }, () => {
      requests += 1;
      return requests === 2 ? rateLimitedResponse(() => undefined) : emptyPage();
    });
    return [...waits];
  };

  const JOB_RAPIDAPI_REQUEST_DELAY_MS = undefined;
  const JOB_RAPIDAPI_RETRY_DELAY_MS = undefined;
  assert.deepEqual(await waitsWith({ JOB_RAPIDAPI_REQUEST_DELAY_MS, JOB_RAPIDAPI_RETRY_DELAY_MS }), [650, 1500]);
  assert.deepEqual(await waitsWith({}), []);
});

test("RapidAPI Daily requests set hasSalary=false for LATAM and send a title OR", async () => {
  const urls: URL[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "us,es,ar",
      JOB_RAPIDAPI_HAS_SALARY: "true",
      JOB_RAPIDAPI_MAX_PAGES: "1",
      JOB_RAPIDAPI_LATAM_MAX_PAGES: "1",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "1",
      JOB_RAPIDAPI_QUERIES: undefined,
      JOB_RAPIDAPI_LATAM_QUERIES: undefined,
      JOB_RAPIDAPI_LATAM_HAS_SALARY: undefined,
      JOB_RAPIDAPI_QUERY_PARAM: undefined,
      JOB_RAPIDAPI_LOOKBACK_DAYS: undefined,
      JOB_RAPIDAPI_DATE_CREATED: undefined
    },
    async (input) => {
      urls.push(new URL(String(input)));
      return emptyPage();
    },
    async () => {
      await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
  );

  assert.equal(urls.length, 3);
  assert.deepEqual(
    urls.map((url) => url.searchParams.get("countryCode")),
    ["es", "ar", "us"]
  );

  const byCountry = Object.fromEntries(
    urls.map((url) => [url.searchParams.get("countryCode"), url])
  );
  assert.equal(byCountry.us?.searchParams.get("hasSalary"), "true");
  assert.equal(byCountry.us?.searchParams.get("query"), null);
  assert.equal(byCountry.us?.searchParams.get("title"), null);
  assert.equal(byCountry.es?.searchParams.get("hasSalary"), "false");
  assert.equal(byCountry.es?.searchParams.get("query"), null);
  assert.equal(byCountry.es?.searchParams.get("title"), defaultTitle);
  assert.equal(byCountry.ar?.searchParams.get("hasSalary"), "false");
  assert.equal(byCountry.ar?.searchParams.get("query"), null);
  assert.equal(byCountry.ar?.searchParams.get("title"), defaultTitle);
  assert.equal(byCountry.es?.searchParams.get("dateCreatedMin"), "2026-07-31");
  assert.equal(byCountry.es?.searchParams.get("dateCreatedMax"), "2026-08-30");
  assert.equal(byCountry.us?.searchParams.get("dateCreatedMin"), "2026-07-31");
  assert.equal(byCountry.us?.searchParams.get("dateCreatedMax"), "2026-08-30");
});

test("RapidAPI Daily paginates Spain and LATAM until empty and keeps US/EU on one page", async () => {
  const urls: URL[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "us,es,ar",
      JOB_RAPIDAPI_MAX_PAGES: "1",
      JOB_RAPIDAPI_LATAM_MAX_PAGES: "3",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "5",
      JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN: "80"
    },
    async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      const page = Number(url.searchParams.get("page"));
      const country = url.searchParams.get("countryCode");

      if (country === "us") {
        return jobPage(10, page);
      }

      if (country === "es") {
        return page < 4 ? jobPage(10, page) : emptyPage();
      }

      return page < 3 ? jobPage(10, page) : emptyPage();
    },
    async () => {
      await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
  );

  assert.deepEqual(
    urls.map((url) => `${url.searchParams.get("countryCode")}:${url.searchParams.get("page")}`),
    ["es:1", "es:2", "es:3", "es:4", "ar:1", "ar:2", "ar:3", "us:1"]
  );
});

test("RapidAPI Daily stops at the per-run request budget", async () => {
  const urls: URL[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es,ar,mx",
      JOB_RAPIDAPI_MAX_PAGES: "1",
      JOB_RAPIDAPI_LATAM_MAX_PAGES: "3",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "5",
      JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN: "2"
    },
    async (input) => {
      urls.push(new URL(String(input)));
      return jobPage();
    },
    async () => {
      await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
  );

  assert.equal(urls.length, 2);
  assert.deepEqual(
    urls.map((url) => `${url.searchParams.get("countryCode")}:${url.searchParams.get("page")}`),
    ["es:1", "es:2"]
  );
});

test("RapidAPI Daily retries once on 429 then continues", async () => {
  let attempts = 0;
  let canceledBodies = 0;
  const statuses: number[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "1",
      JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN: "5"
    },
    async () => {
      attempts += 1;
      if (attempts === 1) {
        statuses.push(429);
        return rateLimitedResponse(() => {
          canceledBodies += 1;
        });
      }

      statuses.push(200);
      return jobPage();
    },
    async () => {
      const jobs = await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
      assert.equal(jobs.filter(Boolean).length, 10);
    }
  );

  assert.deepEqual(statuses, [429, 200]);
  assert.equal(attempts, 2);
  assert.equal(canceledBodies, 1);
});

test("RapidAPI Daily stops after repeated 429s and does not keep paging", async () => {
  let attempts = 0;
  let canceledBodies = 0;

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es,ar",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "3",
      JOB_RAPIDAPI_LATAM_MAX_PAGES: "3",
      JOB_RAPIDAPI_MAX_REQUESTS_PER_RUN: "20"
    },
    async () => {
      attempts += 1;
      return rateLimitedResponse(() => {
        canceledBodies += 1;
      });
    },
    async () => {
      await assert.rejects(
        rapidApiDailyJobsProvider.fetchJobs({
          url: rapidApiDailyJobsProvider.defaultUrl,
          fetchedAt: new Date("2026-08-30T12:00:00.000Z")
        }),
        /429 Too Many Requests/
      );
    }
  );

  assert.equal(attempts, 2);
  assert.equal(canceledBodies, 2);
});

test("RapidAPI Daily caps pageSize at the API maximum of 10", async () => {
  const urls: URL[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "1",
      JOB_RAPIDAPI_PAGE_SIZE: "50"
    },
    async (input) => {
      urls.push(new URL(String(input)));
      return emptyPage();
    },
    async () => {
      await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
  );

  assert.equal(urls[0]?.searchParams.get("pageSize"), "10");
});

test("RapidAPI Daily joins CSV title terms into one request per country", async () => {
  const urls: URL[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es,mx",
      JOB_RAPIDAPI_LATAM_QUERIES: "intune,jamf,mdm",
      JOB_RAPIDAPI_SPAIN_QUERIES: "intune,jamf,mdm",
      JOB_RAPIDAPI_MAX_PAGES: "1",
      JOB_RAPIDAPI_LATAM_MAX_PAGES: "1",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "1"
    },
    async (input) => {
      urls.push(new URL(String(input)));
      return emptyPage();
    },
    async () => {
      await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
  );

  assert.equal(urls.length, 2);
  assert.deepEqual(
    urls.map((url) => `${url.searchParams.get("countryCode")}:${url.searchParams.get("title")}`),
    ["es:intune,jamf,mdm", "mx:intune,jamf,mdm"]
  );
});

test("RapidAPI Daily honors an explicit dateCreated override", async () => {
  const urls: URL[] = [];

  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "1",
      JOB_RAPIDAPI_DATE_CREATED: "2026-08"
    },
    async (input) => {
      urls.push(new URL(String(input)));
      return emptyPage();
    },
    async () => {
      await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
    }
  );

  assert.equal(urls[0]?.searchParams.get("dateCreated"), "2026-08");
  assert.equal(urls[0]?.searchParams.get("dateCreatedMin"), null);
  assert.equal(urls[0]?.searchParams.get("dateCreatedMax"), null);
});

test("RapidAPI Daily keeps Intune/MDM titles and drops generic IT rows without leaking the search OR into tags", async () => {
  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "es",
      JOB_RAPIDAPI_SPAIN_QUERIES: "intune,jamf,mdm,uem,endpoint",
      JOB_RAPIDAPI_SPAIN_MAX_PAGES: "1"
    },
    async () => {
      return Response.json({
        result: [
          {
            title: "Ingeniero Intune",
            company: "Acme Madrid",
            url: "https://example.com/jobs/intune-es",
            city: "Madrid",
            countryCode: "es",
            occupation: "engineer",
            skills: ["Intune"]
          },
          {
            title: "Especialista MDM",
            company: "Acme Bogota",
            url: "https://example.com/jobs/mdm-co",
            city: "Bogotá",
            countryCode: "co",
            occupation: "specialist"
          },
          {
            title: "Network Operations Analyst",
            company: "Generic Telco",
            url: "https://example.com/jobs/network-ops",
            city: "Madrid",
            countryCode: "es",
            occupation: "analyst",
            industry: "it",
            skills: ["cisco", "routing"]
          }
        ]
      });
    },
    async () => {
      const jobs = await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-08-30T12:00:00.000Z")
      });
      const surviving = jobs.filter((job) => job !== null);

      assert.deepEqual(
        surviving.map((job) => job.title),
        ["Ingeniero Intune", "Especialista MDM"]
      );
      assert.ok(
        surviving.every((job) => job.source === "RapidAPI Daily International Jobs")
      );
      assert.ok(
        surviving.every((job) => job.attributionLabel === "Daily International Jobs via RapidAPI")
      );
      assert.ok(
        surviving.every((job) => !job.tags.some((tag) => tag.includes("intune,jamf,mdm,uem,endpoint")))
      );
    }
  );
});

test("RapidAPI Daily expands in and sg country codes so India does not collide with Indiana", async () => {
  await withRapidApiEnv(
    {
      JOB_RAPIDAPI_COUNTRY_CODES: "sg,in",
      JOB_RAPIDAPI_LATAM_MAX_PAGES: "1"
    },
    async (input) => {
      const country = new URL(String(input)).searchParams.get("countryCode");
      if (country === "sg") {
        return Response.json({
          result: [
            {
              title: "Endpoint Engineer",
              company: "Lion City Tech",
              url: "https://example.com/jobs/sg-intune",
              city: "Singapore",
              countryCode: "sg",
              skills: ["Intune"]
            },
            {
              title: "MDM Engineer",
              company: "Harbour Corp",
              url: "https://example.com/jobs/sg-central",
              city: "Central",
              countryCode: "sg",
              skills: ["Jamf"]
            },
            {
              title: "Intune Engineer",
              company: "Marina JSONLD",
              url: "https://example.com/jobs/sg-jsonld",
              jsonLD: {
                jobLocation: {
                  name: "Central Region",
                  address: { addressCountry: "Singapore" }
                }
              },
              skills: ["Intune"]
            }
          ]
        });
      }

      return Response.json({
        result: [
          {
            title: "Intune Endpoint Engineer",
            company: "Bengaluru Systems",
            url: "https://example.com/jobs/in-intune",
            city: "Mumbai",
            state: "Maharashtra",
            countryCode: "in",
            skills: ["Intune"]
          },
          {
            title: "MDM Engineer",
            company: "Hyderabad Cloud",
            url: "https://example.com/jobs/in-jsonld",
            jsonLD: {
              jobLocation: {
                name: "Hyderabad, IN; Austin, TX",
                address: { addressCountry: "India" }
              }
            },
            skills: ["Intune"]
          }
        ]
      });
    },
    async () => {
      const jobs = (await rapidApiDailyJobsProvider.fetchJobs({
        url: rapidApiDailyJobsProvider.defaultUrl,
        fetchedAt: new Date("2026-12-13T12:00:00.000Z")
      })).filter((job) => job !== null);

      assert.deepEqual(
        jobs.map((job) => [job.company, job.location]),
        [
          ["Lion City Tech", "Singapore"],
          ["Harbour Corp", "Central, Singapore"],
          ["Marina JSONLD", "Central Region, Singapore"],
          ["Bengaluru Systems", "Mumbai, Maharashtra, India"],
          ["Hyderabad Cloud", "Hyderabad, India; Austin, TX"]
        ]
      );
    }
  );
});

test("RapidAPI Daily shared title terms replace the regional ones in every country", async () => {
  const env = { JOB_RAPIDAPI_COUNTRY_CODES: "us,es,mx", JOB_RAPIDAPI_SPAIN_QUERIES: "ingeniero endpoint" };

  assert.deepEqual(
    paramByCountry(await requestsWith({ ...env, JOB_RAPIDAPI_QUERIES: "sccm, autopilot" }), "title"),
    { us: "sccm,autopilot", es: "sccm,autopilot", mx: "sccm,autopilot" }
  );
  for (const blank of ["", " , "]) {
    assert.deepEqual(
      paramByCountry(await requestsWith({ ...env, JOB_RAPIDAPI_QUERIES: blank }), "title"),
      { us: null, es: "ingeniero endpoint", mx: defaultTitle }
    );
  }
});

test("RapidAPI Daily keeps a parameter named by JOB_RAPIDAPI_QUERY_PARAM when a country has no title terms", async () => {
  for (const [name, expected] of [["page", "1"], ["countryCode", "us"], ["pageSize", "5"]] as const) {
    const [url] = await requestsWith({
      JOB_RAPIDAPI_COUNTRY_CODES: "us",
      JOB_RAPIDAPI_PAGE_SIZE: "5",
      JOB_RAPIDAPI_QUERY_PARAM: name
    });
    assert.equal(url?.searchParams.get(name), expected);
  }
});

const endpointRow = {
  title: "Endpoint Engineer",
  company: "Acme",
  url: "https://example.com/jobs/1",
  dateCreated: "2026-08-20"
};

test("RapidAPI Daily drops a job once its closing date has passed, whatever the year or format", async () => {
  const publishes = async (row: object) => {
    const { jobs } = await runWith(
      { JOB_RAPIDAPI_COUNTRY_CODES: "es" },
      () => Response.json({ result: [{ ...endpointRow, ...row }] })
    );
    return jobs.length === 1;
  };
  const epoch = (date: string) => Date.parse(date);

  for (const open of ["2026-08-30T12:00:00.001Z", "9999-12-31", "+010000-01-01T00:00:00.000Z", "120000"]) {
    assert.equal(await publishes({ dateExpired: open }), true, open);
    assert.equal(await publishes({ jsonLD: { validThrough: open } }), true, open);
  }
  for (const closed of ["2026-08-30T12:00:00.000Z", "2026-08-01", epoch("2026-08-01")]) {
    assert.equal(await publishes({ dateExpired: closed }), false, String(closed));
  }
  assert.equal(await publishes({ dateExpired: epoch("2026-10-01") }), true);
  // An unreadable closing date is no closing date, and it still hides the structured one.
  for (const unreadable of [0, "junk", 8.64e15 + 1]) {
    assert.equal(await publishes({ dateExpired: unreadable, jsonLD: { validThrough: "2026-08-01" } }), true);
  }
});

test("RapidAPI Daily reads epoch milliseconds as the publication date", async () => {
  const { jobs } = await runWith({ JOB_RAPIDAPI_COUNTRY_CODES: "es" }, () => Response.json({
    result: [{ ...endpointRow, jsonLD: { datePosted: Date.parse("2026-08-10") } }]
  }));
  assert.equal(jobs[0]?.postedAt, "2026-08-10T00:00:00.000Z");
});

test("RapidAPI Daily asks for another page only while the raw rows name a title, company and URL", async () => {
  const run = (row: object) => runWith(
    { JOB_RAPIDAPI_COUNTRY_CODES: "es", JOB_RAPIDAPI_SPAIN_MAX_PAGES: "3" },
    () => Response.json({ result: [{ ...endpointRow, ...row }] })
  );

  for (const field of ["title", "company", "url"]) {
    for (const falsy of [0, "", false, null]) {
      const { urls, jobs } = await run({ [field]: falsy });
      assert.equal(urls.length, 1, `${field}=${JSON.stringify(falsy)}`);
      assert.equal(jobs.length, 0);
    }
    for (const truthy of [7, true, ["alpha"], {}]) {
      assert.equal((await run({ [field]: truthy })).urls.length, 3, `${field}=${JSON.stringify(truthy)}`);
    }
  }
  for (const list of [[], ["x"]]) {
    for (const jsonLD of [{ baseSalary: list }, { baseSalary: { value: list } }, { hiringOrganization: list }]) {
      const { urls, jobs } = await run({ jsonLD });
      assert.equal(urls.length, 3, JSON.stringify(jsonLD));
      assert.equal(jobs.length, 3, "a list in place of an object reads as absent");
    }
  }
  assert.equal((await run({ title: 0, jsonLD: { title: "Endpoint Engineer" } })).urls.length, 3);
  assert.equal((await run({ company: 0, jsonLD: { hiringOrganization: { name: "Acme" } } })).urls.length, 3);
  assert.equal((await run({ url: 0, jsonLD: { url: "https://example.com/jobs/1" } })).urls.length, 3);
});

test("RapidAPI Daily names a malformed response in one line", async () => {
  for (const body of [null, "text"]) {
    await assert.rejects(
      requestsWith({ JOB_RAPIDAPI_COUNTRY_CODES: "es" }, () => Response.json(body)),
      new Error(
        "All RapidAPI Daily Jobs requests failed: "
        + `RapidAPI Daily Jobs/es [${defaultTitle}] page 1: RapidAPI Daily Jobs response was not an object`
      )
    );
  }
});
