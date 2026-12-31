import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { runReviewFallback } from "./logic.mjs";

export function readConfig(env) {
  // A value that is not a number keeps the default, so a typo cannot poll without a pause or without an end.
  const interval = Number(env.POLL_INTERVAL_SECONDS ?? 30);
  const timeout = Number(env.POLL_TIMEOUT_SECONDS ?? 600);
  return {
    token: env.REVIEW_TRIGGER_TOKEN,
    contentsToken: env.CONTENTS_TOKEN ?? "",
    repo: env.GITHUB_REPOSITORY,
    prNumber: env.PR_NUMBER,
    headSha: env.HEAD_SHA,
    headPushedAt: env.HEAD_PUSHED_AT,
    headRef: env.HEAD_REF,
    action: env.PR_ACTION,
    pollIntervalSeconds: Number.isFinite(interval) ? Math.max(1, interval) : 30,
    pollTimeoutSeconds: timeout >= 0 && timeout < Infinity ? timeout : 600
  };
}

export async function main(env = process.env) {
  const { exitCode, summary, logs } = await runReviewFallback(readConfig(env));
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  logs.forEach((line) => console.log(line));
  return exitCode;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main();
