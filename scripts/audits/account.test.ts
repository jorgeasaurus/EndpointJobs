import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { initialFilterState } from "../../src/components/job-board/filter-model";
import {
  decodePreferences,
  encodePreferences,
  filtersForPreferenceSave,
  preferenceRow,
  shouldRestoreSavedFilters
} from "../../src/lib/account/preferences";
import {
  deleteAccountConfirmation,
  deletionConfirmed,
  jobsForBoardView,
  savedJobSnapshot
} from "../../src/lib/account/records";
import {
  listSavedIds,
  readPreferences,
  type AccountClient
} from "../../src/lib/account/store";

import { accountRoutes as routes } from "./fixtures/load-account-routes";

test("saved board filters restore only on a clean board URL", () => {
  const filters = { ...initialFilterState, query: "Intune", salaryOnly: true };
  const stored = encodePreferences({ filters, hideViewed: true, savedOnly: false });
  const decoded = decodePreferences(stored);
  assert.equal(decoded?.filters.query, "Intune");
  assert.equal(decoded?.filters.salaryOnly, true);
  assert.equal(decoded?.hideViewed, true);
  assert.equal(shouldRestoreSavedFilters("/board", ""), true);
  assert.equal(shouldRestoreSavedFilters("/board", "?q=Jamf"), false);
  assert.equal(shouldRestoreSavedFilters("/board", "??q=Jamf"), false, "/board??q=Jamf filters the page too");
  assert.equal(shouldRestoreSavedFilters("/intune", ""), false);
  assert.equal(decodePreferences(null), null);
  assert.equal(decodePreferences([]), null);
});

test("hide viewed on a shared board keeps the saved search", () => {
  const saved = { ...initialFilterState, query: "Intune" };
  const shared = { ...initialFilterState, query: "Jamf" };
  const kept = filtersForPreferenceSave({
    pageFilters: shared,
    savedFilters: saved,
    pageFiltersOwned: false
  });
  assert.equal(kept.query, "Intune");
  const keptRecord = encodePreferences({ filters: kept, hideViewed: true, savedOnly: false });
  assert.equal(keptRecord.q, "Intune");
  assert.equal(keptRecord.hideViewed, true);

  const edited = filtersForPreferenceSave({
    pageFilters: shared,
    savedFilters: saved,
    pageFiltersOwned: true
  });
  assert.equal(edited.query, "Jamf");
  assert.equal(
    filtersForPreferenceSave({
      pageFilters: shared,
      savedFilters: null,
      pageFiltersOwned: false
    }).query,
    "Jamf"
  );
});

