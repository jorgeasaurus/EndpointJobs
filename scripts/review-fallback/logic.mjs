/**
 * Requests a GitHub Copilot review for a pull request head, and asks Bugbot instead when Copilot is unavailable.
 * The workflow runs this without installing dependencies, so it uses only what Node 20 ships.
 */

export const COPILOT_REVIEWER = "copilot-pull-request-reviewer[bot]";
export const BUGBOT_COMMENT_BODY = "bugbot run";

const copilotLogin = /^copilot-pull-request-reviewer(?:\[bot\])?$/i;

/**
 * Conservative, case-insensitive phrases. A normal review that merely
 * mentions a quota field or asks for a usage limit does not match.
 */
const usageLimitPatterns = [
  /quota (?:limit|exhausted|exceeded)/,
  /exceeded (?:your|their|the) monthly quota/,
  /reached (?:your|their|its|the) (?:monthly )?quota/,
  /out of credits?/,
  /insufficient credits?/,
  /no remaining (?:premium requests?|credits?)/,
  /(?:credit|usage) limit (?:exceeded|exhausted|reached)/,
  /(?:exceeded|exhausted|reached) (?:your|their|the |a )?(?:credit|usage) limit/,
  /premium requests? (?:limit )?(?:exceeded|exhausted|reached|depleted)/,
  /(?:exceeded|exhausted|reached|depleted).{0,40}premium requests?/
];

const inputFormats = {
  repo: /^[\w.-]+\/[\w.-]+$/,
  prNumber: /^[1-9]\d*$/,
  headSha: /^[0-9a-f]{40}$/i
};

/** On these actions `updated_at` is the time of the action, not of the push that set the head. */
const actionsWithoutPush = ["ready_for_review", "reopened"];
const pushActivityTypes = ["push", "force_push", "branch_creation"];
/** GitHub leaves the state out of some review payloads. */
const submittedReviewState = /^(?:approved|changes_requested|commented|dismissed)?$/i;

const limitSources = {
  review: "review",
  "review-comment": "review comment",
  "issue-comment": "pull request comment"
};

const summaryLines = {
  "skipped-no-token": () => [
    "`REVIEW_TRIGGER_TOKEN` is not set, so Copilot was not requested and Bugbot was not triggered.",
    "Add a fine-grained PAT with Pull requests read and write on this repository. See `docs/review-fallback.md`."
  ],
  "copilot-reviewed": ({ sha }) => [`Copilot reviewed head \`${sha}\`.`],
  "bugbot-triggered": ({ sha, detail }) => [
    `Copilot was unavailable (${detail}).`,
    `Posted \`${BUGBOT_COMMENT_BODY}\` for head \`${sha}\`.`
  ],
  "bugbot-already-requested": ({ sha, detail }) => [
    `Copilot was unavailable (${detail}).`,
    `A \`${BUGBOT_COMMENT_BODY}\` comment already covers head \`${sha}\`, so another comment was not posted.`
  ],
  failed: ({ detail }) => [
    `Review fallback failed before it could finish (${detail}).`,
    "Bugbot was not triggered."
  ]
};

/** @typedef {keyof typeof summaryLines} Outcome */

export async function runReviewFallback(options) {
  const secrets = [options.token, options.contentsToken];
  const notes = [];
  const report = ({ outcome, reason = "", log }) => {
    const detail = redact(reason, ...secrets);
    return {
      exitCode: outcome === "failed" ? 1 : 0,
      outcome,
      reason: detail,
      summary: renderSummary({ outcome, headSha: options.headSha, detail }),
      logs: [...notes, log].map((line) => redact(line, ...secrets))
    };
  };
  if (!options.token?.trim()) {
    return report({
      outcome: "skipped-no-token",
      log: "::notice title=Review fallback::REVIEW_TRIGGER_TOKEN is not set. Create a fine-grained PAT scoped to this "
        + "repository with Pull requests read and write, add it as the REVIEW_TRIGGER_TOKEN Actions secret, and see "
        + "docs/review-fallback.md. Copilot was not requested."
    });
  }
  try {
    return report(await reviewHead(options, notes));
  } catch (error) {
    return report({ outcome: "failed", reason: error.message, log: `Review fallback failed: ${error.message}` });
  }
}

