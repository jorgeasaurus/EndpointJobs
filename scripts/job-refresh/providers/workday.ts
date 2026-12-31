import { isPostedDateKnown } from "../../../src/lib/jobs";
import type { Job, Workplace } from "../../../src/types/job";
import { timeLeft, toEmployerJob } from "../employer-snapshot";
import type { ProviderAdapter, ProviderFetchContext } from "../provider";
import {
  buildProviderJobId,
  buildStableJobId,
  formatProviderError,
  inferWorkplace,
  normalizeEmploymentTypeLabel,
  normalizeSearchText,
  parseRelativeAgeDate
} from "../shared";
import {
  fetchOpenDetail,
  searchEveryPage,
  searchFirstPage,
  WorkdayThrottledError,
  type Detail,
  type Posting
} from "./workday-client";
import { parseWorkdayLocationFromExternalPath } from "./workday-location";
import { getWorkdaySites, type WorkdaySite } from "./workday-sites";

const detailConcurrency = 5;
// How long an ordinary site's jobs survive without being seen while the site
// is throttled. Of 40 sites, 39 answered again within 11 daily refreshes.
const maxCarryForwardMs = 14 * 86_400_000;

export const workdayProvider = {
  id: "workday",
  displayName: "Workday",
  defaultUrl: "https://accenture.wd103.myworkdayjobs.com/wday/cxs/accenture/AccentureCareers/jobs",
  fetchJobs: fetchWorkdayJobs
} as const satisfies ProviderAdapter<"workday">;

/** Stops the whole refresh: a partial Workday snapshot must never be published. */
export class WorkdayIncompleteSnapshotError extends Error {
  constructor(site: string, operation: string, cause: unknown) {
    super(`Workday/${site} ${operation} failed: ${formatProviderError(cause)}`, { cause });
    this.name = "WorkdayIncompleteSnapshotError";
  }
}

export class WorkdayDetailError extends WorkdayIncompleteSnapshotError {
  constructor(site: string, path: string, cause: unknown) {
    super(site, `detail ${path}`, cause);
    this.name = "WorkdayDetailError";
  }
}

type SiteRun = { site: WorkdaySite; fetchedAt: Date };

/** `usable` is false when a site neither answered a search nor had published jobs to carry forward. */
type SiteSnapshot = { jobs: Array<Job | null>; usable: boolean };

async function fetchWorkdayJobs({ fetchedAt, previousJobs }: ProviderFetchContext) {
  const snapshots: SiteSnapshot[] = [];
  for (const site of readSites()) {
    const snapshot = site.details === "required"
      ? await fetchRequiredSite({ site, fetchedAt }, previousJobs)
      : await fetchTolerantSite({ site, fetchedAt }, previousJobs);
    console.log(`Fetched ${snapshot.jobs.length} raw jobs from Workday/${site.name}`);
    snapshots.push(snapshot);
  }
  if (!snapshots.some(({ usable }) => usable)) throw new Error("No Workday queries completed successfully");
  return snapshots.flatMap(({ jobs }) => jobs);
}

function readSites() {
  try {
    return getWorkdaySites();
  } catch (error) {
    throw new WorkdayIncompleteSnapshotError("configuration", "parsing", error);
  }
}

/**
 * A tenant that keeps throttling the runner would fail every refresh. When that is the failure and the
 * last published feed could be read, that feed's jobs replace this run's partial results for the site.
 */
async function fetchRequiredSite(run: SiteRun, previousJobs?: readonly Job[]): Promise<SiteSnapshot> {
  try {
    return { jobs: await fetchCompleteSite(run), usable: true };
  } catch (error) {
    const throttled = error instanceof WorkdayIncompleteSnapshotError && error.cause instanceof WorkdayThrottledError;
    if (!throttled || !previousJobs) throw error;
    const jobs = getPublishedJobs(run.site, previousJobs);
    console.warn(
      `Carrying forward ${jobs.length} Workday/${run.site.name} jobs from the previous feed: ${error.message}`
    );
    return { jobs, usable: true };
  }
}

async function fetchCompleteSite(run: SiteRun) {
  const { site } = run;
  const deadline = Date.now() + 120_000;
  const seenPaths = new Set<string>();
  const jobs: Array<Job | null> = [];
  for (const query of site.queries) {
    try {
      const postings = takeUnseen(await searchEveryPage(site.url, query, deadline), seenPaths);
      for (let start = 0; start < postings.length; start += detailConcurrency) {
        const batch = postings.slice(start, start + detailConcurrency);
        jobs.push(...await Promise.all(batch.map((posting) => fetchRequiredJob(run, posting, deadline))));
        timeLeft(deadline);
      }
    } catch (error) {
      if (error instanceof WorkdayDetailError) throw error;
      throw new WorkdayIncompleteSnapshotError(site.name, `query ${query}`, error);
    }
  }
  return jobs;
}

