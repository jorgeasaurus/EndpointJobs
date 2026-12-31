import assert from "node:assert/strict";
import test from "node:test";

import type { ProviderAdapter } from "../job-refresh/provider";
import { aiDevBoardProvider } from "../job-refresh/providers/aidevboard";
import { fourdayweekProvider } from "../job-refresh/providers/fourdayweek";
import { himalayasProvider } from "../job-refresh/providers/himalayas";
import { schoolJobsProvider } from "../job-refresh/providers/schooljobs";
import { techmapRssProvider } from "../job-refresh/providers/techmap-rss";
import { usaJobsProvider } from "../job-refresh/providers/usajobs";

const fetchedAt = new Date("2027-01-01T00:00:00.000Z");
const endpointText = "Manage Intune and Jamf endpoints for a distributed company. ".repeat(12);
const plainText = "General IT work. ".repeat(40);

type Row = Record<string, unknown>;
type Run = {
  provider: ProviderAdapter;
  env?: Record<string, string>;
  url?: string;
  respond: (requestIndex: number) => Response;
};

/** Runs a provider against canned responses, with no knob of its own set except the ones in `env`. */
async function run({ provider, env = {}, url = provider.defaultUrl, respond }: Run) {
  const originalFetch = globalThis.fetch;
  const originalEnv = process.env;
  const requests: Array<{ url: URL; headers: Headers }> = [];
  const unrelated = Object.entries(originalEnv)
    .filter(([key]) => !/AIDEVBOARD|FOURDAYWEEK|HIMALAYAS|USAJOBS|TECHMAP/.test(key));
  process.env = { NODE_ENV: "test", ...Object.fromEntries(unrelated), ...env };
  globalThis.fetch = async (input, init) => {
    requests.push({ url: new URL(String(input)), headers: new Headers(init?.headers) });
    return respond(requests.length - 1);
  };
  try {
    const jobs = await provider.fetchJobs({ url, fetchedAt });
    return { requests, jobs: jobs.filter((job) => job !== null), error: undefined };
  } catch (error) {
    return { requests, jobs: [], error: String(error) };
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
}

const aiDevBoardRow = (over: Row = {}) => ({
  id: "abc123", title: "Intune Endpoint Engineer", company_name: "Example Co", description: endpointText,
  location: "Austin, TX", apply_url: "https://example.com/apply", url: "https://aidevboard.com/job/abc123",
  published_at: "2026-12-20T00:00:00Z", ...over
});
const aiDevBoard = (rows: Row[], env: Record<string, string> = {}, more: unknown = false) => run({
  provider: aiDevBoardProvider,
  env: { JOB_AIDEVBOARD_QUERIES: "intune", ...env },
  respond: () => Response.json({ jobs: rows, has_next: more })
});

const fourDayWeekRow = (over: Row = {}) => ({
  id: "job-1", title: "Intune Endpoint Engineer", url: "https://4dayweek.io/job/1", company: { name: "Example Co" },
  description: endpointText, posted_at: "2026-12-20T00:00:00Z", ...over
});
const fourDayWeek = (rows: Row[], env: Record<string, string> = {}, more: unknown = false) => run({
  provider: fourdayweekProvider,
  env: { JOB_FOURDAYWEEK_QUERIES: "intune", ...env },
  respond: () => Response.json({ data: rows, has_more: more })
});

const himalayasRow = (over: Row = {}) => ({
  title: "Intune Endpoint Engineer", companyName: "Example Co", description: endpointText, pubDate: 1798000000,
  applicationLink: "https://example.com/apply", guid: "https://himalayas.app/jobs/1", ...over
});
const himalayas = (over: Row) => run({
  provider: himalayasProvider,
  env: { JOB_HIMALAYAS_QUERIES: "intune" },
  respond: () => Response.json({ jobs: [himalayasRow(over)] })
});

const usaJobsEnv = {
  USAJOBS_API_KEY: "key", USAJOBS_USER_AGENT_EMAIL: "jobs@example.com", JOB_USAJOBS_QUERIES: "intune"
};
const usaJobs = (over: Row = {}, details: Row = {}, pages: unknown = "1", env: Record<string, string> = {}) => run({
  provider: usaJobsProvider,
  env: { ...usaJobsEnv, ...env },
  respond: () => Response.json({
    SearchResult: {
      SearchResultItems: [{
        MatchedObjectId: "777",
        MatchedObjectDescriptor: {
          PositionID: "ABC-1", PositionTitle: "Endpoint Engineer (Intune)",
          PositionURI: "https://www.usajobs.gov/job/777", PositionLocationDisplay: "Austin, Texas",
          OrganizationName: "Example Agency", DepartmentName: "Department of Examples",
          PublicationStartDate: "2026-12-20T00:00:00Z", ApplicationCloseDate: "2027-02-01T00:00:00Z",
          QualificationSummary: endpointText,
          UserArea: { Details: { JobSummary: "Manage endpoints.", ...details } }, ...over
        }
      }],
      UserArea: { NumberOfPages: pages }
    }
  })
});

const schoolJobsUrl = "https://www.schooljobs.com/careers/x/jobs/1";
const schoolJobsItem = (inner: string, address = `<link>${schoolJobsUrl}</link>`) => `<item>
  <title>Endpoint Management Specialist (Intune)</title>${address}
  <description><![CDATA[<p>${endpointText}</p>]]></description>
  <pubDate>Tue, 15 Dec 2026 18:39:04 GMT</pubDate>${inner}</item>`;
const schoolJobs = (channels: string) => run({
  provider: schoolJobsProvider,
  respond: () => new Response(`<?xml version="1.0"?><rss version="2.0">${channels}</rss>`)
});

const techmapItem = `<item><title>Intune Endpoint Engineer</title><link>https://jobs.example/1</link><guid>abc-1</guid>
  <description><![CDATA[<p>${endpointText}</p>]]></description></item>`;
const techmap = (body: string) => run({
  provider: techmapRssProvider,
  env: { JOB_TECHMAP_RSS_FEEDS: "Example Co|https://example.com/rss" },
  respond: () => new Response(body)
});

test("AI Dev Board sends every documented filter", async () => {
  const { requests } = await aiDevBoard([], {
    JOB_AIDEVBOARD_TAGS: "mdm", JOB_AIDEVBOARD_LOCATION: "US", JOB_AIDEVBOARD_WORKPLACE: "remote",
    JOB_AIDEVBOARD_TYPE: "full-time", JOB_AIDEVBOARD_LEVEL: "senior", JOB_AIDEVBOARD_POSTED_WITHIN_DAYS: "14"
  });
  assert.equal(
    requests[0]?.url.search,
    "?q=intune&limit=20&page=1&tags=mdm&location=US&workplace=remote&type=full-time&level=senior&posted_within_days=14"
  );
});

test("AI Dev Board refuses anonymous requests when a key is required", async () => {
  const required = { JOB_AIDEVBOARD_REQUIRE_API_KEY: "true" };
  for (const env of [required, { ...required, AIDEVBOARD_API_KEY: "" }]) {
    const { requests, error } = await aiDevBoard([aiDevBoardRow()], env);
    assert.match(error ?? "", /AIDEVBOARD_API_KEY is required/);
    assert.equal(requests.length, 0);
  }
  const { requests, jobs } = await aiDevBoard([aiDevBoardRow()], { ...required, JOB_AIDEVBOARD_API_KEY: "alias" });
  assert.equal(requests[0]?.headers.get("x-api-key"), "alias");
  assert.equal(jobs.length, 1);
});

test("4 Day Week pages by the configured page size", async () => {
  const { requests } = await fourDayWeek(
    [fourDayWeekRow()], { JOB_FOURDAYWEEK_LIMIT: "1", JOB_FOURDAYWEEK_MAX_PAGES: "2" }, true
  );
  assert.deepEqual(requests.map(({ url }) => url.search), ["?q=intune&limit=1&page=1", "?q=intune&limit=1&page=2"]);
});

test("AI Dev Board ignores experience levels that name object members", async () => {
  for (const level of ["constructor", "toString", "__proto__"]) {
    const { jobs } = await aiDevBoard([aiDevBoardRow({ experience_level: level })]);
    assert.equal(jobs[0]?.seniority, "Mid", level);
  }
  const { jobs } = await aiDevBoard([aiDevBoardRow({ experience_level: "principal" })]);
  assert.equal(jobs[0]?.seniority, "Staff");
});

test("only a boolean true asks a paged board for another page", async () => {
  const paged = { JOB_AIDEVBOARD_LIMIT: "1", JOB_AIDEVBOARD_MAX_PAGES: "2" };
  const fullPage = { JOB_FOURDAYWEEK_LIMIT: "1", JOB_FOURDAYWEEK_MAX_PAGES: "2" };
  for (const [more, expected] of [["false", 1], [1, 1], [true, 2]] as const) {
    const runs = [
      await aiDevBoard([aiDevBoardRow()], paged, more),
      await fourDayWeek([fourDayWeekRow()], fullPage, more)
    ];
    assert.deepEqual(runs.map(({ requests }) => requests.length), [expected, expected], `more: ${more}`);
  }
});

test("a listed row with a malformed link still fills its page", async () => {
  const rows = [aiDevBoardRow(), aiDevBoardRow({ id: "b", url: undefined, apply_url: { href: "x" } })];
  const { requests, jobs } = await aiDevBoard(rows, { JOB_AIDEVBOARD_LIMIT: "2", JOB_AIDEVBOARD_MAX_PAGES: "2" }, true);
  assert.equal(requests.length, 2);
  assert.equal(jobs[1]?.applyUrl, "https://aidevboard.com/job/b");
  const unlisted = [aiDevBoardRow(), aiDevBoardRow({ title: "" })];
  const short = await aiDevBoard(unlisted, { JOB_AIDEVBOARD_LIMIT: "2", JOB_AIDEVBOARD_MAX_PAGES: "2" }, true);
  assert.equal(short.requests.length, 1);
});

test("closing dates past the year 9999 stay open", async () => {
  const sentinel = "9999-12-31T23:59:59-08:00";
  const runs = {
    aiDevBoard: await aiDevBoard([aiDevBoardRow({ expires_at: sentinel })]),
    fourDayWeek: await fourDayWeek([fourDayWeekRow({ expires_at: sentinel })]),
    himalayas: await himalayas({ expiryDate: sentinel }),
    usaJobs: await usaJobs({ ApplicationCloseDate: sentinel })
  };
  for (const [name, { jobs }] of Object.entries(runs)) {
    assert.equal(jobs[0]?.staleAfter, "+010000-01-01T07:59:59.000Z", name);
  }
});

test("closed listings drop out, and one closing this instant follows its board's rule", async () => {
  const now = fetchedAt.toISOString();
  const past = "2026-12-31T00:00:00Z";
  for (const closed of [now, past]) {
    assert.equal((await fourDayWeek([fourDayWeekRow({ expires_at: closed })])).jobs.length, 0);
    assert.equal((await himalayas({ expiryDate: closed })).jobs.length, 0);
    assert.equal((await usaJobs({ ApplicationCloseDate: closed })).jobs.length, 0);
  }
  assert.equal((await aiDevBoard([aiDevBoardRow({ expires_at: now })])).jobs[0]?.staleAfter, now);
  const closing = "<joblisting:advertiseToDateTimeUTC>Fri, 01 Jan 2027 00:00:00:0</joblisting:advertiseToDateTimeUTC>";
  const { jobs } = await schoolJobs(`<channel>${schoolJobsItem(closing)}</channel>`);
  assert.equal(jobs[0]?.staleAfter, now);
});

test("keyless boards stop when any failure mentions 429", async () => {
  const env = { JOB_HIMALAYAS_QUERIES: "intune,jamf,mdm", JOB_FOURDAYWEEK_QUERIES: "intune,jamf,mdm" };
  const boards = [
    { provider: himalayasProvider, page: { jobs: [himalayasRow()] } },
    { provider: fourdayweekProvider, page: { data: [fourDayWeekRow()] } }
  ];
  for (const { provider, page } of boards) {
    const relayed = await run({
      provider, env,
      respond: (index) => index === 0
        ? new Response("upstream returned 429", { status: 500 })
        : Response.json(page)
    });
    assert.equal(relayed.requests.length, 1, provider.id);
    assert.match(relayed.error ?? "", /failed: .*500.*upstream returned 429/);

    const socket = await run({
      provider, env,
      respond: (index) => {
        if (index === 1) throw new Error("connect ETIMEDOUT 104.18.42.9:443 (request 14291)");
        return Response.json(page);
      }
    });
    assert.equal(socket.requests.length, 2, provider.id);
    assert.equal(socket.jobs.length, 1, "jobs collected before the stop are kept");

    const unrelated = await run({
      provider, env,
      respond: (index) => index === 0 ? new Response("boom", { status: 500 }) : Response.json(page)
    });
    assert.equal(unrelated.requests.length, 3, provider.id);
  }
});

test("a keyed board reports the status it received, even when the body mentions 429", async () => {
  const { requests, error } = await run({
    provider: usaJobsProvider, env: usaJobsEnv,
    respond: () => new Response("upstream returned 429", { status: 500 })
  });
  assert.equal(requests.length, 1);
  assert.match(error ?? "", /^\w+: USAJOBS request failed: 500/);
});

test("a list where USAJOBS documents an object reads as absent", async () => {
  const runs = [
    await usaJobs({ UserArea: [{ Details: { JobSummary: "x" } }] }),
    await usaJobs({ UserArea: { Details: [{ JobSummary: "x" }] } }),
    await usaJobs({}, { WhoMayApply: [{ Name: "Public" }] })
  ];
  assert.deepEqual(runs.map(({ jobs }) => jobs.length), [1, 1, 1]);
});

test("repeated XML containers read as absent", async () => {
  const category = "<joblisting:categories><joblisting:category><Category>IT</Category></joblisting:category>"
    + "</joblisting:categories>";
  const { jobs } = await schoolJobs(`<channel>${schoolJobsItem(category + category)}</channel>`);
  assert.equal(jobs.length, 1);
  assert.ok(!jobs[0]?.tags.includes("IT"));

  const channel = `<channel>${techmapItem}</channel>`;
  const runs = [
    await schoolJobs(`<channel>${schoolJobsItem("")}</channel><channel>${schoolJobsItem("")}</channel>`),
    await techmap(`<rss>${channel}${channel}</rss>`),
    await techmap(`<rss>${channel}</rss><rss>${channel}</rss>`)
  ];
  for (const { jobs: none, error } of runs) {
    assert.equal(error, undefined);
    assert.equal(none.length, 0);
  }
  assert.equal((await techmap(`<rss>${channel}</rss>`)).jobs.length, 1);
  assert.match((await schoolJobs("<channel>closed</channel>")).error ?? "", /did not contain/);
});

test("relevance reads the same neighbouring fields as before", async () => {
  const runs = {
    himalayas: await himalayas({
      title: "Systems Engineer", description: plainText,
      parentCategories: ["Mobile Device"], locationRestrictions: ["Management Island"]
    }),
    fourDayWeek: await fourDayWeek([fourDayWeekRow({
      title: "Systems Engineer", description: plainText, stack: [{ name: "Mobile Device" }], category: "Management"
    })]),
    usaJobs: await usaJobs(
      { PositionTitle: "Systems Engineer", QualificationSummary: plainText, DepartmentName: "Management Directorate" },
      { JobSummary: "Systems work.", WhoMayApply: { Name: "Mobile Device" } }
    )
  };
  for (const [name, { jobs }] of Object.entries(runs)) assert.equal(jobs.length, 1, name);
});

test("SchoolJobs reads element text and never an address attribute", async () => {
  const link = '<link href="https://other.example/alt"/>';
  const guid = `<guid>${schoolJobsUrl}</guid>`;
  const fromGuid = await schoolJobs(`<channel>${schoolJobsItem("", link + guid)}</channel>`);
  assert.equal(fromGuid.jobs[0]?.sourceUrl, schoolJobsUrl);
  assert.equal(
    fromGuid.jobs[0]?.id,
    "schooljobs-tacoma-public-schools-endpoint-management-specialist-intune-d4cd0dcfe1"
  );
  assert.equal((await schoolJobs(`<channel>${schoolJobsItem("", link)}</channel>`)).jobs.length, 0);

  const { jobs } = await schoolJobs(`<channel>${schoolJobsItem(
    '<joblisting:location href="https://maps.example/x"/><joblisting:categories><joblisting:category>'
    + '<Category url="https://c.example/it"/></joblisting:category></joblisting:categories>'
  )}</channel>`);
  assert.equal(jobs[0]?.location, "Unknown");
  assert.equal(jobs[0]?.workplace, "Unknown");
  assert.deepEqual(jobs[0]?.tags, ["Jamf", "Intune"]);
});

test("Techmap follows Atom links that carry only an address", async () => {
  const { jobs } = await techmap(
    `<feed><entry><title>Intune Endpoint Engineer</title><link href="https://jobs.example/9"/></entry></feed>`
  );
  assert.equal(jobs[0]?.sourceUrl, "https://jobs.example/9");
});

test("Himalayas dates are Unix numbers, digit strings, or date strings", async () => {
  for (const expiryDate of [true, [1798000000], "0x6B2C5F80", "1.798e9", "0", 0]) {
    const { jobs } = await himalayas({ expiryDate });
    assert.equal(jobs.length, 1, `expiryDate ${JSON.stringify(expiryDate)}`);
  }
  for (const pubDate of [true, [1798000000], "1.798e9"]) {
    const { jobs } = await himalayas({ pubDate });
    assert.equal(jobs[0]?.postedAt, fetchedAt.toISOString(), `pubDate ${JSON.stringify(pubDate)}`);
  }
  for (const pubDate of [1798000000, 1798000000000, " 1798000000 ", "2026-12-23T04:26:40Z"]) {
    const { jobs } = await himalayas({ pubDate });
    assert.equal(jobs[0]?.postedAt, "2026-12-23T04:26:40.000Z", `pubDate ${JSON.stringify(pubDate)}`);
  }
});

test("USAJOBS drops pay that is not a finite number", async () => {
  for (const MinimumRange of ["Infinity", "1e400"]) {
    const { jobs } = await usaJobs({
      PositionRemuneration: [{ MinimumRange, MaximumRange: "150000", RateIntervalCode: "PA" }]
    });
    assert.deepEqual(jobs[0]?.salary, { max: 150000, currency: "USD", currencySource: "source", label: "$150k" });
  }
});

test("USAJOBS grade tags keep the published bounds", async () => {
  const grade = async (details: Row) => {
    const { jobs } = await usaJobs({}, details);
    return jobs[0]?.tags.find((tag) => tag.startsWith("Grade"));
  };
  assert.equal(await grade({ LowGrade: "", HighGrade: "12" }), "Grade -12");
  assert.equal(await grade({ LowGrade: 0 }), undefined);
  assert.equal(await grade({ LowGrade: "09", HighGrade: "11" }), "Grade 09-11");
  assert.equal(await grade({ HighGrade: "13" }), "Grade 13-13");
});

test("a stated USAJOBS remote indicator wins over the posting details", async () => {
  const workplace = async (own: unknown, nested: unknown) =>
    (await usaJobs({ RemoteIndicator: own }, { RemoteIndicator: nested })).jobs[0]?.workplace;
  assert.equal(await workplace("", true), "On-site");
  assert.equal(await workplace("N/A", "True"), "On-site");
  assert.equal(await workplace(" true ", undefined), "Remote");
  assert.equal(await workplace(null, true), "Remote");
});

test("boards read only their documented workplace labels", async () => {
  const description = `${endpointText} Remote desktop support.`;
  const label = async (workplace: string) => {
    const { jobs } = await aiDevBoard([aiDevBoardRow({ workplace, description })]);
    return jobs[0]?.workplace;
  };
  assert.equal(await label("Hybrid"), "Remote");
  assert.equal(await label("on-site"), "Remote");
  assert.equal(await label("hybrid"), "Hybrid");
  assert.equal(await label("onsite"), "On-site");
  const { jobs } = await fourDayWeek([fourDayWeekRow({ work_arrangement: "re-mote" })]);
  assert.equal(jobs[0]?.workplace, "On-site");
  const arranged = await fourDayWeek([fourDayWeekRow({ work_arrangement: "On_Site", description })]);
  assert.equal(arranged.jobs[0]?.workplace, "On-site");
});

test("oversized USAJOBS paging numbers clamp to the maximum", async () => {
  const huge = "99999999999999999999";
  assert.equal((await usaJobs({}, {}, huge)).requests.length, 3);
  assert.equal((await usaJobs({}, {}, "9", { JOB_USAJOBS_MAX_PAGES: huge })).requests.length, 9);
  const { requests } = await usaJobs({}, {}, "1", { JOB_USAJOBS_RESULTS_PER_PAGE: huge });
  assert.equal(requests[0]?.url.searchParams.get("ResultsPerPage"), "500");
});

test("Techmap never requests its placeholder host", async () => {
  const { requests, error } = await run({
    provider: techmapRssProvider,
    url: "https://techmap.example/other-feed",
    respond: () => new Response(`<rss><channel>${techmapItem}</channel></rss>`)
  });
  assert.match(error ?? "", /JOB_TECHMAP_RSS_FEEDS is required/);
  assert.equal(requests.length, 0);
});
