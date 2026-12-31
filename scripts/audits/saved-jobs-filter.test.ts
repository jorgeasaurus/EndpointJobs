import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { getEmptyResultsMessage } from "../../src/components/job-board/empty-results-message";
import { initialFilterState } from "../../src/components/job-board/filter-model";
import { filterStateFromSearchParams } from "../../src/components/job-board/filter-url";
import { boardResultsRequest } from "../../src/components/job-board/use-board-results";
import { devAuthFixture } from "../../src/lib/auth/dev-auth-fixture";
import { queryBoardMap, queryBoardPage } from "../../src/lib/board-page";
import { decodePreferences, encodePreferences } from "../../src/lib/account/preferences";
import { jobsForBoardView, presentBoardResults } from "../../src/lib/account/records";
import { savedBoardQuery } from "../../src/components/job-board/use-board-results";
import { privateHeaders, readE2eSavedIds } from "../../src/lib/account/saved-board";
import { accountRoutes } from "./fixtures/load-account-routes";
import { makeJob } from "./shared";

const feed = {
  updatedAt: "2026-10-27T00:00:00.000Z",
  source: { name: "Audit", url: "https://example.com/audit" },
  jobs: [
    makeJob({
      id: "saved-remote",
      title: "Saved remote role",
      company: "Alpha",
      sourceUrl: "https://example.com/saved-remote",
      applyUrl: "https://example.com/saved-remote/apply",
      mapLocation: { label: "Seattle", latitude: 47.6, longitude: -122.3 }
    }),
    makeJob({
      id: "saved-office",
      title: "Saved office role",
      company: "Beta",
      location: "Austin, TX",
      workplace: "On-site",
      sourceUrl: "https://example.com/saved-office",
      applyUrl: "https://example.com/saved-office/apply"
    }),
    makeJob({
      id: "other",
      title: "Unsaved role",
      company: "Gamma",
      tools: ["Jamf"],
      sourceUrl: "https://example.com/unsaved",
      applyUrl: "https://example.com/unsaved/apply"
    })
  ]
};

test("saved jobs only paginates the intersection with the other filters", () => {
  const saved = new Set(["saved-remote", "saved-office", "missing"]);
  const page = queryBoardPage(feed, initialFilterState, 1, { pageSize: 1, savedIds: saved });
  assert.equal(page.total, 2);
  assert.equal(page.totalPages, 2);
  assert.equal(page.pageSize, 1);
  assert.deepEqual(page.jobs.map((job) => job.id), ["saved-remote"]);
  assert.equal(page.trackedJobsCount, 3);
  assert.equal(queryBoardPage(feed, initialFilterState, 2, { pageSize: 1, savedIds: saved }).jobs[0]?.id, "saved-office");

  const searched = queryBoardPage(feed, { ...initialFilterState, query: "office" }, 1, { savedIds: saved });
  assert.deepEqual(searched.jobs.map((job) => job.id), ["saved-office"]);
  assert.equal(searched.total, 1);

  const none = queryBoardPage(feed, initialFilterState, 4, { savedIds: new Set() });
  assert.equal(none.total, 0);
  assert.deepEqual(none.jobs, []);
  assert.equal(none.page, 1);
  assert.equal(none.metrics.remoteJobsCount, 0);

  const unrestricted = queryBoardPage(feed, initialFilterState, 1, { savedIds: null });
  assert.equal(unrestricted.total, 3);
  assert.deepEqual(
    queryBoardMap(feed, initialFilterState, new Set(["saved-remote"])).map((job) => job.id),
    ["saved-remote"]
  );
  assert.deepEqual(
    queryBoardMap(feed, { ...initialFilterState, query: "office" }, new Set(["saved-remote"])).map((job) => job.id),
    []
  );
});

