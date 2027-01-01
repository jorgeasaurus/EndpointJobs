import assert from "node:assert/strict";
import test from "node:test";

import { classifyCopilotActivity, runReviewFallback } from "./logic.mjs";
import { readConfig } from "./run.mjs";

const HEAD = "a".repeat(40);
const copilot = { login: "copilot-pull-request-reviewer[bot]" };
const reopenedEnv = { PR_ACTION: "reopened", CONTENTS_TOKEN: "fixture-contents" };
const nextPage = '<https://api.github.com/repos/o/r/activity?ref=feature&before=next>; rel="next"';

/** Runs the workflow's configuration against canned GitHub answers. No answer means an empty list. */
async function runWith(context, { env = {}, answers = {} }) {
  const requests = [];
  let now = Date.parse("2026-10-27T12:00:00Z");
  context.mock.method(globalThis, "fetch", async (input, { method }) => {
    const url = new URL(input);
    const route = `${method} ${url.pathname.replace("/repos/o/r", "")}`;
    requests.push({ route, search: url.search });
    const answer = answers[route] ?? { body: [] };
    if (answer.rejection) throw answer.rejection;
    return new Response(answer.text ?? JSON.stringify(answer.body), {
      status: 200,
      headers: answer.link ? { link: answer.link } : {}
    });
  });
  const result = await runReviewFallback({
    ...readConfig({
      REVIEW_TRIGGER_TOKEN: "fixture-review",
      GITHUB_REPOSITORY: "o/r",
      PR_NUMBER: "12",
      HEAD_SHA: HEAD,
      HEAD_REF: "feature",
      HEAD_PUSHED_AT: "2026-10-27T11:59:00Z",
      POLL_TIMEOUT_SECONDS: "60",
      ...env
    }),
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    }
  });
  return { result, requests, count: (route) => requests.filter((request) => request.route === route).length };
}

test("a bugbot comment that GitHub stored with another body fails the run", async (context) => {
  for (const body of ["bugbot run (edited by filter)", ""]) {
    const { result } = await runWith(context, { answers: { "POST /issues/12/comments": { body: { body } } } });
    assert.equal(result.exitCode, 1);
    assert.equal(result.outcome, "failed");
    assert.equal(result.reason, "Bugbot comment was stored with an unexpected body");
  }
});

test("a list answer that is not a list counts as empty", async (context) => {
  for (const answer of [{ body: { message: "x" } }, { text: "<html>proxy</html>" }, { text: "" }, { body: [null] }]) {
    const { result, count } = await runWith(context, {
      answers: { "GET /pulls/12/reviews": answer, "GET /issues/12/comments": answer }
    });
    assert.equal(result.outcome, "bugbot-triggered");
    assert.equal(result.reason, "no Copilot review for this head after 60s");
    assert.equal(count("POST /issues/12/comments"), 1);
  }
  const { result } = await runWith(context, {
    env: reopenedEnv,
    answers: { "GET /activity": { body: { message: "x" } } }
  });
  assert.equal(result.reason, `GET /activity did not include a push for ${HEAD}`);
});

test("a server that repeats one full page is read twice, not twenty times", async (context) => {
  const body = Array.from({ length: 100 }, (_, id) => ({ id: id + 1, body: "hello" }));
  const { count } = await runWith(context, {
    env: { POLL_TIMEOUT_SECONDS: "0" },
    answers: { "GET /issues/12/comments": { body } }
  });
  // Two for the poll and two before posting.
  assert.equal(count("GET /issues/12/comments"), 4);
});

test("reopened without a contents token or a head ref fails before it reads activity", async (context) => {
  for (const [env, reason] of [
    [{ CONTENTS_TOKEN: undefined }, "CONTENTS_TOKEN is not set"],
    [{ CONTENTS_TOKEN: " " }, "CONTENTS_TOKEN is not set"],
    [{ HEAD_REF: undefined }, "HEAD_REF is required"],
    [{ HEAD_REF: " " }, "HEAD_REF is required"]
  ]) {
    const { result, count } = await runWith(context, { env: { ...reopenedEnv, ...env } });
    assert.equal(result.outcome, "failed");
    assert.equal(result.reason, reason);
    assert.equal(count("GET /activity"), 0);
    assert.equal(count("POST /issues/12/comments"), 0);
  }
});

test("a push without a usable timestamp fails instead of posting", async (context) => {
  for (const timestamp of [undefined, "not-a-time"]) {
    const { result, count } = await runWith(context, {
      env: reopenedEnv,
      answers: { "GET /activity": { body: [{ activity_type: "push", after: HEAD, timestamp }] } }
    });
    assert.equal(result.reason, `GET /activity did not include a push timestamp for ${HEAD}`);
    assert.equal(count("POST /issues/12/comments"), 0);
  }
});

test("an empty activity page ends the search even when it names a next page", async (context) => {
  const { result, count } = await runWith(context, {
    env: reopenedEnv,
    answers: { "GET /activity": { body: [], link: nextPage } }
  });
  assert.equal(result.outcome, "failed");
  assert.equal(count("GET /activity"), 1);
});

test("unusable poll settings keep their defaults", () => {
  for (const value of ["abc", "Infinity"]) {
    const config = readConfig({ POLL_INTERVAL_SECONDS: value, POLL_TIMEOUT_SECONDS: value });
    assert.equal(config.pollIntervalSeconds, 30);
    assert.equal(config.pollTimeoutSeconds, 600);
  }
  assert.equal(readConfig({ POLL_TIMEOUT_SECONDS: "-5" }).pollTimeoutSeconds, 600);
});

test("only a submitted review completes the wait", () => {
  const read = (review) =>
    classifyCopilotActivity({ headSha: HEAD, reviews: [{ user: copilot, commit_id: HEAD, body: "", ...review }] }).kind;
  for (const state of ["QUEUED", "pending", "PENDING"]) assert.equal(read({ state }), "pending", state);
  for (const state of ["COMMENTED", "approved", "CHANGES_REQUESTED", "DISMISSED", "", undefined]) {
    assert.equal(read({ state }), "reviewed", state);
  }
});

test("commit ids match in any letter case", async (context) => {
  const upper = HEAD.toUpperCase();
  const reviewComments = [{ user: copilot, original_commit_id: upper, body: "Out of credits" }];
  assert.equal(classifyCopilotActivity({ headSha: HEAD, reviewComments }).source, "review-comment");

  const reviews = [{ user: copilot, commit_id: upper, state: "COMMENTED", body: "ok" }];
  const reviewed = await runWith(context, { answers: { "GET /pulls/12/reviews": { body: reviews } } });
  assert.equal(reviewed.result.outcome, "copilot-reviewed");

  const push = { activity_type: "push", after: upper, timestamp: "2026-10-27T11:00:00Z" };
  const pushed = await runWith(context, { env: reopenedEnv, answers: { "GET /activity": { body: [push] } } });
  assert.equal(pushed.result.outcome, "bugbot-triggered");
});

test("a failed request names GitHub whatever was thrown", async (context) => {
  for (const [rejection, detail] of [[new TypeError("fetch failed"), "fetch failed"], ["hang up", "request failed"]]) {
    const { result } = await runWith(context, { answers: { "POST /pulls/12/requested_reviewers": { rejection } } });
    assert.equal(result.reason, `GitHub request failed: ${detail}`);
  }
});
