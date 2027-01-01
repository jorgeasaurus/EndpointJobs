import assert from "node:assert/strict";
import test from "node:test";

import { companyAtsProviders } from "../job-refresh/providers/company-ats";

const jibeProvider = companyAtsProviders.find((provider) => provider.id === "jibe");
const fetchedAt = new Date("2026-07-15T12:00:00.000Z");

function listing(title: string, description = "") {
  return {
    data: {
      req_id: "R100",
      slug: "example-role",
      title,
      description
    }
  };
}

async function fetchJibeJobs(query: string, job: unknown = listing("IT Engineer", "Support corporate systems and internal business applications.")) {
  assert.ok(jibeProvider);
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  process.env.JOB_JIBE_SITES = `Example|https://example.com/api/jobs|${query}`;
  globalThis.fetch = async () => Response.json({ jobs: [job] });

  try {
    return await jibeProvider.fetchJobs({ url: jibeProvider.defaultUrl, fetchedAt });
  } finally {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  }
}

test("Jibe search queries keep endpoint-relevant listings without publishing the query", async () => {
  const [admitted] = await fetchJibeJobs("Intune");
  assert.ok(admitted);
  assert.equal(admitted.title, "IT Engineer");
  assert.deepEqual(admitted.tools, []);
  const [otherQuery] = await fetchJibeJobs("Jamf Android senior contract remote security");
  assert.deepEqual(otherQuery, admitted, "Search evidence must not change any published field");
  assert.doesNotMatch(`${admitted.summary}\n${admitted.description ?? ""}`, /Intune/i);

  const rejected = await fetchJibeJobs("Payroll");
  assert.deepEqual(rejected, [null]);
});

test("Jibe still publishes genuine listing evidence", async () => {
  const [job] = await fetchJibeJobs(
    "Kandji",
    listing(
      "Windows Endpoint Engineer",
      "Manage Windows devices and Intune deployments across the enterprise. ".repeat(8)
    )
  );
  assert.ok(job);
  assert.deepEqual(job.tools, ["Intune"]);
  assert.ok(job.tags.includes("Intune"));
  assert.deepEqual(job.platforms, ["Windows"]);
  assert.match(job.description ?? "", /Intune/);
});

test("A Jibe listing keeps the ID it was first published with, whether its requisition is a number or text", async () => {
  const idOf = async (data: object) => {
    const [job] = await fetchJibeJobs("Intune", { data: { title: "Intune Engineer", ...data } });
    return job?.id;
  };
  assert.equal(await idOf({ slug: "role", req_id: 4711 }), "jibe-example--d3b299e142");
  assert.equal(await idOf({ slug: "role", req_id: "4711" }), "jibe-example--886c0837b2");
  assert.equal(await idOf({ slug: 4711, req_id: 0 }), "jibe-example--d3b299e142", "a zero requisition falls back to the slug");
});

test("The Jibe API URL override reaches the default site", async (t) => {
  assert.ok(jibeProvider);
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    assert.equal(new URL(String(input)).origin, "https://staging.example.com");
    return Response.json({ jobs: [] });
  });
  assert.deepEqual(await jibeProvider.fetchJobs({ url: "https://staging.example.com/api/jobs", fetchedAt }), []);
});

test("Separators in an API URL override stay part of the default site's URL", async (t) => {
  const requested: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    requested.push(new URL(String(input)));
    return Response.json({ jobs: [], jobsHtml: "" });
  });

  for (const [id, parameter, queries] of [
    ["jibe", "keywords", ["Endpoint Engineering Lead", "Endpoint Engineer", "Jamf", "Intune"]],
    ["activate", "Keyword", ["Senior Engineer, IT Client Services", "IT Client Services", "Endpoint"]]
  ] as const) {
    requested.length = 0;
    const provider = companyAtsProviders.find((entry) => entry.id === id);
    await provider?.fetchJobs({ url: "https://staging.example.com/v;;2/jobs?tags=a|b", fetchedAt });
    assert.deepEqual(requested.map((url) => url.searchParams.get(parameter)), queries);
    assert.ok(requested.every((url) => url.pathname === "/v;;2/jobs" && url.searchParams.get("tags") === "a|b"));
  }
});

test("A zero Jibe requisition ID is a placeholder, so the slug identifies the job", async () => {
  const { data } = listing("Endpoint Engineer");
  const [placeholder] = await fetchJibeJobs("Intune", { data: { ...data, req_id: 0 } });
  const [blank] = await fetchJibeJobs("Intune", { data: { ...data, req_id: "" } });
  assert.ok(placeholder);
  assert.equal(placeholder.id, blank?.id);
});
