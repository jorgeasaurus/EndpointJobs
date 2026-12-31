import { z } from "zod";

import { closingDate, publicationDate, timeLeft } from "../employer-snapshot";
import { cleanText, getNonNegativeInteger, getPositiveInteger, stripHtml } from "../shared";
import { required, rows, text, texts } from "../wire";

export class WorkdayThrottledError extends Error {}

type Settled =
  | { kind: "ok"; json: unknown }
  /** HTTP 404 or 410: the posting is gone. */
  | { kind: "closed"; error: Error };

type Outcome =
  | Settled
  | { kind: "throttled"; error: WorkdayThrottledError; retryAfterMs: number | undefined }
  | { kind: "transient"; error: unknown }
  | { kind: "fatal"; error: unknown };

/**
 * Workday throttles GitHub runners one tenant at a time: every query on a site gets 429 for tens of
 * seconds while neighbouring sites answer, and no Retry-After header is sent. One such response can
 * abort the whole refresh, so a 429 waits through a long schedule. Gateway errors, timeouts and HTML
 * bot-check pages get short retries. Anything else fails at once.
 */
async function requestWorkday(url: string, init: RequestInit, deadline: number): Promise<Settled> {
  const throttleDelays = getThrottleDelays();
  const transientDelays = getTransientDelays();

  while (true) {
    const outcome = await attempt(url, init, deadline);
    switch (outcome.kind) {
      case "ok":
      case "closed":
        return outcome;
      case "fatal":
        throw outcome.error;
      case "throttled": {
        const scheduled = throttleDelays.shift();
        await backOff(scheduled === undefined ? undefined : outcome.retryAfterMs ?? scheduled, deadline, outcome.error);
        break;
      }
      case "transient":
        await backOff(transientDelays.shift(), deadline, outcome.error);
    }
  }
}

/** Gives up with the last error when the schedule is used up or the wait would pass the deadline. */
async function backOff(delayMs: number | undefined, deadline: number, error: unknown) {
  if (delayMs === undefined || Date.now() + delayMs >= deadline) throw error;
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}

async function attempt(url: string, init: RequestInit, deadline: number): Promise<Outcome> {
  try {
    const signal = AbortSignal.timeout(Math.min(15_000, timeLeft(deadline)));
    const response = await fetch(url, { ...init, signal });
    if (!response.ok) return classifyFailure(response);
    const json: unknown = JSON.parse(await response.text());
    timeLeft(deadline);
    return { kind: "ok", json };
  } catch (error) {
    // A SyntaxError here is a body that is not JSON, such as a bot check.
    return { kind: error instanceof SyntaxError || isTimeout(error) ? "transient" : "fatal", error };
  }
}

function classifyFailure({ status, statusText, headers }: Response): Outcome {
  const message = `Workday request failed: ${status} ${statusText}`;
  switch (status) {
    case 404:
    case 410:
      return { kind: "closed", error: new Error(message) };
    case 429:
      return {
        kind: "throttled",
        error: new WorkdayThrottledError(message),
        retryAfterMs: parseRetryAfter(headers.get("retry-after"))
      };
    case 502:
    case 503:
    case 504:
      return { kind: "transient", error: new Error(message) };
    default:
      return { kind: "fatal", error: new Error(message) };
  }
}

const timeoutCodes = new Set([
  "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"
]);

/** Node wraps a connection timeout in a TypeError, sometimes with one error per attempted address. */
function isTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || ("code" in error && timeoutCodes.has(String(error.code)))) return true;
  return isTimeout(error.cause) || (error instanceof AggregateError && error.errors.some(isTimeout));
}

function getThrottleDelays() {
  const configured = process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS?.trim() ?? "invalid";
  const delays = /^(?:\d+(?:\s*,\s*\d+)*)?$/.test(configured) ? configured : "5000,15000,30000";
  return delays.split(",").filter(Boolean).map(Number);
}

function getTransientDelays() {
  const baseMs = getNonNegativeInteger(process.env.JOB_WORKDAY_RETRY_DELAY_MS, 1_000);
  const length = getNonNegativeInteger(process.env.JOB_WORKDAY_MAX_RETRIES, 2);
  return Array.from({ length }, (_, retry) => baseMs * 2 ** retry);
}

/** Reads seconds or an HTTP date, capped at 30 seconds. */
function parseRetryAfter(header: string | null) {
  if (!header) return undefined;
  const seconds = Number(header);
  const delayMs = Number.isNaN(seconds) ? Date.parse(header) - Date.now() : seconds * 1_000;
  return Number.isNaN(delayMs) ? undefined : Math.min(Math.max(delayMs, 0), 30_000);
}

