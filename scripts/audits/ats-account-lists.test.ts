import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { ProviderAdapter } from "../job-refresh/provider";
import { atsBoardProviders } from "../job-refresh/providers/ats-boards";
import { recruiteeProvider } from "../job-refresh/providers/recruitee";
import { smartRecruitersProvider } from "../job-refresh/providers/smartrecruiters";

const fetchedAt = new Date("2026-09-12T12:00:00Z");
const providers: readonly ProviderAdapter[] = [...atsBoardProviders, recruiteeProvider, smartRecruitersProvider];

function setEnv(t: TestContext, name: string, value: string) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

for (const [id, name] of [
  ["greenhouse", "JOB_GREENHOUSE_BOARDS"],
  ["lever", "JOB_LEVER_COMPANIES"],
  ["ashby", "JOB_ASHBY_BOARDS"],
  ["workable", "JOB_WORKABLE_ACCOUNTS"],
  ["recruitee", "JOB_RECRUITEE_ACCOUNTS"],
  ["smartrecruiters", "JOB_SMARTRECRUITERS_COMPANIES"],
  ["smartrecruiters", "JOB_SMARTRECRUITERS_QUERIES"]
] as const) {
  test(`${id} rejects a ${name} that lists nothing instead of reporting an empty success`, async (t) => {
    t.mock.method(globalThis, "fetch", async () => assert.fail("nothing should be requested"));
    const provider = providers.find((entry) => entry.id === id);
    assert.ok(provider);
    setEnv(t, name, " ");
    for (const blank of [" ", " , "]) {
      process.env[name] = blank;
      await assert.rejects(
        async () => provider.fetchJobs({ url: provider.defaultUrl, fetchedAt }),
        new RegExp(`${name} is set but lists nothing`)
      );
    }
  });
}

test("Employer names capitalize each word of a slug and leave the rest as written", async (t) => {
  const names = [
    ["acme.io", "Acme.io"],
    ["o'reilly", "O'reilly"],
    ["über", "Über"],
    ["acme&co", "Acme&co"],
    ["a.b-c.d", "A.b C.d"],
    ["-acme-", "Acme"],
    ["acme_corp", "Acme Corp"],
    ["ACME", "ACME"],
    ["oKTA", "Okta"],
    ["OPENAI", "OpenAI"],
    ["constructor", "Constructor"],
    ["__proto__", "Proto"]
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [{
    id: 1, title: "Endpoint Engineer", jobUrl: "https://jobs.ashbyhq.com/test/1", descriptionPlain: "Manage Intune."
  }] }));
  const provider = providers.find((entry) => entry.id === "ashby");
  assert.ok(provider);
  setEnv(t, "JOB_ASHBY_BOARDS", names.map(([slug]) => slug).join(","));
  const jobs = await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt });
  assert.deepEqual(
    jobs.map((job) => [job?.company, job?.attributionLabel]),
    names.map(([, name]) => [name, `Ashby / ${name}`])
  );
});
