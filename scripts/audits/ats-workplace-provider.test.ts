import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { atsBoardProviders } from "../job-refresh/providers/ats-boards";

const fetchedAt = new Date("2026-09-12T12:00:00Z");
const description = "Manage Intune and Jamf endpoints. Support remote sites and hybrid infrastructure.";

const previousEnv = new Map<string, string | undefined>();
beforeEach(() => {
  for (const name of ["JOB_GREENHOUSE_BOARDS", "JOB_ASHBY_BOARDS"]) {
    previousEnv.set(name, process.env[name]);
    process.env[name] = "test";
  }
});
afterEach(() => {
  for (const [name, previous] of previousEnv) {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
});

test("Ashby workplace metadata overrides incidental description text and normalizes employment labels", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [
    { id: "onsite", workplaceType: "OnSite", isRemote: false, employmentType: "FullTime" },
    { id: "hybrid", workplaceType: "Hybrid", isRemote: true, employmentType: "PartTime" },
    { id: "remote", workplaceType: "Remote", isRemote: false, employmentType: "Contract" }
  ].map((job) => ({ ...job, title: "Endpoint Engineer", location: "El Segundo, CA",
    publishedAt: "2026-09-12T00:00:00Z", jobUrl: `https://jobs.ashbyhq.com/test/${job.id}`,
    descriptionPlain: description })) }));
  const provider = atsBoardProviders.find((provider) => provider.id === "ashby")!;
  const jobs = (await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt })).filter(Boolean);
  for (const [id, workplace, employmentType] of [
    ["onsite", "On-site", "Full-time"], ["hybrid", "Hybrid", "Part-time"], ["remote", "Remote", "Contract"]
  ]) {
    const job = jobs.find((job) => job!.sourceUrl.endsWith(`/${id}`))!;
    assert.equal(job.workplace, workplace);
    assert.equal(job.employmentType, employmentType);
  }
});

test("Greenhouse employer workplace tags override generic company remote hiring text", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: ["Hybrid", "Remote", "Onsite"].map((tag, index) => ({
    id: index + 1, title: "Endpoint Engineer", location: { name: "Boston, MA" },
    absolute_url: `https://job-boards.greenhouse.io/test/jobs/${tag}`,
    updated_at: "2026-09-11T00:00:00Z", content: `${description} <p>#LI-${tag}</p> For select positions, we hire fully remote candidates.`
  })) }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const jobs = (await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt })).filter(Boolean);
  for (const [tag, expected] of [["Hybrid", "Hybrid"], ["Remote", "Remote"], ["Onsite", "On-site"]]) {
    assert.equal(jobs.find((job) => job!.sourceUrl.endsWith(`/${tag}`))!.workplace, expected);
  }
});

test("Greenhouse remote support duties do not imply a remote work arrangement", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [{
    id: 1, title: "Senior IT Support Engineer", location: { name: "New York, NY" },
    absolute_url: "https://job-boards.greenhouse.io/test/jobs/support",
    first_published: "2026-09-11T00:00:00Z",
    content: "Manage Intune and Jamf endpoints with a combination of onsite and remote IT support. Travel to remote production locations."
  }] }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const [job] = await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt });
  assert.equal(job?.workplace, "On-site");
  assert.ok(job?.summary.includes("remote IT support"));
});

test("Greenhouse location workplace markers override incidental description text and hiring tags", async (t) => {
  const locations = [
    ["New York City, NY (Hybrid); San Francisco, CA (Hybrid)", "Hybrid"],
    ["United States (Remote)", "Remote"],
    ["Boston, MA (On-site)", "On-site"]
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: locations.map(([location], index) => ({
    id: index + 1, title: "Endpoint Engineer", location: { name: location },
    absolute_url: `https://job-boards.greenhouse.io/test/jobs/${index}`,
    updated_at: "2026-09-11T00:00:00Z",
    content: `${description} <p>#LI-Remote</p> For select positions, we hire fully remote candidates.`
  })) }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const jobs = (await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt })).filter(Boolean);
  for (const [index, [location, workplace]] of locations.entries()) {
    const job = jobs.find((job) => job!.sourceUrl.endsWith(`/${index}`))!;
    assert.equal(job.location, location);
    assert.equal(job.workplace, workplace);
  }
});