const postingPath = z.string().refine(isPostingPath);
const cleanList = (values: string[]) => values.map(cleanText).filter(Boolean);
const lenientPosting = z.object({
  title: required.transform(cleanText),
  externalPath: postingPath,
  postedOn: text,
  locationsText: text.transform(cleanText),
  bulletFields: texts.transform(cleanList)
});
const strictPosting = z.object({
  title: z.string().refine((title) => title.trim()).transform(cleanText),
  externalPath: postingPath,
  postedOn: z.string().optional(),
  locationsText: z.string().optional().transform(cleanText),
  bulletFields: z.array(z.string()).default([]).transform(cleanList)
});
export type Posting = z.output<typeof lenientPosting>;

/** The path becomes part of a request and a public URL, so it must not escape "/job/". */
function isPostingPath(value: string) {
  if (!value.startsWith("/job/") || new URL(value, "https://workday.invalid").pathname !== value) return false;
  try {
    const segments = decodeURIComponent(value).split("/").slice(2);
    return segments.every((segment) => segment && !/^\.{1,2}$|[?#\\]/.test(segment));
  } catch {
    return false;
  }
}

const searchResponse = z.object({
  jobPostings: z.array(z.unknown(), "expected a jobPostings array"),
  total: z.int().optional().catch(undefined)
});

const optionalText = z.string().nullish().transform(cleanText);
const detailResponse = z.object({
  jobPostingInfo: z.object({
    title: optionalText,
    jobDescription: z.string().nullish().transform((html) => stripHtml(html ?? "").trim()),
    location: optionalText,
    additionalLocations: z.array(z.string()).nullish().transform((locations) => cleanList(locations ?? [])),
    startDate: publicationDate,
    endDate: closingDate,
    canApply: z.boolean().nullish(),
    posted: z.boolean().nullish(),
    remoteType: optionalText,
    timeType: optionalText
  })
});
export type Detail = z.output<typeof detailResponse>["jobPostingInfo"];

const requestHeaders = {
  accept: "application/json",
  "accept-language": "en-US,en;q=0.9",
  "user-agent": "Mozilla/5.0"
};

function parseResponse<Schema extends z.ZodType>(schema: Schema, json: unknown): z.output<Schema> {
  const parsed = schema.safeParse(json);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  throw new TypeError(`Workday response was malformed at ${issue?.path.join(".") || "root"}: ${issue?.message}`);
}

async function searchPage(siteUrl: string, query: string, offset: number, deadline: number) {
  const { origin } = new URL(siteUrl);
  const limit = getPositiveInteger(process.env.JOB_WORKDAY_RESULTS_PER_QUERY, 10);
  const response = await requestWorkday(siteUrl, {
    method: "POST",
    headers: { ...requestHeaders, "content-type": "application/json", origin, referer: origin },
    body: JSON.stringify({ appliedFacets: {}, limit, offset, searchText: query })
  }, deadline);
  if (response.kind === "closed") throw response.error;
  return parseResponse(searchResponse, response.json);
}

/** One page, without the malformed rows. */
export async function searchFirstPage(siteUrl: string, query: string) {
  return rows(lenientPosting).parse((await searchPage(siteUrl, query, 0, Infinity)).jobPostings);
}

/** Reads every page and rejects anything that leaves the result incomplete or ambiguous. */
export async function searchEveryPage(siteUrl: string, query: string, deadline: number) {
  const postings = new Map<string, Posting>();
  let reportedTotal: number | undefined;
  while (true) {
    const { jobPostings, total } = await searchPage(siteUrl, query, postings.size, deadline);
    for (const posting of parseStrictPostings(jobPostings)) {
      const { externalPath } = posting;
      if (postings.has(externalPath)) throw new Error(`Workday search repeated job path ${externalPath}`);
      postings.set(externalPath, posting);
    }
    reportedTotal ??= total;
    if (total === undefined || total < postings.size || total !== reportedTotal) {
      throw new Error("Workday response included an invalid total");
    }
    if (total === postings.size) return [...postings.values()];
    if (jobPostings.length === 0) throw new Error("Workday search ended before its reported total");
  }
}

function parseStrictPostings(jobPostings: unknown[]) {
  const parsed = z.array(strictPosting).safeParse(jobPostings);
  if (parsed.success) return parsed.data;
  throw new Error("Workday search included an invalid job posting");
}

/** The employer's details for a posting, or null once it has closed. */
export async function fetchOpenDetail(siteUrl: string, externalPath: string, fetchedAt: Date, deadline: number) {
  const baseUrl = siteUrl.replace(/\/+$/, "").replace(/\/jobs$/, "");
  const response = await requestWorkday(`${baseUrl}${externalPath}`, { headers: requestHeaders }, deadline);
  if (response.kind === "closed") return null;
  const { jobPostingInfo: detail } = parseResponse(detailResponse, response.json);
  const expired = detail.endDate !== undefined && new Date(detail.endDate) <= fetchedAt;
  return detail.canApply === false || detail.posted === false || expired ? null : detail;
}
