import assert from "node:assert/strict";
import test from "node:test";

import { GET, POST } from "../../src/app/api/visits/route";
import { countsAsVisit, isSameOrigin, resolveVisitStore, runVisitCommand } from "../../src/lib/visits";

const chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

test("the visit store reads either set of Upstash variables", () => {
  assert.equal(resolveVisitStore({}), null);
  assert.equal(resolveVisitStore({ UPSTASH_REDIS_REST_URL: "https://redis.example" }), null);
  assert.deepEqual(
    resolveVisitStore({ UPSTASH_REDIS_REST_URL: "https://redis.example/", UPSTASH_REDIS_REST_TOKEN: "token" }),
    { key: "endpointjobs:visits:total", token: "token", url: "https://redis.example" }
  );
  assert.deepEqual(
    resolveVisitStore({ KV_REST_API_URL: "https://kv.example", KV_REST_API_TOKEN: "token", VISITS_COUNTER_KEY: "custom" }),
    { key: "custom", token: "token", url: "https://kv.example" }
  );
});

test("only people on production or a local server count as visits", () => {
  assert.equal(countsAsVisit(chrome, { VERCEL_ENV: "production" }), true);
  assert.equal(countsAsVisit(chrome, { VERCEL_ENV: "preview" }), false);
  assert.equal(countsAsVisit("Mozilla/5.0 (compatible; Googlebot/2.1)", {}), false);
  assert.equal(countsAsVisit(chrome.replace("Chrome", "HeadlessChrome"), {}), false);
});

test("a visit must come from a page on the same host", () => {
  assert.equal(isSameOrigin("https://endpointjobs.dev", "endpointjobs.dev"), true);
  assert.equal(isSameOrigin("https://evil.example", "endpointjobs.dev"), false);
  assert.equal(isSameOrigin(null, "endpointjobs.dev"), false);
  assert.equal(isSameOrigin("not a url", "endpointjobs.dev"), false);
});

test("the visits API adds page visits, only reads for crawlers, and hides failures", async (t) => {
  const names = ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN", "VISITS_COUNTER_KEY", "VERCEL_ENV"];
  const saved = names.map((name) => [name, process.env[name]] as const);
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  for (const name of names) delete process.env[name];

  const post = (userAgent: string, origin = "https://endpointjobs.dev") => POST(new Request("https://endpointjobs.dev/api/visits", {
    headers: { host: "endpointjobs.dev", origin, "user-agent": userAgent },
    method: "POST"
  }));
  assert.deepEqual(await (await post(chrome)).json(), { count: null });

  process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
  process.env.UPSTASH_REDIS_REST_TOKEN = "token";
  const urls: string[] = [];
  let fail = false;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return fail ? new Response("", { status: 500 }) : Response.json({ result: url.includes("/incr/") ? 8 : "7" });
  });
  t.mock.method(console, "error", () => {});

  assert.deepEqual(await (await post(chrome)).json(), { count: 8 });
  assert.deepEqual(await (await post("Googlebot/2.1")).json(), { count: 7 });
  assert.deepEqual(await (await GET()).json(), { count: 7 });
  assert.equal((await post(chrome, "https://evil.example")).status, 403);
  assert.deepEqual(urls, ["incr", "get", "get"].map((command) => `https://redis.example/${command}/endpointjobs%3Avisits%3Atotal`));

  fail = true;
  const failed = await GET();
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { count: null });
});

test("a counter that was never written reads as zero", async () => {
  const store = { key: "k", token: "t", url: "https://redis.example" };
  assert.equal(await runVisitCommand("get", store, async () => Response.json({ result: null })), 0);
});
