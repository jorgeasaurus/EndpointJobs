import { z } from "zod";

import { parseResponse, timeLeft } from "../http";
import { cleanText, formatProviderError, getNonNegativeInteger, getPositiveInteger, stripHtml } from "../shared";
import { required, rows, strictClosingDate, strictDate, text, texts } from "../wire";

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

  for (;;) {
    const outcome = await attempt(url, init, deadline);
    switch (outcome.kind) {
      case "ok":
      case "closed":
        timeLeft(deadline);
        return outcome;
      case "fatal":
        throw outcome.error;
      case "throttled": {
        const scheduled = throttleDelays.shift();
        await backOff(scheduled === undefined ? undefined : outcome.retryAfterMs ?? scheduled, deadline, outcome.error);
        break;
      }
      case "transient":
        await backOff(transientDelays.next().value, deadline, outcome.error);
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
    return response.ok ? parseBody(await response.text()) : classifyFailure(response);
  } catch (error) {
    return { kind: isTimeout(error) ? "transient" : "fatal", error };
  }
}

/** A body that is not JSON is usually a bot check, which a retry can pass. */
function parseBody(body: string): Outcome {
  try {
    const json: unknown = JSON.parse(body);
    return { kind: "ok", json };
  } catch (error) {
    const reason = formatProviderError(error);
    return { kind: "transient", error: new Error(`Workday returned a non-JSON response: ${reason}`) };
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

const timeoutCodes = new Set<unknown>([
  "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"
]);
const timeoutNames = new Set<unknown>(["ConnectTimeoutError", "HeadersTimeoutError", "BodyTimeoutError"]);

/** An abort signal rejects with a TimeoutError. Node wraps the timeouts of its own client in a TypeError. */
function isTimeout(error: unknown) {
  if (error instanceof Error && error.name === "TimeoutError") return true;
  return error instanceof TypeError && isTimeoutCause(error.cause, new Set());
}

/** A failed connection can hold one error per attempted address, and a cause can refer back to itself. */
function isTimeoutCause(value: unknown, seen: Set<unknown>): boolean {
  if (typeof value !== "object" || value === null || seen.has(value)) return false;
  seen.add(value);
  const { code, name, cause, errors }: { code?: unknown; name?: unknown; cause?: unknown; errors?: unknown } = value;
  const attempts: unknown[] = Array.isArray(errors) ? errors : [];
  return timeoutCodes.has(code) || timeoutNames.has(name)
    || [cause, ...attempts].some((entry) => isTimeoutCause(entry, seen));
}

/** Blank means no retries. Anything but a list of milliseconds means the default. */
function getThrottleDelays() {
  const configured = process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS?.trim();
  if (configured === "") return [];
  const delays = configured?.split(",").map((delay) => delay.trim());
  return delays?.every((delay) => /^\d+$/.test(delay)) ? delays.map(Number) : [5_000, 15_000, 30_000];
}

function* getTransientDelays(): Generator<number, undefined> {
  const baseMs = getNonNegativeInteger(process.env.JOB_WORKDAY_RETRY_DELAY_MS, 1_000);
  const retries = getNonNegativeInteger(process.env.JOB_WORKDAY_MAX_RETRIES, 2);
  for (let retry = 0; retry < retries; retry += 1) yield baseMs * 2 ** retry;
  return undefined;
}

/** Reads seconds or an HTTP date, capped at 30 seconds. */
function parseRetryAfter(header: string | null) {
  if (!header) return undefined;
  const seconds = Number(header);
  const delayMs = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(header) - Date.now();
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
    startDate: strictDate,
    endDate: strictClosingDate,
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

async function searchPage(siteUrl: string, query: string, offset: number, deadline: number) {
  const { origin } = new URL(siteUrl);
  const limit = getPositiveInteger(process.env.JOB_WORKDAY_RESULTS_PER_QUERY, 10);
  const response = await requestWorkday(siteUrl, {
    method: "POST",
    headers: { ...requestHeaders, "content-type": "application/json", origin, referer: origin },
    body: JSON.stringify({ appliedFacets: {}, limit, offset, searchText: query })
  }, deadline);
  if (response.kind === "closed") throw response.error;
  return parseResponse("Workday", searchResponse, response.json);
}

/** One page, without the malformed rows. */
export async function searchFirstPage(siteUrl: string, query: string) {
  return rows(lenientPosting).parse((await searchPage(siteUrl, query, 0, Infinity)).jobPostings);
}

/** Reads every page and rejects anything that leaves the result incomplete or ambiguous. */
export async function searchEveryPage(siteUrl: string, query: string, deadline: number) {
  const postings = new Map<string, Posting>();
  let reportedTotal: number | undefined;
  for (;;) {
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
  const { jobPostingInfo: detail } = parseResponse("Workday", detailResponse, response.json);
  const expired = detail.endDate !== undefined && new Date(detail.endDate) <= fetchedAt;
  return detail.canApply === false || detail.posted === false || expired ? null : detail;
}
