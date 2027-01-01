import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import dns from "node:dns/promises";
import { classify, extractLinks, mapBounded, request } from "../link-audit/check";
import { collectDestinations, checkDestination, auditExternal } from "../link-audit/external";
import { classifyProviderPayload, getProviderProbe } from "../link-audit/providers";
import { fixedAuditNow, makeJob } from "./shared";
import { itemAt } from "./item-at";

// HTTP fixtures use a public DNS answer; network guard behavior has separate tests.
beforeEach((context) => {
  if (!("mock" in context)) throw new Error("Expected a test context");
  context.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
});

const url = "https://example.com/job/1";
test("HTTP uncertainty never becomes a dead link", () => {
  for (const [status, expected] of [[401, "auth"], [403, "blocked"], [429, "rate-limited"], [500, "transient"], [999, "blocked"]] as const) {
    assert.equal(classify(status, "", url).outcome, expected);
  }
  assert.equal(classify(200, "<title>Just a moment...</title>", url).outcome, "blocked");
  assert.equal(classify(200, "", "https://example.com/authwall").outcome, "auth");
  assert.equal(classify(404, "", url).outcome, "dead");
  assert.equal(classify(410, "", url).outcome, "dead");
});
test("crawl preserves distinct query destinations but deduplicates fragments", () => {
  assert.deepEqual(extractLinks('<a href="/jobs?page=2&amp;x=y#top">x</a><a href="/jobs?page=2&amp;x=y">y</a><a href="mailto:a@example.com">z</a>', url), ["https://example.com/jobs?page=2&x=y"]);
});
test("source and application destinations retain all affected job IDs", () => {
  const results = collectDestinations([makeJob({ id: "a", sourceUrl: url, applyUrl: `${url}#apply` }), makeJob({ id: "b", sourceUrl: url, applyUrl: `${url}/apply` })]);
  assert.equal(results.length, 2);
  assert.deepEqual(itemAt(results, 0).jobIds, ["a", "b"]);
});
test("bounded workers preserve results without exceeding concurrency", async () => {
  let running = 0;
  let peak = 0;
  const results = await mapBounded([1, 2, 3, 4, 5], 2, async (value) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return value * 2;
  });
  assert.equal(peak, 2);
  assert.deepEqual(results, [2, 4, 6, 8, 10]);
  await assert.rejects(mapBounded([], 0, async () => 1));
});
test("provider URL matching excludes lookalikes and strips application suffixes", () => {
  const probe = getProviderProbe("https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/City/Engineer_R123/apply");
  assert.equal(probe?.url, "https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/Careers/job/City/Engineer_R123");
  assert.equal(getProviderProbe("https://job-boards.greenhouse.io.attacker.com/acme/jobs/123"), null);
  assert.equal(getProviderProbe("https://user:password@job-boards.greenhouse.io/acme/jobs/123"), null);
});
test("ATS verification requires a matching recognized payload", () => {
  const probe = getProviderProbe("https://job-boards.greenhouse.io/acme/jobs/123")!;
  for (const [status, body] of [[404, "<html>Not found</html>"], [403, '{"error":"Job not found","status":403}'], [200, '{"id":456,"title":"Engineer"}']] as const) {
    assert.equal(classifyProviderPayload(probe, status, body).status, "unverified");
  }
  assert.equal(classifyProviderPayload(probe, 404, '{"error":"Job not found","status":404}').status, "dead");
  assert.equal(classifyProviderPayload(probe, 200, '{"id":123,"title":"Engineer"}').status, "ok");
  const workday = getProviderProbe("https://acme.wd1.myworkdayjobs.com/Careers/job/City/Engineer_R123")!;
  assert.equal(classifyProviderPayload(workday, 200, '{"jobPostingInfo":{"id":"1","title":"Engineer","posted":false,"canApply":false}}').status, "dead");
});
test("a single 404 followed by success is unverified, not confirmed dead", async (context) => {
  let calls = 0;
  context.mock.method(globalThis, "fetch", async () => {
    calls++;
    const response = new Response("", { status: calls === 1 ? 404 : 200 });
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  const result = await checkDestination({ url, jobIds: ["a"], sources: ["Test"] });
  assert.equal(calls, 2);
  assert.equal(result.outcome, "unverified");
});

test("oversized responses cannot silently pass a partial crawl", async (context) => {
  context.mock.method(globalThis, "fetch", async () => {
    const response = new Response("x".repeat(8_000_001));
    Object.defineProperty(response, "url", { value: url });
    return response;
  });
  assert.equal((await request(url)).observation.outcome, "unverified");
});

test("confirmed dead listings stay out of runtime and the generated feed", async () => {
  const { default: report } = await import("../../docs/link-audit-60.json");
  const { default: feed } = await import("../../src/data/jobs.json");
  const { isActiveJob } = await import("../../src/lib/jobs");
  const { isExcludedJobSourceUrl } = await import("../../src/lib/job-exclusions");
  for (const removed of report.remediation.excludedListings) {
    assert.ok(isExcludedJobSourceUrl(removed.sourceUrl), removed.id);
    assert.equal(isActiveJob(makeJob({ sourceUrl: removed.sourceUrl }), fixedAuditNow), false, removed.id);
    assert.ok(!feed.jobs.some((job) => job.sourceUrl === removed.sourceUrl), removed.id);
  }
  for (const kept of report.external.filter((entry) => ["blocked", "rate-limited", "auth", "unverified"].includes(entry.outcome))) {
    assert.equal(isExcludedJobSourceUrl(kept.url), false, kept.url);
  }
});


test("redirects preserve identity only for canonical URL variants", () => {
  assert.equal(classify(200, "", "https://www.linkedin.com/jobs/search?trk=expired_jd_redirect", "https://www.linkedin.com/jobs/view/123").outcome, "unverified");
  assert.equal(classify(200, "", "https://example.com/job/1", "http://example.com/job/1/?utm_source=jobs").outcome, "reachable");
  assert.equal(classify(200, "", "https://example.com/job?id=2", "https://example.com/job?id=1").outcome, "unverified");
  assert.equal(classify(200, "", "https://job-boards.greenhouse.io/acme/jobs/123", "https://boards.greenhouse.io/acme/jobs/123").outcome, "reachable");
  assert.equal(classify(200, "", "https://job-boards.greenhouse.io/acme", "https://boards.greenhouse.io/acme/jobs/123").outcome, "unverified");
  assert.equal(classify(200, "", "https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/City/Engineer_R123", "https://acme.wd1.myworkdayjobs.com/Careers/job/City/Engineer_R123/apply").outcome, "reachable");
  assert.equal(getProviderProbe("https://acme.recruitee.com/o/engineer/apply")?.url, "https://acme.recruitee.com/api/offers/engineer");
});


test("external audit checks and deduplicates navigation-only destinations", async (context) => {
  const calls: string[] = [];
  context.mock.method(globalThis, "fetch", async (value: string) => {
    calls.push(value);
    const response = new Response("", { status: 200 });
    Object.defineProperty(response, "url", { value });
    return response;
  });
  const results = await auditExternal([makeJob({ sourceUrl: url, applyUrl: url })], [url, "https://example.com/docs", "https://example.com/docs#top"]);
  assert.deepEqual(calls, [url, "https://example.com/docs"]);
  const navigation = results.find((entry) => entry.url.endsWith("/docs"))!;
  assert.deepEqual(navigation.jobIds, []);
  assert.deepEqual(navigation.sources, ["site-navigation"]);
});


for (const scenario of ["redirect", "truncated", "repeat-redirect"] as const) {
  test(`ATS payload cannot override ${scenario} uncertainty`, async (context) => {
    const destination = "https://job-boards.greenhouse.io/acme/jobs/123";
    const probe = getProviderProbe(destination)!;
    let apiCalls = 0;
    context.mock.method(globalThis, "fetch", async (value: string) => {
      if (value === destination) {
        const response = new Response("job");
        Object.defineProperty(response, "url", { value });
        return response;
      }
      assert.equal(value, probe.url);
      apiCalls++;
      const repeated404 = scenario === "repeat-redirect" && apiCalls === 1;
      const body = repeated404 ? { status: 404, error: "Job not found" } : { id: 123, title: "Engineer", padding: scenario === "truncated" ? "x".repeat(8_000_001) : "" };
      const response = new Response(JSON.stringify(body), { status: repeated404 ? 404 : 200 });
      Object.defineProperty(response, "url", { value: scenario === "truncated" || repeated404 ? value : "https://other.example.com/job" });
      return response;
    });
    const result = await checkDestination({ url: destination, jobIds: ["job"], sources: ["Greenhouse"] });
    assert.equal(result.outcome, "unverified");
    assert.equal(result.observations.at(-1)?.outcome, "unverified");
  });
}


for (const status of [404, 410]) {
  test(`HTTP ${status} at an unrelated redirect cannot confirm a dead posting`, () => {
    assert.equal(classify(status, "", "https://example.com/not-found", url).outcome, "unverified");
    assert.equal(classify(status, "", url, url).outcome, "dead");
  });
}

test("original-ID ATS evidence can confirm removal behind a generic HTML redirect", async (context) => {
  const destination = "https://job-boards.greenhouse.io/acme/jobs/123";
  const probe = getProviderProbe(destination)!;
  let apiCalls = 0;
  context.mock.method(globalThis, "fetch", async (value: string) => {
    if (value === destination) {
      const response = new Response("Company board");
      Object.defineProperty(response, "url", { value: "https://job-boards.greenhouse.io/acme" });
      return response;
    }
    assert.equal(value, probe.url);
    apiCalls++;
    const response = new Response(JSON.stringify({ status: 404, error: "Job not found" }), { status: 404 });
    Object.defineProperty(response, "url", { value });
    return response;
  });
  const result = await checkDestination({ url: destination, jobIds: ["job"], sources: ["Greenhouse"] });
  assert.equal(itemAt(result.observations, 0).outcome, "unverified");
  assert.equal(apiCalls, 2);
  assert.equal(result.outcome, "dead");
});


test("confirmed-dead exclusions ignore tracking parameters but retain job identity", async () => {
  const { default: report } = await import("../../docs/link-audit-60.json");
  const { isExcludedJobSourceUrl, normalizeJobSourceUrl } = await import("../../src/lib/job-exclusions");
  const original = report.remediation.excludedListings.find((entry) => entry.sourceUrl.includes("utm_"))!;
  const plain = new URL(original.sourceUrl);
  for (const key of [...plain.searchParams.keys()]) if (/^utm_/i.test(key)) plain.searchParams.delete(key);
  assert.ok(isExcludedJobSourceUrl(plain.href));
  plain.searchParams.set("UTM_SOURCE", "new-provider");
  plain.searchParams.set("utm_medium", "different");
  assert.ok(isExcludedJobSourceUrl(plain.href));
  assert.equal(normalizeJobSourceUrl("https://example.com/job?b=2&id=123&utm_source=a"), normalizeJobSourceUrl("https://example.com/job?id=123&b=2&utm_medium=b"));
  assert.notEqual(normalizeJobSourceUrl("https://example.com/job?id=123"), normalizeJobSourceUrl("https://example.com/job?id=456"));
});

test("a redirect that drops credentials or changes the port is not the same resource", () => {
  const outcome = (status: number, final: string, requested: string) => classify(status, "", final, requested).outcome;
  assert.equal(outcome(200, "https://user:pw@a.test/job/1", "https://a.test/job/1?utm_source=x"), "unverified");
  assert.equal(outcome(200, "https://a.test:8443/job/1", "https://a.test/job/1"), "unverified");
  assert.equal(outcome(404, "http://a.test:443/job/1", "https://a.test/job/1?trk=1"), "dead");
});

test("a not-found payload must repeat the HTTP status it came with", () => {
  const probe = getProviderProbe("https://boards.greenhouse.io/acme/jobs/123");
  assert.ok(probe);
  const read = (status: number, reported: number) =>
    classifyProviderPayload(probe, status, JSON.stringify({ status: reported, error: "Job not found" })).status;
  assert.equal(read(404, 404), "dead");
  assert.equal(read(410, 410), "dead");
  assert.equal(read(404, 410), "unverified");
  assert.equal(read(410, 404), "unverified");
});
