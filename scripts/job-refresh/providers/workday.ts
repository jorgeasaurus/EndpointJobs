import { isPostedDateKnown } from "../../../src/lib/jobs";
import type { Job } from "../../../src/types/job";
import type { ProviderAdapter } from "../provider";
import { defaultWorkdaySites, type WorkdaySite } from "./workday-sites";
import {
  addDays,
  buildProviderJobId,
  buildStableJobId,
  cleanText,
  containsAlias,
  getJobStaleDays,
  getNonNegativeInteger,
  getPositiveInteger,
  inferWorkplace,
  normalizeEmploymentTypeLabel,
  normalizeSearchText,
  parseStrictIsoDate,
  stripHtml,
  toEndpointJob,
} from "../shared";

type WorkdayJob = {
  title?: string;
  externalPath?: string;
  postedOn?: string;
  bulletFields?: string[];
  locationsText?: string;
  detail?: {
    title?: string;
    jobDescription?: string;
    location?: string;
    additionalLocations?: string[];
    startDate?: string;
    endDate?: string;
    canApply?: boolean;
    posted?: boolean;
    remoteType?: string;
    timeType?: string;
  };
};

const staleDays = getJobStaleDays();
const workdayDetailConcurrency = 5;
// How long an ordinary site's jobs survive without being seen while the site
// is throttled. Of 40 sites, 39 answered again within 11 daily refreshes.
const maxCarryForwardMs = 14 * 86_400_000;

export const workdayProvider = {
  id: "workday",
  displayName: "Workday",
  defaultUrl:
    "https://accenture.wd103.myworkdayjobs.com/wday/cxs/accenture/AccentureCareers/jobs",
  fetchJobs: ({ url, fetchedAt, previousJobs }) =>
    fetchWorkdayJobs(url, fetchedAt, previousJobs),
} as const satisfies ProviderAdapter<"workday">;