test("Greenhouse distinguishes Exchange topology from hybrid work arrangements", async (t) => {
  const content = "Manage Intune endpoints and Exchange (on-premise, Online, hybrid). Experience with Exchange (Server/Online/Hybrid).";
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [
    ["topology", content],
    ["arrangement", `${content} This role offers hybrid work.`],
    ["tag", `${content} #LI-Hybrid`]
  ].map(([id, content]) => ({
    id, title: "Systems Engineer", location: { name: "Chicago, IL" }, content,
    absolute_url: `https://job-boards.greenhouse.io/test/jobs/${id}`,
    updated_at: "2026-09-11T00:00:00Z"
  })) }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const jobs = (await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt })).filter(Boolean);
  for (const [id, workplace] of [["topology", "On-site"], ["arrangement", "Hybrid"], ["tag", "Hybrid"]]) {
    const job = jobs.find((job) => job!.sourceUrl.endsWith(`/${id}`))!;
    assert.equal(job.workplace, workplace);
    assert.ok(job.summary.includes("Exchange (Server/Online/Hybrid)"));
  }
});

test("Greenhouse anchors freshness to original publication dates and falls back for unavailable or invalid dates", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [
    { id: 1, first_published: "2026-06-03T09:50:05-04:00" },
    { id: 2 },
    { id: 3, first_published: "invalid" }
  ].map((job) => ({ ...job, title: "Endpoint Engineer", content: description,
    absolute_url: `https://job-boards.greenhouse.io/test/jobs/${job.id}`,
    updated_at: "2026-09-11T20:37:10Z" })) }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const jobs = (await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt })).filter(Boolean);
  const original = jobs.find((job) => job!.sourceUrl.endsWith("/1"))!;
  assert.equal(original.postedAt, "2026-06-03T13:50:05.000Z");
  assert.equal(original.staleAfter, "2026-07-18T13:50:05.000Z");
  for (const id of [2, 3]) {
    const job = jobs.find((job) => job!.sourceUrl.endsWith(`/${id}`))!;
    assert.equal(job.postedAt, "2026-09-11T20:37:10.000Z");
    assert.equal(job.staleAfter, "2026-10-26T20:37:10.000Z");
  }
});

test("Greenhouse preserves encoded template placeholders through provider and job normalization", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: [{
    id: 1, title: "Endpoint Engineer", location: { name: "Boston, MA" },
    absolute_url: "https://job-boards.greenhouse.io/test/jobs/templates",
    updated_at: "2026-09-11T00:00:00Z",
    content: `&lt;p&gt;Manage Intune &#60;device&#62; and &#x3c;policy&#x3e; templates.&lt;/p&gt;&lt;p&gt;${"Automate Windows endpoint deployment and compliance. ".repeat(12)}&lt;/p&gt;`
  }] }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const [job] = await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt });
  assert.ok(job?.summary.includes("<device> and <policy>"));
  assert.ok(job?.description?.includes("<device> and <policy>"));
  assert.ok(!job?.description?.includes("<p>"));
});

test("Greenhouse ignores workplace lookalikes whose words are joined by an encoded space", async (t) => {
  const listings = [
    { title: "Remote&nbsp;Support Endpoint Engineer" },
    { title: "Endpoint Engineer", departments: [{ name: "Remote&nbsp;IT&nbsp;Support" }] },
    { title: "Endpoint Engineer", departments: [{ name: "Exchange&nbsp;(Hybrid)" }] },
    { title: "Endpoint Engineer", departments: [{ name: "Hybrid&nbsp;Work" }] }
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({ jobs: listings.map((listing, index) => ({
    ...listing, id: index + 1, absolute_url: `https://job-boards.greenhouse.io/test/jobs/${index}`,
    updated_at: "2026-09-11T00:00:00Z", content: "Manage Intune and Jamf endpoints."
  })) }));
  const provider = atsBoardProviders.find((provider) => provider.id === "greenhouse")!;
  const jobs = await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt });
  assert.deepEqual(jobs.map((job) => job?.workplace), ["Unknown", "Unknown", "Unknown", "Hybrid"]);
});
