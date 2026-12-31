import { z } from "zod";

import { isKnownCrawler } from "@/lib/known-crawler";

// Kept apart from other sites' keys, so several projects can share one database.
const defaultKey = "endpointjobs:visits:total";
const requestTimeoutMs = 2000;
const automatedBrowser = /HeadlessChrome|Lighthouse/;

type VisitStore = { key: string; token: string; url: string };
type Environment = Record<string, string | undefined>;

// A key that was never written reads as null.
const storeAnswer = z.object({ result: z.unknown().transform((result) => Number(result ?? 0)) });

/** Reads the variables that Vercel's Upstash Redis integration adds, under either of its names. */
export function resolveVisitStore(env: Environment = process.env): VisitStore | null {
  const url = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || "").trim().replace(/\/+$/, "");
  const token = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || "").trim();
  if (!url || !token) return null;
  return { key: env.VISITS_COUNTER_KEY?.trim() || defaultKey, token, url };
}

/** Crawlers, automated browsers, and preview deployments read the total without adding to it. */
export function countsAsVisit(userAgent: string, env: Environment = process.env) {
  return env.VERCEL_ENV !== "preview" && !isKnownCrawler(userAgent) && !automatedBrowser.test(userAgent);
}

/** Browsers send Origin with every POST, so a missing one is not a page visit. */
export function isSameOrigin(origin: string | null, host: string | null) {
  if (!origin || !host || !URL.canParse(origin)) return false;
  return new URL(origin).host === host.split(",")[0]?.trim().toLowerCase();
}

export async function runVisitCommand(command: "get" | "incr", store: VisitStore, fetchImpl: typeof fetch = fetch) {
  const response = await fetchImpl(`${store.url}/${command}/${encodeURIComponent(store.key)}`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${store.token}` },
    method: "POST",
    signal: AbortSignal.timeout(requestTimeoutMs)
  });
  if (!response.ok) throw new Error(`visit store responded with HTTP ${response.status}`);

  const { result: count } = storeAnswer.parse(await response.json());
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("visit store returned an invalid count");
  return count;
}
