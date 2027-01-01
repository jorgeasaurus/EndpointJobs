import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parsePublishedJobsFeed } from "../../src/lib/feed-snapshot";
import type { JobsFeed } from "../../src/types/job";
import type { ProviderAdapter } from "../job-refresh/provider";
import { formatProviderError } from "../job-refresh/shared";

type RefreshOptions = {
  env: Record<string, string>;
  /** Response bodies by URL prefix. Any other request gets HTTP 500. */
  responses: Record<string, unknown>;
  /** What the last refresh wrote. */
  previousFeed?: JobsFeed;
};

// The responses go through a file: Linux refuses to start a process with an environment variable over 128 KB.
const stubFetch = `
  const { readFileSync } = await import("node:fs");
  const responses = JSON.parse(readFileSync(process.env.AUDIT_RESPONSES, "utf8"));
  globalThis.fetch = async (input) => {
    const match = Object.entries(responses).find(([prefix]) => String(input).startsWith(prefix));
    return match ? Response.json(match[1]) : new Response(null, { status: 500 });
  };
  await import("./scripts/refresh-jobs.ts");
`;

/** Runs the real refresh script against canned provider responses. */
export async function runRefresh({ env, responses, previousFeed }: RefreshOptions) {
  const directory = await mkdtemp(join(tmpdir(), "audit-refresh-"));
  const output = join(directory, "jobs.json");
  const responsesPath = join(directory, "responses.json");
  try {
    await writeFile(responsesPath, JSON.stringify(responses));
    if (previousFeed) await writeFile(output, JSON.stringify(previousFeed));
    const { error, status, stdout, stderr } = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", stubFetch],
      {
        encoding: "utf8",
        timeout: 60_000,
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH,
          JOB_OUTPUT_PATH: output,
          AUDIT_RESPONSES: responsesPath,
          ...env
        }
      }
    );
    if (error) throw error;
    if (status !== 0) throw new Error(`refresh exited with ${status}: ${stderr}`);
    const feed = parsePublishedJobsFeed(await readFile(output, "utf8"));
    if (!feed) throw new Error("refresh wrote something other than a jobs feed");
    return { feed, log: stdout + stderr };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** A Greenhouse API posting that the refresh accepts. */
export function greenhousePosting(id: number, title: string, ageInDays: number) {
  return {
    id,
    title,
    absolute_url: `https://example.com/jobs/${id}`,
    updated_at: new Date(Date.now() - ageInDays * 24 * 60 * 60 * 1000).toISOString(),
    location: { name: "Chicago, IL" },
    content: "Manage Windows endpoints with Intune."
  };
}

type ProviderRequest = { url: string; body: string };
type ProviderStub = {
  env?: Record<string, string | undefined>;
  fetchedAt?: Date;
  /** The JSON body, a whole Response, or undefined for a server error. */
  respond: (request: ProviderRequest) => unknown;
};

/** Runs one provider in this process and records what it asked for. Provider logs stay out of the audit report. */
export async function runProvider(provider: ProviderAdapter, { env = {}, fetchedAt = new Date(), respond }: ProviderStub) {
  const requests: ProviderRequest[] = [];
  const original = { fetch: globalThis.fetch, env: process.env, log: console.log, warn: console.warn };
  process.env = { ...original.env, ...env };
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name];
  globalThis.fetch = async (input, init) => {
    const request = { url: String(input), body: String(init?.body ?? "") };
    requests.push(request);
    const response = respond(request);
    if (response instanceof Response) return response;
    return response === undefined ? new Response(null, { status: 500 }) : Response.json(response);
  };
  console.log = () => undefined;
  console.warn = () => undefined;

  try {
    const jobs = await provider.fetchJobs({ url: provider.defaultUrl, fetchedAt });
    return { requests, jobs: jobs.filter((job) => job !== null), error: undefined };
  } catch (error) {
    return { requests, jobs: [], error: formatProviderError(error) };
  } finally {
    globalThis.fetch = original.fetch;
    process.env = original.env;
    console.log = original.log;
    console.warn = original.warn;
  }
}