async function fetchRequiredJob(run: SiteRun, posting: Posting, deadline: number) {
  const { site, fetchedAt } = run;
  try {
    const detail = await fetchOpenDetail(site.url, posting.externalPath, fetchedAt, deadline);
    if (!detail || new Date(detail.startDate) > fetchedAt) return null;
    const candidate = describePosting(run, posting, detail);
    const id = buildProviderJobId("workday", site.name, posting.externalPath, candidate.sourceUrl);
    return toEmployerJob({ ...candidate, id }, new Date(detail.startDate), detail.endDate);
  } catch (error) {
    throw new WorkdayDetailError(site.name, posting.externalPath, error);
  }
}

type Listing = { posting: Posting; query: string; job: Job | null };

/** Skips failed searches. Once the tenant throttles, its remaining queries would each wait through it too. */
async function fetchTolerantSite(run: SiteRun, previousJobs: readonly Job[] = []): Promise<SiteSnapshot> {
  const { site } = run;
  const seenPaths = new Set<string>();
  const listings: Listing[] = [];
  let completedQueries = 0;
  let throttled = false;

  for (const query of site.queries) {
    try {
      const postings = await searchFirstPage(site.url, query);
      completedQueries += 1;
      listings.push(...takeUnseen(postings, seenPaths).map((posting) => (
        { posting, query, job: toTolerantJob(run, posting, query) }
      )));
    } catch (error) {
      throttled = error instanceof WorkdayThrottledError;
      console.warn(`Skipping Workday/${site.name} query ${query}: ${formatProviderError(error)}`);
      if (throttled) break;
    }
  }

  const jobs = site.details === "never"
    ? listings.map(({ job }) => job)
    : await addDetails(run, listings, previousJobs);
  const carried = throttled ? getUnseenJobs(run, seenPaths, previousJobs) : [];
  if (carried.length > 0) {
    console.warn(`Carrying forward ${carried.length} jobs from the previous feed for throttled Workday/${site.name}`);
  }
  return { jobs: [...jobs, ...carried], usable: completedQueries + carried.length > 0 };
}

/**
 * Search results carry no description, only a requisition ID, so this reads the detail page of each
 * relevant job, one at a time and after the searches: a throttled tenant still lists its jobs. A failed
 * detail falls back to the published copy, then to the search result. Throttling ends the requests.
 */
async function addDetails(run: SiteRun, listings: Listing[], previousJobs: readonly Job[]) {
  const { site, fetchedAt } = run;
  const jobs: Array<Job | null> = [];
  let throttled = false;
  for (const { posting, query, job } of listings) {
    if (!job || throttled) {
      jobs.push(job && withPublishedDetails(site, job, previousJobs));
      continue;
    }
    try {
      const detail = await fetchOpenDetail(site.url, posting.externalPath, fetchedAt, Infinity);
      // Only a closed posting is dropped. If its details fail the filters, the search result stays.
      jobs.push(detail ? toTolerantJob(run, posting, query, detail) ?? job : null);
    } catch (error) {
      throttled = error instanceof WorkdayThrottledError;
      console.warn(`No details for Workday/${site.name} ${posting.externalPath}: ${formatProviderError(error)}`);
      jobs.push(withPublishedDetails(site, job, previousJobs));
    }
  }
  return jobs;
}

function toTolerantJob(run: SiteRun, posting: Posting, query: string, detail?: Detail) {
  const candidate = describePosting(run, posting, detail);
  const id = buildStableJobId("workday", run.site.name, posting.title, candidate.sourceUrl);
  // The site still lists the job, so an old publication date must not retire it.
  return toEmployerJob({ ...candidate, id, relevanceOnlyParts: [query] }, run.fetchedAt, detail?.endDate);
}

function withPublishedDetails(site: WorkdaySite, job: Job, previousJobs: readonly Job[]): Job {
  const publishedJobs = getPublishedJobs(site, previousJobs);
  const previous = publishedJobs.find(({ id }) => id === job.id);
  if (previous) {
    // The search just listed this job, so its freshness comes from today. So does
    // a posting date that was only the previous fetch time.
    const { postedAt, postedAtEvidence } = isPostedDateKnown(previous) ? previous : job;
    const { fetchedAt, staleAfter, expiresAt } = job;
    return { ...previous, postedAt, postedAtEvidence, fetchedAt, staleAfter, expiresAt };
  }
  // A renamed posting has a new ID and URL. Only its text still applies.
  const posting = getPostingId(job.sourceUrl);
  const renamed = publishedJobs.find((candidate) => (
    candidate.description && getPostingId(candidate.sourceUrl) === posting
  ));
  return renamed ? { ...job, summary: renamed.summary, description: renamed.description } : job;
}

/**
 * Published jobs that a throttled site did not get to list. They keep their original fetchedAt: that is
 * when the site last listed them, so it limits how long they are kept. A posting this run did see is
 * left out, because its own result, closed included, is newer.
 */