/** @returns {Promise<{ outcome: Outcome, reason?: string, log: string }>} */
async function reviewHead({ now = Date.now, ...options }, notes) {
  const malformed = Object.keys(inputFormats).filter((name) => !inputFormats[name].test(options[name]));
  if (malformed.length > 0) throw new Error(`Missing or malformed: ${malformed.join(", ")}`);
  const { token, repo, prNumber } = options;
  const { github = createGithubClient({ token, repo }) } = options;
  const headSha = options.headSha.toLowerCase();
  const run = { ...options, github, headSha, now, requestedAtMs: now() };

  const unavailable = await requestCopilot(github, prNumber) ?? await waitForCopilot(run, notes);
  if (!unavailable) return { outcome: "copilot-reviewed", log: `Copilot reviewed ${headSha}.` };

  if (await isBugbotRequested(run)) {
    const log = `Copilot unavailable (${unavailable}). bugbot run already covers ${headSha}.`;
    return { outcome: "bugbot-already-requested", reason: unavailable, log };
  }
  const posted = await send(github, "POST", `/issues/${prNumber}/comments`, { body: BUGBOT_COMMENT_BODY });
  // Bugbot reacts only to the exact comment.
  if (!isExactBugbotBody(posted.body?.body ?? BUGBOT_COMMENT_BODY)) {
    throw new Error("Bugbot comment was stored with an unexpected body");
  }
  const log = `Copilot unavailable (${unavailable}). Posted bugbot run for ${headSha}.`;
  return { outcome: "bugbot-triggered", reason: unavailable, log };
}

async function isBugbotRequested({ github, prNumber, headSha, action, headPushedAt, requestedAtMs, ...options }) {
  const issueComments = await listAll(github, `/issues/${prNumber}/comments`);
  const headPushedAtMs = actionsWithoutPush.includes(action)
    ? await findPushTime(connectContents(options), options.headRef, headSha)
    : Date.parse(headPushedAt) || requestedAtMs;
  const { known, requested } = bugbotAlreadyRequestedForHead({ issueComments, headPushedAtMs });
  if (!known) throw new Error(`GET /activity did not include a push timestamp for ${headSha}`);
  return requested;
}

/** @returns {Promise<string | undefined>} why Copilot cannot be asked, if it cannot */
async function requestCopilot(github, prNumber) {
  const response = await github.request("POST", `/pulls/${prNumber}/requested_reviewers`, {
    reviewers: [COPILOT_REVIEWER]
  });
  return isSuccess(response) ? undefined : `Copilot review request returned ${describeFailure(response)}`;
}