test("every saved job is listed, even one the public board folds into a duplicate", () => {
  const mapLocation = { label: "Austin, TX", latitude: 30.2672, longitude: -97.7431 };
  const copies = ["copy-a", "copy-b"].map((id) => makeJob({
    id,
    title: "Endpoint Engineer",
    company: "Delta",
    location: "Austin, TX",
    workplace: "On-site",
    mapLocation,
    sourceUrl: `https://example.com/${id}`,
    applyUrl: `https://example.com/${id}/apply`
  }));
  const copiesFeed = { ...feed, jobs: copies };
  const idsOf = (jobs: readonly { id: string }[]) => jobs.map((job) => job.id).sort();
  assert.equal(queryBoardPage(copiesFeed, initialFilterState, 1).total, 1);

  for (const saved of [["copy-a"], ["copy-b"], ["copy-a", "copy-b"]]) {
    const page = queryBoardPage(copiesFeed, initialFilterState, 1, { savedIds: new Set(saved) });
    assert.deepEqual(idsOf(page.jobs), saved);
    assert.equal(page.total, saved.length);
    assert.deepEqual(page.workplaceCounts, { Any: saved.length, Remote: 0, Hybrid: 0, "On-site": saved.length });
    assert.deepEqual(idsOf(queryBoardMap(copiesFeed, initialFilterState, new Set(saved))), saved);
  }

  const remoteOnly = queryBoardPage(copiesFeed, { ...initialFilterState, workplace: "Remote" }, 1, {
    savedIds: new Set(["copy-a"])
  });
  assert.equal(remoteOnly.total, 0);
  assert.equal(remoteOnly.workplaceCounts["On-site"], 1);
});

test("a saved job stays visible when hide viewed is also on", () => {
  const jobs = [{ id: "saved-viewed" }, { id: "saved-new" }, { id: "other-viewed" }];
  const savedIds = new Set(["saved-viewed", "saved-new"]);
  const viewedIds = new Set(["saved-viewed", "other-viewed"]);

  assert.deepEqual(
    jobsForBoardView(jobs, { savedIds, savedOnly: true, viewedIds, hideViewed: true }).map((job) => job.id),
    ["saved-viewed", "saved-new"]
  );
  assert.deepEqual(
    jobsForBoardView(jobs, { savedIds, savedOnly: false, viewedIds, hideViewed: true }).map((job) => job.id),
    ["saved-new"]
  );
  assert.deepEqual(
    jobsForBoardView(jobs, {
      savedIds: new Set(["saved-new"]),
      savedOnly: true,
      viewedIds,
      hideViewed: false
    }).map((job) => job.id),
    ["saved-new"]
  );
});

test("saved jobs only is a private preference and a shared URL cannot turn it on", () => {
  const stored = encodePreferences({ filters: { ...initialFilterState, query: "Intune" }, hideViewed: true, savedOnly: true });
  const decoded = decodePreferences(stored);
  assert.equal(decoded?.savedOnly, true);
  assert.equal(decoded?.hideViewed, true);
  assert.equal(decoded?.filters.query, "Intune");
  assert.equal(decodePreferences({ q: "Jamf", hideViewed: true })?.savedOnly, false);
  assert.equal(filterStateFromSearchParams(new URLSearchParams("savedOnly=1&saved=1&q=Jamf")).query, "Jamf");

  const params = filterStateFromSearchParams(new URLSearchParams("q=Jamf"));
  const request = boardResultsRequest(params, 1, { kind: "session", token: "2" });
  assert.equal(request.path, "/api/board/saved");
  assert.equal(request.params.get("saved"), "1");
  assert.equal(request.params.get("q"), "Jamf");
  assert.equal(request.params.has("savedOnly"), false);
  const fixture = boardResultsRequest(initialFilterState, 1, { kind: "fixture", ids: ["job-a", "job-b"] });
  assert.equal(fixture.path, "/api/board/saved");
  assert.equal(fixture.params.get("e2e-saved"), "job-a,job-b");
  const off = boardResultsRequest(initialFilterState, 2, { kind: "off" });
  assert.equal(off.path, "/api/board");
  assert.equal(off.params.get("page"), "2");
  assert.equal(off.params.has("saved"), false);

  const fixtureAccount = (search: string) => {
    const account = devAuthFixture(search, true)?.account;
    return account?.kind === "fixture" ? account.fixture : null;
  };
  assert.equal(fixtureAccount("?e2e-auth=in&savedOnly=1&saved=1")?.savedOnly, false);
  assert.deepEqual(fixtureAccount("?e2e-auth=in&e2e-saved=job-a&e2e-saved-only=1&e2e-viewed=job-a&e2e-hide-viewed=1"), {
    savedIds: ["job-a"],
    viewedIds: ["job-a"],
    hideViewed: true,
    savedOnly: true
  });
  assert.equal(devAuthFixture("?e2e-auth=in&e2e-saved-only=1", false), null);
  assert.equal(devAuthFixture("?savedOnly=1", true), null);
});