function getUnseenJobs({ site, fetchedAt }: SiteRun, seenPaths: ReadonlySet<string>, previousJobs: readonly Job[]) {
  const seenPostings = new Set([...seenPaths].map((path) => getPostingId(getJobUrl(site, path))));
  const oldest = fetchedAt.getTime() - maxCarryForwardMs;
  return getPublishedJobs(site, previousJobs).filter((job) => (
    !seenPostings.has(getPostingId(job.sourceUrl))
    && Date.parse(job.fetchedAt) >= oldest
    && Date.parse(job.staleAfter) > fetchedAt.getTime()
  ));
}

/**
 * The ID that ends a posting URL, such as R123 or R123-1, or the URL itself without one. The URL changes
 * with the title and location; the ID does not. Each suffix is a separate posting within one site.
 */
function getPostingId(sourceUrl: string) {
  return /_([^/_?#]*\d[^/_?#]*)$/.exec(sourceUrl)?.[1]?.toLowerCase() ?? sourceUrl;
}

function getPublishedJobs(site: WorkdaySite, previousJobs: readonly Job[]) {
  const prefix = getJobUrl(site, "/");
  return previousJobs.filter((job) => job.source === "Workday" && job.sourceUrl.startsWith(prefix));
}

function getJobUrl(site: WorkdaySite, externalPath: string) {
  const { origin, pathname } = new URL(site.url);
  const sitePath = /\/wday\/cxs\/[^/]+(\/[^/]+)\/jobs/.exec(pathname)?.[1] ?? "";
  return new URL(`${sitePath}${externalPath}`, origin).toString();
}

function takeUnseen(postings: Posting[], seenPaths: Set<string>) {
  return postings.filter(({ externalPath }) => {
    const unseen = !seenPaths.has(externalPath);
    seenPaths.add(externalPath);
    return unseen;
  });
}

const workplaceLabels = new Map<string, Workplace>([
  ["remote", "Remote"], ["hybrid", "Hybrid"], ["on-site", "On-site"], ["onsite", "On-site"], ["on site", "On-site"]
]);

const noDetail = {
  title: "", jobDescription: "", location: "", additionalLocations: [], startDate: "", remoteType: "", timeType: ""
};

function describePosting({ site, fetchedAt }: SiteRun, posting: Posting, detail: typeof noDetail | Detail = noDetail) {
  const { remoteType, startDate } = detail;
  const title = detail.title || posting.title;
  const location = [detail.location, ...detail.additionalLocations].filter(Boolean).join("; ") || getLocation(posting);
  const description = detail.jobDescription || posting.bulletFields.join(" ");
  const evidence = normalizeSearchText(
    [title, site.name, location, ...posting.bulletFields, description, remoteType].join(" ")
  );
  return {
    title,
    company: site.name,
    location,
    workplace: workplaceLabels.get(normalizeSearchText(remoteType)) ?? inferWorkdayWorkplace(location, evidence),
    // A start date in the future is not a publication date.
    postedAt: startDate && new Date(startDate) <= fetchedAt
      ? startDate
      : parsePostedOn(posting.postedOn, fetchedAt),
    postedAtEvidence: posting.postedOn,
    fetchedAt,
    source: "Workday",
    sourceUrl: getJobUrl(site, posting.externalPath),
    attributionLabel: `Workday / ${site.name}`,
    termsProfile: "public-api" as const,
    description,
    descriptionFormat: "text" as const,
    sourceTags: posting.bulletFields,
    haystackParts: [remoteType],
    employmentType: normalizeEmploymentTypeLabel(detail.timeType)
  };
}

/** Reads only Workday's own wording, because loose text such as "Posted 3" also parses as a date. */
function parsePostedOn(postedOn: string | undefined, fetchedAt: Date) {
  const text = normalizeSearchText(postedOn ?? "");
  const age = /\byesterday\b/.exec(text)
    ?? /\b(?:today|just posted)\b|posted \d+\+? (?:day|week|month)s? ago/.exec(text);
  return age ? parseRelativeAgeDate(age[0], fetchedAt) : undefined;
}

function inferWorkdayWorkplace(location: string, evidence: string) {
  const partlyRemote = /remote work available (?:once|twice|[1-4] days?) (?:a|per) week/.test(evidence);
  return partlyRemote ? "Hybrid" : inferWorkplace(location, evidence);
}

function getLocation({ externalPath, locationsText, bulletFields }: Posting) {
  // A bullet in capitals and digits is a requisition ID.
  const listed = locationsText || bulletFields.find((bullet) => !/^[A-Z0-9-]+$/.test(bullet)) || "";
  if (listed && !/^\d+ locations$/i.test(listed)) return listed;
  return parseWorkdayLocationFromExternalPath(externalPath) || listed;
}