/** @returns {Promise<string | undefined>} why Copilot is unavailable, or undefined once it has reviewed the head */
async function waitForCopilot(options, notes) {
  const { github, prNumber, headSha, requestedAtMs, pollIntervalSeconds, pollTimeoutSeconds, now } = options;
  const { sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = options;
  const deadline = requestedAtMs + pollTimeoutSeconds * 1000;
  for (;;) {
    const activity = await loadActivity(github, prNumber).catch((error) => {
      // A failed read, such as a 502, must not end the wait early.
      notes.push(`Copilot poll read failed: ${error.message}`);
      return {};
    });
    const state = classifyCopilotActivity({ ...activity, headSha, requestedAtMs });
    if (state.kind === "reviewed") return undefined;
    if (state.kind === "unavailable") {
      return `Copilot ${limitSources[state.source]} reports a usage, quota, or credit limit`;
    }

    const remaining = deadline - now();
    if (remaining <= 0) {
      const timeout = `no Copilot review for this head after ${Math.round(pollTimeoutSeconds)}s`;
      return [timeout, ...notes.slice(-1)].join(". ");
    }
    await sleep(Math.min(pollIntervalSeconds * 1000, remaining));
  }
}

/**
 * @returns {{ kind: "reviewed" } | { kind: "unavailable", source: keyof typeof limitSources } | { kind: "pending" }}
 */
export function classifyCopilotActivity({
  headSha,
  reviews = [],
  reviewComments = [],
  issueComments = [],
  requestedAtMs = 0
}) {
  const isCopilot = ({ user }) => copilotLogin.test(user?.login);
  const reportsLimit = ({ body }) => indicatesUsageLimit(body);
  const headReviews = reviews.filter((review) =>
    isCopilot(review) && isSameSha(review.commit_id, headSha) && submittedReviewState.test(review.state ?? ""));
  const isLimitedInline = reviewComments.some((comment) =>
    isCopilot(comment)
    && [comment.commit_id, comment.original_commit_id].some((sha) => isSameSha(sha, headSha))
    && reportsLimit(comment));
  const isLimitedOnIssue = issueComments.some((comment) =>
    isCopilot(comment) && Date.parse(comment.created_at) >= requestedAtMs && reportsLimit(comment));

  if (!isLimitedInline && headReviews.some((review) => !reportsLimit(review))) return { kind: "reviewed" };
  if (headReviews.some(reportsLimit)) return { kind: "unavailable", source: "review" };
  if (isLimitedInline) return { kind: "unavailable", source: "review-comment" };
  if (isLimitedOnIssue) return { kind: "unavailable", source: "issue-comment" };
  return { kind: "pending" };
}

export function indicatesUsageLimit(body) {
  const text = (body ?? "").toLowerCase().replace(/\s+/g, " ");
  return usageLimitPatterns.some((pattern) => pattern.test(text));
}

function isSameSha(sha, headSha) {
  return sha?.toLowerCase() === headSha.toLowerCase();
}

/**
 * A `bugbot run` comment covers this head when it was created at or after the head's push.
 * @returns {{ known: boolean, requested: boolean }} `known` is false when the push time is not usable
 */
export function bugbotAlreadyRequestedForHead({ issueComments, headPushedAtMs }) {
  const requested = issueComments.some(({ body, created_at: createdAt }) =>
    isExactBugbotBody(body) && Date.parse(createdAt) >= headPushedAtMs);
  return { known: Number.isFinite(headPushedAtMs), requested };
}

export function isExactBugbotBody(body) {
  return body?.trim() === BUGBOT_COMMENT_BODY;
}

function connectContents({ contentsGithub, contentsToken, repo }) {
  if (contentsGithub) return contentsGithub;
  if (!contentsToken?.trim()) throw new Error("CONTENTS_TOKEN is not set");
  return createGithubClient({ token: contentsToken, repo });
}

/** The committer date can be earlier than the push, so the push time comes from repository activity. */
async function findPushTime(github, headRef, headSha) {
  if (!headRef?.trim()) throw new Error("HEAD_REF is required");
  const query = new URLSearchParams({ ref: headRef.trim(), per_page: "100", direction: "desc" });
  for (let page = 0; page < 10; page += 1) {
    const { items, headers } = await getList(github, `/activity?${query}`);
    const push = items.find((item) =>
      isSameSha(item.after, headSha) && pushActivityTypes.includes(item.activity_type));
    if (push) return Date.parse(push.timestamp);

    const cursor = /[?&]before=([^&>]+)[^,]*rel="next"/i.exec(headers?.link)?.[1];
    if (!cursor || items.length === 0) break;
    query.set("before", decodeURIComponent(cursor));
  }
  throw new Error(`GET /activity did not include a push for ${headSha}`);
}

async function loadActivity(github, prNumber) {
  const [reviews, reviewComments, issueComments] = await Promise.all([
    listAll(github, `/pulls/${prNumber}/reviews`),
    listAll(github, `/pulls/${prNumber}/comments`),
    listAll(github, `/issues/${prNumber}/comments`)
  ]);
  return { reviews, reviewComments, issueComments };
}

async function listAll(github, path) {
  const all = [];
  const firstIds = new Set();
  for (let page = 1; page <= 20; page += 1) {
    const { items } = await getList(github, `${path}?per_page=100&page=${page}`);
    // A server that ignores `page` would send the first page every time.
    if (firstIds.has(items[0]?.id)) break;
    firstIds.add(items[0]?.id);
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

/** A proxy can answer 200 with a body that is not a list. */
async function getList(github, path) {
  const { body, headers } = await send(github, "GET", path);
  return { items: Array.isArray(body) ? body.filter(Boolean) : [], headers };
}

async function send(github, method, path, body) {
  const response = await github.request(method, path, body);
  if (isSuccess(response)) return response;
  throw new Error(`${method} ${path.split("?")[0]} failed with ${describeFailure(response)}`);
}

export function createGithubClient({ token, repo, fetchImpl = globalThis.fetch }) {
  return {
    async request(method, path, body) {
      const response = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token.trim()}`,
          "X-GitHub-Api-Version": "2026-03-10",
          "User-Agent": "endpointjobs-review-fallback",
          ...(body ? { "Content-Type": "application/json" } : {})
        },
        body: JSON.stringify(body)
      }).catch((error) => {
        throw new Error(`GitHub request failed: ${error?.message ?? "request failed"}`);
      });
      return {
        status: response.status,
        body: parseBody(await response.text()),
        headers: { link: response.headers?.get("link") }
      };
    }
  };
}

/** Gateway errors arrive as HTML. */
function parseBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 240) };
  }
}

function isSuccess({ status }) {
  return status >= 200 && status < 300;
}

function describeFailure({ status, body }) {
  const detail = (body?.message ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  return detail ? `HTTP ${status}: ${detail}` : `HTTP ${status}`;
}

export function redact(text, ...secrets) {
  return secrets
    .map((secret) => secret?.trim())
    .filter(Boolean)
    .reduce((value, secret) => value.replaceAll(secret, "[redacted]"), text)
    .replace(/bearer\s+\S+/gi, "bearer [redacted]")
    .replace(/\b(?:gh[pousr]_|github_pat_)\w+/g, "[redacted]");
}

export function renderSummary({ outcome, headSha, detail }) {
  const markerSha = inputFormats.headSha.test(headSha) ? headSha.toLowerCase() : "";
  return [
    "## Review fallback",
    "",
    ...summaryLines[outcome]({ sha: markerSha, detail }),
    "",
    `<!-- review-fallback: outcome=${outcome} sha=${markerSha} -->`
  ].join("\n");
}