test("saved board access uses the caller session and the dev fixture never bypasses production", () => {
  assert.equal(readE2eSavedIds("job-a,job-b", false), null);
  assert.equal(readE2eSavedIds(null, true), null);
  assert.deepEqual([...readE2eSavedIds("job-a, job-a", true) ?? []], ["job-a"]);
  assert.equal(readE2eSavedIds("", true)?.size, 0);

  const savedRoute = readFileSync(new URL("../../src/app/api/board/saved/route.ts", import.meta.url), "utf8");
  const savedMapRoute = readFileSync(new URL("../../src/app/api/board/saved/map/route.ts", import.meta.url), "utf8");
  const loader = readFileSync(new URL("../../src/app/api/board/saved/saved-ids.ts", import.meta.url), "utf8");
  const publicRoute = readFileSync(new URL("../../src/app/api/board/route.ts", import.meta.url), "utf8");
  assert.match(loader, /requireAccountUser/);
  assert.match(loader, /from\("saved_jobs"\)/);
  assert.match(loader, /user\.id/);
  assert.match(savedRoute, /savedIdsForRequest/);
  assert.deepEqual(privateHeaders, { "Cache-Control": "private, no-store" });
  assert.match(savedRoute, /headers: privateHeaders/);
  assert.match(savedMapRoute, /savedIdsForRequest/);
  assert.match(savedMapRoute, /headers: privateHeaders/);
  assert.doesNotMatch(`${loader}\n${savedRoute}\n${savedMapRoute}`, /service_role|SUPABASE_SERVICE_ROLE_KEY|createAdminClient/);
  assert.doesNotMatch(publicRoute, /saved_jobs|requireAccountUser|service_role/);
});

test("fixture IDs, even an empty set, replace the caller's rows, and everyone else needs a session", async () => {
  const { savedIdsForRequest, setSignedIn } = await accountRoutes;
  const savedIds = async (query: string) => {
    const saved = await savedIdsForRequest(new URLSearchParams(query));
    return saved.kind === "ids" ? [...saved.ids] : saved.response.status;
  };
  const previous = process.env.E2E_FIXTURES;
  try {
    process.env.E2E_FIXTURES = "1";
    assert.deepEqual(await savedIds("e2e-saved=job-a,job-b"), ["job-a", "job-b"]);
    assert.deepEqual(await savedIds("e2e-saved="), []);
    assert.deepEqual(await savedIds(""), ["job-1"]);

    delete process.env.E2E_FIXTURES;
    assert.deepEqual(await savedIds("e2e-saved=job-a"), ["job-1"]);
    setSignedIn(false);
    assert.equal(await savedIds("e2e-saved=job-a"), 401);
    process.env.E2E_FIXTURES = "1";
    assert.deepEqual(await savedIds("e2e-saved=job-a"), ["job-a"]);
    assert.equal(await savedIds(""), 401);
  } finally {
    setSignedIn(true);
    if (previous === undefined) delete process.env.E2E_FIXTURES;
    else process.env.E2E_FIXTURES = previous;
  }
});

test("unsaving a visible job updates the saved page immediately", () => {
  const page = presentBoardResults({
    jobs: [{ id: "kept" }, { id: "dropped" }],
    total: 2,
    page: 1,
    pageSize: 20,
    totalPages: 1,
    savedIds: new Set(["kept"]),
    viewedIds: new Set(["kept"]),
    savedOnly: true,
    hideViewed: true,
    pendingScope: false,
    loading: false,
    requestedPage: 1
  });
  assert.deepEqual(page.listedJobs.map((job) => job.id), ["kept"]);
  assert.equal(page.totalJobs, 1);
  assert.equal(page.viewingSaved, true);
  assert.equal(savedBoardQuery({
    accountKind: "account",
    savedIds: new Set(["kept"]),
    savedOnly: false,
    savedToken: "1"
  }).kind, "off");
});

test("an empty shortlist tells the user to press Save", () => {
  assert.match(getEmptyResultsMessage(initialFilterState, { savedOnly: true, savedJobCount: 0 }), /no saved jobs/i);
  assert.match(getEmptyResultsMessage(initialFilterState, { savedOnly: true, savedJobCount: 0 }), /Save/);
  assert.match(getEmptyResultsMessage(initialFilterState, { savedOnly: true, savedJobCount: 2 }), /saved jobs match/i);
  assert.match(getEmptyResultsMessage({ ...initialFilterState, query: "zzzz" }), /zzzz/);
});
