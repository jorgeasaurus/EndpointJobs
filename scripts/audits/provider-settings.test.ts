import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { publicJobBoardProviders } from "../job-refresh/providers/public-job-boards";
import { recruiteeProvider } from "../job-refresh/providers/recruitee";
import { smartRecruitersProvider } from "../job-refresh/providers/smartrecruiters";
import { workableProvider } from "../job-refresh/providers/workable";
import { workdayProvider } from "../job-refresh/providers/workday";
import { runProvider } from "./refresh-run";

// Settings the README documents. No workflow sets them, so nothing else would notice one that stopped working.

const posting = {
  id: "endpoint-123",
  name: "Endpoint Engineer",
  releasedDate: new Date().toISOString(),
  location: { fullLocation: "Berlin, Germany" }
};

async function smartTokens(t: TestContext, keys: Record<string, string>) {
  const env = { ...process.env };
  process.env = { ...env, JOB_SMARTRECRUITERS_COMPANIES: "Example", JOB_SMARTRECRUITERS_QUERIES: "endpoint", ...keys };
  const tokens: Array<string | null> = [];
  const mocked = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    tokens.push(new Headers(init?.headers).get("x-smarttoken"));
    return Response.json(String(input).endsWith("/endpoint-123") ? posting : { content: [posting], offset: 0, totalFound: 1 });
  });
  await smartRecruitersProvider.fetchJobs({ url: smartRecruitersProvider.defaultUrl, fetchedAt: new Date() });
  mocked.mock.restore();
  process.env = env;
  return tokens;
}

test("SmartRecruiters sends its key from either name on searches and details", async (t) => {
  assert.deepEqual(await smartTokens(t, { SMARTRECRUITERS_API_KEY: "test-a" }), ["test-a", "test-a"]);
  assert.deepEqual(await smartTokens(t, { JOB_SMARTRECRUITERS_API_KEY: "test-b" }), ["test-b", "test-b"]);
  assert.deepEqual(await smartTokens(t, {}), [null, null]);
});

test("Workable details come from the configured API", async () => {
  const { requests } = await runProvider(workableProvider, {
    env: {
      JOB_WORKABLE_ACCOUNTS: "example",
      JOB_WORKABLE_FETCH_DETAILS: undefined,
      JOB_WORKABLE_DETAIL_API_URL: "https://workable.test/v1/"
    },
    respond: ({ url }) => url.startsWith("https://workable.test/") ? {} : { results: [{ shortcode: "A1", title: "Endpoint Engineer" }] }
  });
  assert.equal(requests[1]?.url, "https://workable.test/v1/example/jobs/A1");
});

test("Workday repeats a gateway error as often as configured and doubles each wait, twice by default", async (t) => {
  const waits: number[] = [];
  t.mock.method(globalThis, "setTimeout", (resolve: () => void, delay: number) => {
    waits.push(delay);
    queueMicrotask(resolve);
  });
  const waitsFor = async (retries: string | undefined, respond: () => unknown = () => new Response(null, { status: 503 })) => {
    waits.length = 0;
    const { requests, error } = await runProvider(workdayProvider, {
      env: {
        JOB_WORKDAY_SITES: "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true",
        JOB_WORKDAY_RETRY_DELAY_MS: "7",
        JOB_WORKDAY_MAX_RETRIES: retries
      },
      respond
    });
    assert.equal(requests.length, waits.length + 1, error);
    return [...waits];
  };
  assert.deepEqual(await waitsFor(undefined), [7, 14]);
  assert.deepEqual(await waitsFor("0"), []);
  assert.deepEqual(await waitsFor("4"), [7, 14, 28, 56]);
  // A limit this large must not be written out as a list before the first request.
  assert.deepEqual(await waitsFor("5000000000", () => ({ jobPostings: [], total: 0 })), []);
});

test("The Muse pages through a configured URL with or without a page placeholder", async () => {
  const muse = publicJobBoardProviders.find(({ id }) => id === "muse")!;
  for (const defaultUrl of ["https://muse.test/jobs?page={page}", "https://muse.test/jobs"]) {
    const { requests } = await runProvider({ ...muse, defaultUrl }, {
      env: { JOB_MUSE_PAGES: "2" },
      respond: () => ({ results: [] })
    });
    assert.deepEqual(requests.map(({ url }) => url), ["https://muse.test/jobs?page=1", "https://muse.test/jobs?page=2"]);
  }
});

test("Recruitee gives each account its own subdomain when the configured URL names only the bare site", async () => {
  const requestsTo = async (defaultUrl: string) => (await runProvider({ ...recruiteeProvider, defaultUrl }, {
    env: { JOB_RECRUITEE_ACCOUNTS: "one,two" },
    respond: () => ({ offers: [] })
  })).requests.map(({ url }) => url);
  const own = ["https://one.recruitee.com/api/offers", "https://two.recruitee.com/api/offers"];
  assert.deepEqual(await requestsTo("https://recruitee.com/api/offers"), own);
  assert.deepEqual(await requestsTo("https://www.recruitee.com/api/offers"), own);
  assert.deepEqual(await requestsTo("https://proxy.test/{account}/offers"), [
    "https://proxy.test/one/offers", "https://proxy.test/two/offers"
  ]);
});