test("deleting an account signs out before the next page load", () => {
  const route = readFileSync(new URL("../../src/app/api/account/delete/route.ts", import.meta.url), "utf8");
  const actions = readFileSync(new URL("../../src/app/account/account-actions.tsx", import.meta.url), "utf8");
  const hook = readFileSync(new URL("../../src/components/job-board/use-account-board.ts", import.meta.url), "utf8");
  assert.match(route, /signOut\(\{\s*scope:\s*"local"\s*\}\)/);
  assert.match(route, /expireAuthCookies\(request, response\)/);
  assert.match(actions, /signOut\(\{\s*scope:\s*"local"\s*\}\)/);
  assert.ok(actions.indexOf("signOut") < actions.indexOf('window.location.assign("/")'));
  assert.equal(hook.split("filtersRef.current = filters;").length, 2);
  assert.match(hook, /useEffect\(\(\) => \{\n\s+filtersRef\.current = filters;/);
});

test("preference rows keep schema version 1", () => {
  const row = preferenceRow("user-1", { filters: initialFilterState, hideViewed: false, savedOnly: false }, "2026-10-27T00:00:00.000Z");
  assert.equal(row.user_id, "user-1");
  assert.equal(row.schema_version, 1);
  assert.equal(row.filters.hideViewed, false);
  assert.equal(row.updated_at, "2026-10-27T00:00:00.000Z");
});

test("viewed jobs can be hidden and saved snapshots stay small", () => {
  const jobs = [{ id: "a" }, { id: "b" }];
  const view = { savedIds: new Set<string>(), savedOnly: false, viewedIds: new Set(["a"]) };
  assert.deepEqual(jobsForBoardView(jobs, { ...view, hideViewed: true }).map((job) => job.id), ["b"]);
  assert.deepEqual(jobsForBoardView(jobs, { ...view, hideViewed: false }).map((job) => job.id), ["a", "b"]);
  assert.deepEqual(savedJobSnapshot({
    title: "Endpoint Engineer",
    company: "Example",
    location: "Austin, TX",
    sourceUrl: "https://example.com/job",
    extra: "nope"
  } as never), {
    title: "Endpoint Engineer",
    company: "Example",
    location: "Austin, TX",
    sourceUrl: "https://example.com/job"
  });
});

test("account deletion requires the confirmation phrase", () => {
  assert.equal(deletionConfirmed(deleteAccountConfirmation), true);
  assert.equal(deletionConfirmed("delete"), false);
  assert.equal(deletionConfirmed(undefined), false);
});

test("account store reads preferences and saved jobs for the signed-in user", async () => {
  const calls: unknown[] = [];
  const client = fakeClient(calls, {
    preferences: { filters: { q: "Intune", hideViewed: true }, schema_version: 1 },
    saved: [{ job_id: "job-1", job_snapshot: { title: "Role", company: "Co", location: "Austin", sourceUrl: "https://example.com" }, saved_at: "2026-10-27T00:00:00.000Z" }]
  });
  const preferences = await readPreferences(client, "user-1");
  assert.equal(preferences?.filters.query, "Intune");
  assert.equal(preferences?.hideViewed, true);
  assert.deepEqual(await listSavedIds(client, "user-1"), ["job-1"]);
  assert.deepEqual(calls, [
    { table: "user_preferences", op: "select" },
    { table: "saved_jobs", op: "select" }
  ]);
});

test("the account page and privacy policy link to each other", () => {
  const privacy = readFileSync(new URL("../../src/app/privacy/page.tsx", import.meta.url), "utf8");
  const account = [
    readFileSync(new URL("../../src/app/account/page.tsx", import.meta.url), "utf8"),
    readFileSync(new URL("../../src/app/account/account-actions.tsx", import.meta.url), "utf8")
  ].join("\n");
  const menu = readFileSync(new URL("../../src/components/auth/account-menu.tsx", import.meta.url), "utf8");
  assert.match(privacy, /href="\/account"/);
  assert.match(account, /Export my data/);
  assert.match(account, /Clear view history/);
  assert.match(account, /Delete account/);
  assert.match(menu, /href="\/account"/);
  assert.match(menu, /Escape/);
  assert.match(menu, /pointerdown/);
});

function fakeClient(calls: unknown[], seed: { preferences: unknown; saved: unknown[] }): AccountClient {
  return {
    from(table) {
      return {
        select() {
          calls.push({ table, op: "select" });
          const data = table === "user_preferences" ? seed.preferences : table === "saved_jobs" ? seed.saved : [];
          const result = Promise.resolve({ data, error: null });
          return { eq: () => Object.assign(result, { maybeSingle: () => result, order: () => result }) };
        }
      };
    }
  };
}

function jsonRequest(
  method: "POST" | "PUT",
  body: unknown,
  headers: Record<string, string> = {}
) {
  return new Request("http://board.test/api/account", {
    method,
    headers: {
      host: "board.test",
      origin: "http://board.test",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers
    },
    body: JSON.stringify(body)
  });
}

function sameOriginDeleteRequest(headers: Record<string, string> = {}) {
  return new Request("http://board.test/api/account/views", {
    method: "DELETE",
    headers: {
      host: "board.test",
      origin: "http://board.test",
      "sec-fetch-site": "same-origin",
      ...headers
    }
  });
}

test("the preference and view routes write for the session user, whatever the body names", async () => {
  const { postView, putPreferences, writes } = await routes;
  writes.length = 0;
  const saved = await putPreferences(jsonRequest("PUT", { user_id: "user-2", q: "Intune", hideViewed: true }));
  const viewed = await postView(jsonRequest("POST", { userId: "user-2", jobId: "job-3" }));

  assert.equal(saved.status, 200);
  assert.equal(viewed.status, 200);
  const [preferences, view] = writes;
  assert.equal(preferences?.table, "user_preferences");
  assert.equal(preferences?.values.user_id, "user-1");
  const stored = decodePreferences(preferences?.values.filters);
  assert.equal(stored?.filters.query, "Intune");
  assert.equal(stored?.hideViewed, true);
  // record_job_view takes the user from auth.uid(), so the call names only the job.
  assert.deepEqual(view, { rpc: "record_job_view", values: { p_job_id: "job-3" } });
});

test("the views route needs a job id, and both write routes need a session", async () => {
  const { postView, putPreferences, setSignedIn, writes } = await routes;
  writes.length = 0;
  assert.equal((await postView(jsonRequest("POST", {}))).status, 400);
  setSignedIn(false);
  try {
    assert.equal((await putPreferences(jsonRequest("PUT", {}))).status, 401);
    assert.equal((await postView(jsonRequest("POST", { jobId: "job-3" }))).status, 401);
  } finally {
    setSignedIn(true);
  }
  assert.deepEqual(writes, []);
});

test("account mutation routes reject cross-origin, missing-origin, same-site, and non-JSON requests", async () => {
  const { deleteViews, postView, putPreferences, saveJob, unsaveJob, writes } = await routes;
  writes.length = 0;

  assert.equal((await putPreferences(jsonRequest("PUT", {}, { origin: "https://evil.example" }))).status, 403);
  assert.equal((await postView(jsonRequest("POST", { jobId: "job-3" }, { "sec-fetch-site": "same-site" }))).status, 403);
  assert.equal((await postView(jsonRequest("POST", { jobId: "job-3" }, { "content-type": "text/plain" }))).status, 415);
  assert.equal((await putPreferences(new Request("http://board.test/api/account/preferences", {
    method: "PUT",
    headers: { host: "board.test", "content-type": "application/json" },
    body: "{}"
  }))).status, 403);
  assert.equal((await deleteViews(sameOriginDeleteRequest({ origin: "https://sub.board.test", "sec-fetch-site": "same-site" }))).status, 403);
  assert.deepEqual(writes, []);

  assert.equal((await deleteViews(sameOriginDeleteRequest())).status, 200);
  assert.equal(writes.length, 1);

  for (const write of [saveJob, unsaveJob, postView, putPreferences, deleteViews]) {
    writes.length = 0;
    const wrongOrigin = jsonRequest("POST", { jobId: "job-3" }, { origin: "https://evil.example" });
    const wrongSite = jsonRequest("POST", { jobId: "job-3" }, { "sec-fetch-site": "cross-site" });
    assert.equal((await write(wrongOrigin)).status, 403);
    assert.equal((await write(wrongSite)).status, 403);
    assert.deepEqual(writes, []);
  }
  const deleteRoute = readFileSync(new URL("../../src/app/api/account/delete/route.ts", import.meta.url), "utf8");
  assert.match(deleteRoute, /export const POST = accountWriteRoute\(\{ requireJson: true \}/);
});

test("account export fails with 500 when any of the four Supabase queries errors", async () => {
  const { getAccountExport, resetQueryErrors, setQueryError } = await routes;
  resetQueryErrors();

  const ok = await getAccountExport();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const exported = await ok.json() as Record<string, unknown>;
  assert.deepEqual(Object.keys(exported), ["exportedAt", "profile", "preferences", "savedJobs", "jobViews"]);

  for (const table of ["profiles", "user_preferences", "saved_jobs", "job_views"]) {
    setQueryError(table, { message: `${table} failed` });
    try {
      const failed = await getAccountExport();
      assert.equal(failed.status, 500, `expected 500 when ${table} query fails`);
      assert.equal(failed.headers.get("cache-control"), "no-store", `expected no-store on ${table} error`);
    } finally {
      resetQueryErrors();
    }
  }
});

test("an account that is already deleted reports success when the local sign-out fails", async () => {
  const { deleteAccount, setSignOut, writes } = await routes;
  const failures = [
    () => { throw new Error("sign-out threw"); },
    () => Promise.reject(new Error("sign-out rejected"))
  ];
  try {
    for (const signOut of failures) {
      writes.length = 0;
      setSignOut(signOut);
      const cookie = "sb-project-auth-token=session";
      const response = await deleteAccount(jsonRequest("POST", { confirmation: deleteAccountConfirmation }, { cookie }));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { deleted: true });
      assert.match(response.headers.get("set-cookie") ?? "", /^sb-project-auth-token=;.*Max-Age=0/i);
      assert.deepEqual(writes, [{ op: "deleteUser", values: { id: "user-1" } }]);
    }
  } finally {
    setSignOut(async () => undefined);
  }
});