export class WorkdayIncompleteSnapshotError extends Error {
  constructor(site: string, operation: string, cause: unknown) {
    super(
      `Workday/${site} ${operation} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
    this.name = "WorkdayIncompleteSnapshotError";
  }
}

export class WorkdayDetailError extends WorkdayIncompleteSnapshotError {
  constructor(site: string, path: string, cause: unknown) {
    super(site, `detail ${path}`, cause);
    this.name = "WorkdayDetailError";
  }
}

async function fetchWorkdayJobs(
  url: string,
  fetchedAt: Date,
  previousJobs?: readonly Job[],
) {
  let sites: WorkdaySite[];
  try {
    sites = getWorkdaySites(url);
  } catch (error) {
    throw new WorkdayIncompleteSnapshotError("configuration", "parsing", error);
  }
  const jobs: Array<Job | null> = [];
  let completedQueries = 0;
  let carriedForwardSites = 0;

  for (const site of sites) {
    const siteStart = jobs.length;
    const siteCompletedQueries = completedQueries;
    const listed: ListedWorkdayJob[] = [];
    let throttled = false;
    try {
      const deadline = site.fetchDetails ? Date.now() + 120_000 : undefined;
      const seenPaths = new Set<string>();
      for (const query of site.queries) {
        let payload: WorkdayJob[];
        try {
          payload = await fetchWorkdaySearch(
            site.url,
            query,
            site.fetchDetails,
            deadline,
          );
          assertWorkdayDeadline(deadline);
        } catch (error) {
          if (
            site.fetchDetails ||
            (deadline !== undefined && Date.now() >= deadline)
          ) {
            throw new WorkdayIncompleteSnapshotError(
              site.name,
              `query ${query}`,
              error,
            );
          }
          console.warn(
            `Skipping Workday/${site.name} query ${query}: ${error instanceof Error ? error.message : String(error)}`,
          );
          if (isWorkdayThrottleError(error)) {
            throttled = true;
            // The tenant is still throttled after the full retry schedule;
            // its remaining queries would each wait through it too.
            console.warn(
              `Skipping remaining Workday/${site.name} queries while the site is throttled`,
            );
            break;
          }
          continue;
        }
        completedQueries += 1;
        const uniqueJobs = payload.filter(
          (job): job is WorkdayJob & { externalPath: string } => {
            if (!job.externalPath || seenPaths.has(job.externalPath))
              return false;
            seenPaths.add(job.externalPath);
            return true;
          },
        );
        for (
          let offset = 0;
          offset < uniqueJobs.length;
          offset += workdayDetailConcurrency
        ) {
          const batch = uniqueJobs.slice(
            offset,
            offset + workdayDetailConcurrency,
          );
          const enrichedJobs = await Promise.all(
            batch.map(async (job) => {
              try {
                const enriched = site.fetchDetails
                  ? await fetchWorkdayDetail(site.url, job, deadline)
                  : job;
                assertWorkdayDeadline(deadline);
                return enriched
                  ? normalizeWorkdayJob(enriched, site, query, fetchedAt)
                  : null;
              } catch (error) {
                if (site.fetchDetails)
                  throw new WorkdayDetailError(
                    site.name,
                    job.externalPath,
                    error,
                  );
                if (deadline !== undefined && Date.now() >= deadline) {
                  throw new WorkdayIncompleteSnapshotError(
                    site.name,
                    `query ${query}`,
                    error,
                  );
                }
                throw error;
              }
            }),
          );
          if (site.fetchDetails === undefined) {
            enrichedJobs.forEach((job, index) => {
              if (job) listed.push({ job, raw: batch[index], query });
              else jobs.push(null);
            });
          } else {
            jobs.push(...enrichedJobs);
          }
          if (deadline !== undefined) {
            try {
              assertWorkdayDeadline(deadline);
            } catch (error) {
              throw new WorkdayIncompleteSnapshotError(
                site.name,
                `query ${query}`,
                error,
              );
            }
          }
        }
        console.log(
          `Fetched ${payload.length} raw jobs from Workday/${site.name} query ${query}`,
        );
      }
      jobs.push(
        ...(await addWorkdayDetails(site, listed, fetchedAt, previousJobs)),
      );
      if (throttled) {
        const unseen = getUnseenWorkdayJobs(
          site,
          seenPaths,
          fetchedAt,
          previousJobs,
        );
        if (unseen.length > 0) {
          jobs.push(...unseen);
          carriedForwardSites += 1;
          console.warn(
            `Carrying forward ${unseen.length} Workday/${site.name} jobs from the previous feed while the site is throttled`,
          );
        }
      }
    } catch (error) {
      const carried = getCarriedForwardSiteJobs(site, error, previousJobs);
      if (!carried) throw error;
      // Drop this site's partial results so the feed holds one consistent
      // snapshot of it: the last published one.
      jobs.length = siteStart;
      completedQueries = siteCompletedQueries;
      jobs.push(...carried);
      carriedForwardSites += 1;
      console.warn(
        `Carrying forward ${carried.length} Workday/${site.name} jobs from the previous feed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (completedQueries === 0 && carriedForwardSites === 0) {
    throw new Error("No Workday queries completed successfully");
  }

  return jobs;
}

type ListedWorkdayJob = { job: Job; raw: WorkdayJob; query: string };

// Search results carry no description, only a requisition ID. A site without a
// fetchDetails setting therefore reads the detail page of each relevant job, one
// at a time and after its searches, so a throttled tenant still lists its jobs.
// A failed detail falls back to the last published copy, then to the search
// result. Once the tenant throttles, its remaining details are not requested.
async function addWorkdayDetails(
  site: WorkdaySite,
  listed: readonly ListedWorkdayJob[],
  fetchedAt: Date,
  previousJobs: readonly Job[] | undefined,
) {
  const jobs: Array<Job | null> = [];
  let throttled = false;
  let failures = 0;

  for (const { job, raw, query } of listed) {
    if (!throttled) {
      try {
        const detailed = await fetchWorkdayDetail(site.url, raw);
        const closed =
          !detailed || isWorkdayPostingClosed(detailed.detail, fetchedAt);
        // Only a closed posting is dropped. If its details no longer pass the
        // filters, the job stays as the search listed it.
        jobs.push(
          closed
            ? null
            : (normalizeWorkdayJob(detailed, site, query, fetchedAt) ?? job),
        );
        continue;
      } catch (error) {
        throttled = isWorkdayThrottleError(error);
        console.warn(
          `No details for Workday/${site.name} ${raw.externalPath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    failures += 1;
    jobs.push(withPreviousWorkdayDetails(site, job, previousJobs));
  }

  if (failures > 0) {
    console.warn(
      `Listed ${failures} of ${listed.length} Workday/${site.name} jobs without fresh details`,
    );
  }
  return jobs;
}

function withPreviousWorkdayDetails(
  site: WorkdaySite,
  job: Job,
  previousJobs: readonly Job[] | undefined,
): Job {
  const previous = previousJobs?.find(
    (candidate) =>
      candidate.id === job.id && candidate.sourceUrl === job.sourceUrl,
  );
  if (!previous) {
    // A renamed posting has a new ID and URL. Only its text still applies.
    const posting = getWorkdayPostingId(job.sourceUrl);
    const renamed =
      posting &&
      getPreviousSiteJobs(site, previousJobs ?? [])?.find(
        (candidate) =>
          candidate.description &&
          getWorkdayPostingId(candidate.sourceUrl) === posting,
      );
    return renamed
      ? { ...job, summary: renamed.summary, description: renamed.description }
      : job;
  }
  // The search just listed this job, so its freshness comes from today. So does
  // a posting date that was only the previous fetch time.
  const { postedAt, postedAtEvidence } = isPostedDateKnown(previous)
    ? previous
    : job;
  return {
    ...previous,
    postedAt,
    postedAtEvidence,
    fetchedAt: job.fetchedAt,
    staleAfter: job.staleAfter,
    expiresAt: job.expiresAt,
  };
}

// A detail-fetching site rejects the snapshot on any failure, so a tenant
// that keeps throttling the runner would fail every refresh. When the failure
// is that throttle, and the last published feed could be read, keep that
// site's previously published jobs instead. Any other failure still rejects.
function getCarriedForwardSiteJobs(
  site: WorkdaySite,
  error: unknown,
  previousJobs: readonly Job[] | undefined,
) {
  if (!site.fetchDetails || !previousJobs) return undefined;
  if (!(error instanceof WorkdayIncompleteSnapshotError)) return undefined;
  if (!isWorkdayThrottleError(error.cause)) return undefined;

  return getPreviousSiteJobs(site, previousJobs);
}

// A throttled ordinary site lists only part of its jobs, or none. The rest keep
// their published copy, with its original fetchedAt: that is when the site last
// listed them, so it limits how long they are kept. A posting this run did see
// is left out, because its own result, closed included, is newer. Its URL changes
// with its title and location, so its posting ID is matched too.
function getUnseenWorkdayJobs(
  site: WorkdaySite,
  seenPaths: ReadonlySet<string>,
  fetchedAt: Date,
  previousJobs: readonly Job[] | undefined,
) {
  const seenUrls = new Set<string>();
  const seenPostings = new Set<string>();
  for (const path of seenPaths) {
    const sourceUrl = buildWorkdayJobUrl(site.url, path);
    if (!sourceUrl) continue;
    seenUrls.add(sourceUrl);
    const posting = getWorkdayPostingId(sourceUrl);
    if (posting) seenPostings.add(posting);
  }
  const wasSeen = (job: Job) => {
    const posting = getWorkdayPostingId(job.sourceUrl);
    return (
      seenUrls.has(job.sourceUrl) ||
      (posting !== undefined && seenPostings.has(posting))
    );
  };
  const oldest = fetchedAt.getTime() - maxCarryForwardMs;
  return (getPreviousSiteJobs(site, previousJobs ?? []) ?? []).filter(
    (job) =>
      !wasSeen(job) &&
      new Date(job.fetchedAt).getTime() >= oldest &&
      new Date(job.staleAfter) > fetchedAt,
  );
}

// The ID that ends a posting URL, such as R123 or R123-1. Unlike a requisition
// key it keeps the suffix, because each suffix is a separate posting. It is only
// unique within one site.
function getWorkdayPostingId(sourceUrl: string) {
  return sourceUrl.match(/_([^/_?#]*\d[^/_?#]*)$/)?.[1].toLowerCase();
}

function getPreviousSiteJobs(site: WorkdaySite, previousJobs: readonly Job[]) {
  const prefix = getWorkdaySiteJobUrlPrefix(site.url);
  if (!prefix) return undefined;
  return previousJobs.filter(
    (job) => job.source === "Workday" && job.sourceUrl.startsWith(prefix),
  );
}

function getWorkdaySiteJobUrlPrefix(siteUrl: string) {
  const probe = buildWorkdayJobUrl(siteUrl, "/job/");
  return probe?.slice(0, -"job/".length);
}

function assertWorkdayDeadline(deadline: number | undefined) {
  if (deadline !== undefined && Date.now() >= deadline)
    throw new Error("Workday snapshot exceeded its 120-second deadline");
}

function workdayRequestSignal(deadline: number | undefined) {
  const remaining = deadline === undefined ? 15_000 : deadline - Date.now();
  if (remaining <= 0)
    throw new Error("Workday snapshot exceeded its 120-second deadline");
  return AbortSignal.timeout(Math.min(15_000, remaining));
}

const retryableWorkdayStatuses = new Set([429, 502, 503, 504]);
const retryableWorkdayTimeoutCodes = new Set([
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);
const retryableWorkdayTimeoutNames = new Set([
  "ConnectTimeoutError",
  "HeadersTimeoutError",
  "BodyTimeoutError",
]);
const maxWorkdayRetryAfterMs = 30_000;
const defaultWorkdayThrottleDelaysMs = [5_000, 15_000, 30_000];

class WorkdayRetryableError extends Error {
  constructor(
    message: string,
    readonly throttled: boolean,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "WorkdayRetryableError";
  }
}

export function isWorkdayThrottleError(error: unknown) {
  return error instanceof WorkdayRetryableError && error.throttled;
}

function isWorkdayTimeoutError(error: unknown) {
  if (
    (error instanceof Error ||
      (typeof DOMException !== "undefined" && error instanceof DOMException)) &&
    error.name === "TimeoutError"
  ) {
    return true;
  }

  return error instanceof TypeError && isWorkdayTimeoutCause(error.cause);
}

function isWorkdayTimeoutCause(
  cause: unknown,
  seen = new Set<unknown>(),
): boolean {
  if (!cause || typeof cause !== "object" || seen.has(cause)) {
    return false;
  }
  seen.add(cause);

  const record = cause as {
    code?: unknown;
    name?: unknown;
    errors?: unknown;
    cause?: unknown;
  };
  if (
    (typeof record.code === "string" &&
      retryableWorkdayTimeoutCodes.has(record.code)) ||
    (typeof record.name === "string" &&
      retryableWorkdayTimeoutNames.has(record.name))
  ) {
    return true;
  }

  if (
    Array.isArray(record.errors) &&
    record.errors.some((entry) => isWorkdayTimeoutCause(entry, seen))
  ) {
    return true;
  }

  return isWorkdayTimeoutCause(record.cause, seen);
}

// Workday throttles GitHub runners one tenant at a time: every query on a
// site gets 429 for tens of seconds while neighbouring sites answer, and no
// Retry-After header is sent. One such response on a detail-fetching site
// aborts the whole refresh, so a 429 waits through a long schedule
// (JOB_WORKDAY_THROTTLE_DELAYS_MS, default 5s, 15s, 30s). Gateway errors,
// per-request timeouts, and HTML bot-check pages get short retries
// (JOB_WORKDAY_MAX_RETRIES from JOB_WORKDAY_RETRY_DELAY_MS). Other failures
// (500, malformed JSON) still fail at once so the refresh never publishes a
// partial snapshot.
async function fetchWorkdayJson(
  url: string,
  init: RequestInit,
  deadline: number | undefined,
  passthroughStatuses: readonly number[] = [],
): Promise<{ status: number; json: unknown }> {
  const maxRetries = getNonNegativeInteger(process.env.JOB_WORKDAY_MAX_RETRIES, 2);
  const baseDelayMs = getNonNegativeInteger(process.env.JOB_WORKDAY_RETRY_DELAY_MS, 1_000);
  const throttleDelaysMs = getWorkdayThrottleDelaysMs();
  let retries = 0;
  let throttleRetries = 0;

  while (true) {
    try {
      return await fetchWorkdayJsonOnce(url, init, deadline, passthroughStatuses);
    } catch (error) {
      const retryable = error instanceof WorkdayRetryableError;
      const timedOut = isWorkdayTimeoutError(error);
      if (!retryable && !timedOut) {
        throw error;
      }

      let delayMs: number;
      if (retryable && error.throttled) {
        if (throttleRetries >= throttleDelaysMs.length) throw error;
        delayMs = error.retryAfterMs ?? throttleDelaysMs[throttleRetries];
        throttleRetries += 1;
      } else {
        if (retries >= maxRetries) throw error;
        delayMs = baseDelayMs * 2 ** retries;
        retries += 1;
      }

      if (deadline !== undefined && Date.now() + delayMs >= deadline) {
        throw error;
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function getWorkdayThrottleDelaysMs() {
  const configured = process.env.JOB_WORKDAY_THROTTLE_DELAYS_MS;
  if (configured === undefined) return defaultWorkdayThrottleDelaysMs;
  if (configured.trim() === "") return [];
  const delays = configured.split(",").map((value) => value.trim());
  return delays.every((value) => /^\d+$/.test(value))
    ? delays.map((value) => Number.parseInt(value, 10))
    : defaultWorkdayThrottleDelaysMs;
}

async function fetchWorkdayJsonOnce(
  url: string,
  init: RequestInit,
  deadline: number | undefined,
  passthroughStatuses: readonly number[],
) {
  const response = await fetch(url, {
    ...init,
    signal: workdayRequestSignal(deadline),
  });

  if (passthroughStatuses.includes(response.status)) {
    return { status: response.status, json: undefined };
  }

  if (!response.ok) {
    const message = `Workday request failed: ${response.status} ${response.statusText}`;
    if (retryableWorkdayStatuses.has(response.status)) {
      throw new WorkdayRetryableError(
        message,
        response.status === 429,
        parseRetryAfterMs(response.headers.get("retry-after")),
      );
    }
    throw new Error(message);
  }

  const body = await response.text();
  try {
    return { status: response.status, json: JSON.parse(body) as unknown };
  } catch (error) {
    throw new WorkdayRetryableError(
      `Workday returned a non-JSON response: ${error instanceof Error ? error.message : String(error)}`,
      false,
    );
  }
}

function parseRetryAfterMs(value: string | null) {
  if (!value) return undefined;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1_000, maxWorkdayRetryAfterMs);
  }
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - Date.now(), 0), maxWorkdayRetryAfterMs);
}

async function fetchWorkdaySearch(
  url: string,
  query: string,
  requireValidEntries = false,
  deadline?: number,
) {
  const limit = getPositiveInteger(
    process.env.JOB_WORKDAY_RESULTS_PER_QUERY,
    10,
  );
  const postings: WorkdayJob[] = [];
  const postingPaths = new Set<string>();
  let offset = 0;
  let reportedTotal: number | undefined;

  while (true) {
    const { json } = await fetchWorkdayJson(
      url,
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "accept-language": "en-US,en;q=0.9",
          "content-type": "application/json",
          origin: new URL(url).origin,
          referer: new URL(url).origin,
          "user-agent": "Mozilla/5.0",
        },
        body: JSON.stringify({
          appliedFacets: {},
          limit,
          offset,
          searchText: query,
        }),
      },
      deadline,
    );

    if (
      !json ||
      typeof json !== "object" ||
      !Array.isArray((json as { jobPostings?: unknown }).jobPostings)
    ) {
      throw new Error("Workday response did not include a jobPostings array");
    }

    const page = (json as { jobPostings: unknown[] }).jobPostings;
    if (
      requireValidEntries &&
      page.some(
        (entry) =>
          !isWorkdayJob(entry) ||
          typeof entry.title !== "string" ||
          !entry.title.trim() ||
          (entry.locationsText !== undefined &&
            typeof entry.locationsText !== "string") ||
          (entry.postedOn !== undefined && typeof entry.postedOn !== "string") ||
          (entry.bulletFields !== undefined &&
            (!Array.isArray(entry.bulletFields) ||
              entry.bulletFields.some((field) => typeof field !== "string"))) ||
          !isWorkdayDetailPath(entry.externalPath),
      )
    ) {
      throw new Error("Workday search included an invalid job posting");
    }

    if (requireValidEntries) {
      for (const entry of page as WorkdayJob[]) {
        const path = entry.externalPath as string;
        if (postingPaths.has(path)) {
          throw new Error(`Workday search repeated job path ${path}`);
        }
        postingPaths.add(path);
      }
    }

    postings.push(
      ...page.filter(
        (entry): entry is WorkdayJob =>
          isWorkdayJob(entry) && isWorkdayDetailPath(entry.externalPath),
      ),
    );

    const total = (json as { total?: unknown }).total;
    if (!requireValidEntries) return postings;
    if (
      !Number.isSafeInteger(total) ||
      (total as number) < offset + page.length ||
      (reportedTotal !== undefined && total !== reportedTotal)
    ) {
      throw new Error("Workday response included an invalid total");
    }
    reportedTotal = total as number;
    if (offset + page.length >= (total as number)) return postings;
    if (page.length === 0) {
      throw new Error("Workday search ended before its reported total");
    }

    offset += page.length;
    assertWorkdayDeadline(deadline);
  }
}

async function fetchWorkdayDetail(
  siteUrl: string,
  job: WorkdayJob,
  deadline?: number,
): Promise<WorkdayJob | null> {
  const url =
    siteUrl.replace(/\/+$/, "").replace(/\/jobs$/, "") + job.externalPath;
  const { status, json: payload } = await fetchWorkdayJson(
    url,
    {
      headers: {
        accept: "application/json",
        "accept-language": "en-US,en;q=0.9",
        "user-agent": "Mozilla/5.0",
      },
    },
    deadline,
    [404, 410],
  );
  if (status === 404 || status === 410) return null;
  const detail =
    payload && typeof payload === "object"
      ? (payload as { jobPostingInfo?: WorkdayJob["detail"] }).jobPostingInfo
      : undefined;
  if (
    !detail ||
    typeof detail !== "object" ||
    typeof detail.startDate !== "string" ||
    !parseStrictIsoDate(detail.startDate)
  ) {
    throw new Error("Workday detail did not include a valid job posting date");
  }
  for (const field of [
    "title",
    "jobDescription",
    "location",
    "remoteType",
    "timeType",
    "endDate",
  ] as const) {
    if (detail[field] != null && typeof detail[field] !== "string") {
      throw new TypeError(`Workday detail ${field} must be a string`);
    }
  }
  for (const field of ["canApply", "posted"] as const) {
    if (detail[field] != null && typeof detail[field] !== "boolean") {
      throw new TypeError(`Workday detail ${field} must be a boolean`);
    }
  }
  const closingDate = detail.endDate?.trim();
  if (closingDate && !parseStrictIsoDate(closingDate)) {
    throw new Error("Workday detail included an invalid closing date");
  }
  if (
    detail.additionalLocations != null &&
    (!Array.isArray(detail.additionalLocations) ||
      detail.additionalLocations.some(
        (location) => typeof location !== "string",
      ))
  ) {
    throw new TypeError("Workday detail locations must be an array of strings");
  }
  return {
    ...job,
    detail: {
      ...detail,
      startDate: detail.startDate.trim(),
      endDate: closingDate || undefined,
    },
  };
}

function getWorkdayExpiry(detail: WorkdayJob["detail"]) {
  const closingDate = detail?.endDate?.trim();
  const endDate = parseStrictIsoDate(closingDate);
  return endDate && /^\d{4}-\d{2}-\d{2}$/.test(closingDate ?? "")
    ? new Date(new Date(endDate).getTime() + 86_400_000 - 1).toISOString()
    : endDate;
}

function isWorkdayPostingClosed(detail: WorkdayJob["detail"], fetchedAt: Date) {
  const expiresAt = getWorkdayExpiry(detail);
  return (
    detail?.canApply === false ||
    detail?.posted === false ||
    (expiresAt !== undefined && new Date(expiresAt) <= fetchedAt)
  );
}

function normalizeWorkdayJob(
  raw: WorkdayJob,
  site: WorkdaySite,
  query: string,
  fetchedAt: Date,
): Job | null {
  const detail = raw.detail;
  if (isWorkdayPostingClosed(detail, fetchedAt)) return null;
  const expiresAt = getWorkdayExpiry(detail);
  const detailTitle = cleanText(detail?.title ?? "");
  const title = detailTitle || cleanText(raw.title);
  const company = site.name;
  const sourceJobUrl = buildWorkdayJobUrl(site.url, raw.externalPath);

  if (!title || !company || !sourceJobUrl) {
    return null;
  }

  const bulletFields = Array.isArray(raw.bulletFields)
    ? raw.bulletFields.map(cleanText).filter(Boolean)
    : [];
  const detailLocations = detail
    ? [detail.location, ...(detail.additionalLocations ?? [])]
        .map((value) => cleanText(value ?? ""))
        .filter(Boolean)
    : [];
  const location = detailLocations.length > 0
    ? detailLocations.join("; ")
    : getWorkdayLocation(raw, bulletFields);
  const detailDescription = detail?.jobDescription
    ? stripHtml(detail.jobDescription).trim()
    : "";
  const description = detailDescription || bulletFields.join(" ");
  const haystack = normalizeSearchText(
    [
      title,
      company,
      location,
      bulletFields.join(" "),
      description,
      detail?.remoteType,
    ].join(" "),
  );
  const startDate = parseStrictIsoDate(detail?.startDate);
  const isFutureStart =
    startDate !== undefined && new Date(startDate) > fetchedAt;
  if (site.fetchDetails && isFutureStart) return null;
  const postedAt =
    (isFutureStart ? undefined : startDate) ??
    parseWorkdayPostedOn(raw.postedOn, fetchedAt) ??
    fetchedAt.toISOString();
  // Best-effort details must not retire a job its site still lists.
  const freshnessEnd = addDays(
    site.fetchDetails ? new Date(postedAt) : fetchedAt,
    staleDays,
  ).toISOString();
  const staleAfter =
    expiresAt && expiresAt < freshnessEnd ? expiresAt : freshnessEnd;
  if (new Date(staleAfter) <= fetchedAt) return null;

  const job = toEndpointJob({
    id: site.fetchDetails
      ? buildProviderJobId("workday", site.name, raw.externalPath, sourceJobUrl)
      : buildStableJobId(
          "workday",
          site.name,
          cleanText(raw.title) || title,
          sourceJobUrl,
        ),
    title,
    company,
    location,
    workplace: inferWorkdayWorkplace(location, haystack, detail?.remoteType),
    postedAt,
    postedAtEvidence: raw.postedOn,
    fetchedAt,
    staleAfter,
    source: "Workday",
    sourceUrl: sourceJobUrl,
    applyUrl: sourceJobUrl,
    attributionLabel: `Workday / ${company}`,
    termsProfile: "public-api",
    description,
    descriptionFormat: "text",
    sourceTags: bulletFields,
    haystackParts: [detail?.remoteType],
    relevanceOnlyParts: site.fetchDetails ? [] : [query],
    employmentType: normalizeEmploymentTypeLabel(detail?.timeType),
  });
  return job && expiresAt ? { ...job, expiresAt } : job;
}

function inferWorkdayWorkplace(
  location: string,
  haystack: string,
  remoteType?: string,
): Job["workplace"] {
  const explicit = normalizeSearchText(remoteType ?? "");
  if (explicit === "hybrid") return "Hybrid";
  if (explicit === "remote") return "Remote";
  if (["on-site", "onsite", "on site"].includes(explicit)) return "On-site";
  if (
    /remote work available (?:once|twice|[1-4] days?) (?:a|per) week/.test(
      haystack,
    )
  )
    return "Hybrid";
  return inferWorkplace(location, haystack);
}

function parseWorkdayPostedOn(value: string | undefined, fetchedAt: Date) {
  const text = normalizeSearchText(value ?? "");

  if (!text) {
    return undefined;
  }

  if (
    containsAlias(text, "today") ||
    containsAlias(text, "yesterday") ||
    containsAlias(text, "just posted")
  ) {
    return containsAlias(text, "yesterday")
      ? addDays(fetchedAt, -1).toISOString()
      : fetchedAt.toISOString();
  }

  const match = text.match(/posted\s+(\d+)\+?\s+(day|week|month)s?\s+ago/);

  if (!match) {
    return undefined;
  }

  const amount = Number(match[1]);
  const unit = match[2];
  const days =
    unit === "month" ? amount * 30 : unit === "week" ? amount * 7 : amount;

  return addDays(fetchedAt, -days).toISOString();
}

function getWorkdaySites(defaultUrl: string): WorkdaySite[] {
  const configured = process.env.JOB_WORKDAY_SITES;

  if (!configured) {
    return defaultWorkdaySites.map((site) => ({
      ...site,
      url: site.url || defaultUrl,
    }));
  }

  const entries = configured
    .split(";;")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    throw new Error("JOB_WORKDAY_SITES must include at least one site");
  }

  return entries.map((entry) => {
      const [name, url, queries, fetchDetails] = entry.split("|");
      const normalizedName = cleanText(name);
      const normalizedUrl = cleanText(url);
      const normalizedQueries = queries
        ?.split(";")
        .map(cleanText)
        .filter(Boolean) ?? [];

      if (!normalizedName || !normalizedUrl || normalizedQueries.length === 0) {
        throw new Error(`Invalid JOB_WORKDAY_SITES entry: ${entry}`);
      }

      return {
        name: normalizedName,
        url: normalizedUrl,
        fetchDetails:
          fetchDetails === undefined
            ? defaultWorkdaySites.some(
                (site) =>
                  site.url.replace(/\/+$/, "") ===
                    normalizedUrl.replace(/\/+$/, "") &&
                  "fetchDetails" in site &&
                  site.fetchDetails,
              ) || undefined
            : parseWorkdayFetchDetails(fetchDetails, entry),
        queries: normalizedQueries,
      };
    });
}

function parseWorkdayFetchDetails(value: string, entry: string) {
  const normalized = cleanText(value).toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(
    `Invalid JOB_WORKDAY_SITES fetchDetails flag in entry: ${entry}`,
  );
}

function buildWorkdayJobUrl(siteUrl: string, externalPath: string | undefined) {
  if (!externalPath) {
    return undefined;
  }

  try {
    const url = new URL(siteUrl);
    const [, sitePath] =
      url.pathname.match(/\/wday\/cxs\/[^/]+\/([^/]+)\/jobs/) ?? [];
    const visibleSitePath = sitePath ? `/${sitePath}` : "";
    return new URL(`${visibleSitePath}${externalPath}`, url.origin).toString();
  } catch {
    return undefined;
  }
}

function getWorkdayLocation(raw: WorkdayJob, bulletFields: string[]) {
  const reportedLocation =
    cleanText(raw.locationsText) ||
    bulletFields.find((field) => !/^[A-Z0-9-]+$/.test(field)) ||
    "";

  if (reportedLocation && !isWorkdayLocationCount(reportedLocation)) {
    return reportedLocation;
  }

  return (
    parseWorkdayLocationFromExternalPath(raw.externalPath) || reportedLocation
  );
}

function isWorkdayLocationCount(value: string) {
  return /^\d+ locations$/i.test(value);
}

function parseWorkdayLocationFromExternalPath(
  externalPath: string | undefined,
) {
  if (!externalPath) {
    return "";
  }

  const segments = decodeURIComponent(externalPath)
    .split("/")
    .map(cleanText)
    .filter(Boolean);
  const jobSegmentIndex = segments.findIndex(
    (segment) => segment.toLowerCase() === "job",
  );
  const locationSlug =
    jobSegmentIndex >= 0 ? segments[jobSegmentIndex + 1] : "";

  if (!locationSlug) {
    return "";
  }

  return formatWorkdayLocationSlug(locationSlug);
}

function formatWorkdayLocationSlug(slug: string) {
  const parts = slug
    .replace(/_/g, "-")
    .split("-")
    .map(cleanText)
    .filter(Boolean);

  if (parts.length === 0) {
    return "";
  }

  const locationParts = dropLeadingCountryCode(parts);
  const firstState = getStateCode(locationParts[0]);

  if (firstState && locationParts.length > 1) {
    return `${toTitleCase(locationParts.slice(1).join(" "))}, ${firstState}`;
  }

  const trailingState = getTrailingStateCode(locationParts);

  if (trailingState && locationParts.length > trailingState.partCount) {
    return `${toTitleCase(locationParts.slice(0, -trailingState.partCount).join(" "))}, ${
      trailingState.code
    }`;
  }

  return toTitleCase(locationParts.join(" "));
}

function dropLeadingCountryCode(parts: string[]) {
  const [first, ...rest] = parts;
  return first && /^(us|usa)$/i.test(first) && rest.length > 0 ? rest : parts;
}

function getStateCode(value: string | undefined) {
  if (!value) {
    return undefined;
  }

  const normalized = value.toLowerCase();
  const stateCode = stateNameToCode[normalized];

  if (stateCode) {
    return stateCode;
  }

  return /^[a-z]{2}$/i.test(value) ? value.toUpperCase() : undefined;
}

function getTrailingStateCode(parts: string[]) {
  for (const partCount of [3, 2, 1]) {
    const stateName = parts.slice(-partCount).join(" ").toLowerCase();
    const code = stateNameToCode[stateName];

    if (code) {
      return { code, partCount };
    }

    if (partCount === 1) {
      const stateCode = getStateCode(parts[parts.length - 1]);

      if (stateCode) {
        return { code: stateCode, partCount };
      }
    }
  }

  return undefined;
}

function toTitleCase(value: string) {
  return value
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

const stateNameToCode: Record<string, string> = {
  alabama: "AL",
  alaska: "AK",
  arizona: "AZ",
  arkansas: "AR",
  california: "CA",
  colorado: "CO",
  connecticut: "CT",
  delaware: "DE",
  "district of columbia": "DC",
  florida: "FL",
  georgia: "GA",
  hawaii: "HI",
  idaho: "ID",
  illinois: "IL",
  indiana: "IN",
  iowa: "IA",
  kansas: "KS",
  kentucky: "KY",
  louisiana: "LA",
  maine: "ME",
  maryland: "MD",
  massachusetts: "MA",
  michigan: "MI",
  minnesota: "MN",
  mississippi: "MS",
  missouri: "MO",
  montana: "MT",
  nebraska: "NE",
  nevada: "NV",
  "new hampshire": "NH",
  "new jersey": "NJ",
  "new mexico": "NM",
  "new york": "NY",
  "north carolina": "NC",
  "north dakota": "ND",
  ohio: "OH",
  oklahoma: "OK",
  oregon: "OR",
  pennsylvania: "PA",
  "rhode island": "RI",
  "south carolina": "SC",
  "south dakota": "SD",
  tennessee: "TN",
  texas: "TX",
  utah: "UT",
  vermont: "VT",
  virginia: "VA",
  washington: "WA",
  "west virginia": "WV",
  wisconsin: "WI",
  wyoming: "WY",
};

function isWorkdayJob(value: unknown): value is WorkdayJob {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as WorkdayJob;
  return Boolean(candidate.title && candidate.externalPath);
}

function isWorkdayDetailPath(value: unknown) {
  if (
    typeof value !== "string" ||
    value !== value.trim() ||
    !value.startsWith("/job/")
  )
    return false;
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(value);
  } catch {
    return false;
  }
  const parsed = new URL(value, "https://workday.invalid");
  const detailSegments = decodedPath.slice("/job/".length).split("/");
  return (
    parsed.pathname === value &&
    !parsed.search &&
    !parsed.hash &&
    !/[?#\\]/.test(decodedPath) &&
    decodedPath.startsWith("/job/") &&
    detailSegments.length > 0 &&
    detailSegments.every(Boolean) &&
    !decodedPath
      .split("/")
      .some((segment) => segment === "." || segment === "..")
  );
}
