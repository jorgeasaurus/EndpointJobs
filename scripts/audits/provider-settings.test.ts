import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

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

test("Workday repeats a gateway error as often as configured, twice by default", async () => {
  const attempts = async (retries: string | undefined) => {
    const { requests } = await runProvider(workdayProvider, {
      env: {
        JOB_WORKDAY_SITES: "Example|https://example.com/wday/cxs/example/Careers/jobs|Endpoint|true",
        JOB_WORKDAY_RETRY_DELAY_MS: "0",
        JOB_WORKDAY_MAX_RETRIES: retries
      },
      respond: () => new Response(null, { status: 503 })
    });
    return requests.length;
  };
  assert.equal(await attempts(undefined), 3);
  assert.equal(await attempts("0"), 1);
  assert.equal(await attempts("4"), 5);
});
