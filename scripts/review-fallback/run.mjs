import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { runReviewFallback } from "./logic.mjs";

export function readConfig(env) {
  return {
    token: env.REVIEW_TRIGGER_TOKEN,
    contentsToken: env.CONTENTS_TOKEN ?? "",
    repo: env.GITHUB_REPOSITORY,
    prNumber: env.PR_NUMBER,
    headSha: env.HEAD_SHA,
    headPushedAt: env.HEAD_PUSHED_AT,
    headRef: env.HEAD_REF,
    action: env.PR_ACTION,
    // A value that is not a number must not poll without a pause or without an end.
    pollIntervalSeconds: Math.max(1, Number(env.POLL_INTERVAL_SECONDS ?? 30) || 0),
    pollTimeoutSeconds: Number(env.POLL_TIMEOUT_SECONDS ?? 600) || 0
  };
}

export async function main(env = process.env) {
  const { exitCode, summary, logs } = await runReviewFallback(readConfig(env));
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  logs.forEach((line) => console.log(line));
  return exitCode;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main();
