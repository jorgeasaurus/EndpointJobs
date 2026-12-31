import type { Job } from "../types/job";
import { serpApiJobSourceName } from "./job-sources";

const excludedJobSourceUrls = new Set([
  "https://www.adzuna.com/details/5763079616",
  // Confirmed HTTP 404/410 or ATS removal in docs/link-audit-60.json (2026-09-23).
  "https://aidevboard.com/job/6ed45b53-3ebe-41a1-9dcf-a596a72d3249",
  "https://bebee.com/us/jobs/mdm-data-engineer-enexus-global-dallas-tx-united-states"
    + "--oneredce-6874_1c53d6123a147dc9d89b8d28447b8875",
  "https://bebee.com/us/jobs/senior-endpoint-engineer-dual-platform-zero-touch-deploy-swiftcruit-chicago"
    + "--pureheal-28528_23106_404a0f78131ffafa994b586d0b3598d4",
  "https://br.jobsora.com/oferta-53473781806",
  "https://careers.teksystems.com/us/en/job/JP-006261912/Intune-Engineer",
  "https://careers.usbank.com/global/en/job/UBNAGLOBAL20260025708EXTERNALENGLOBAL/Senior-Windows-Endpoint-Engineer",
  "https://careers.zacharypiper.com/details/1000/windows_endpoint_engineer",
  "https://careers.zacharypiper.com/details/930/senior_windows_endpoint_engineer_174380",
  "https://haystackapp.io/jobs/328cf0d4-eea1-450f-a052-a15e2ee6b6a6",
  "https://jobs.appcast.io/leidos/intune-engineer/58695016311",
  "https://us.trabajo.org/job-28652-ee0eaf877f14d3b382c37ccd324f6dd3",
  "https://www.careers.ford.com/job/dearborn/platform-engineer-infrastructure/48560/95946661344",
  "https://www.clearancejobs.com/jobs/9163098/desktop-and-windows-engineer",
  "https://www.clearancejobs.com/jobs/9163099/desktop-and-windows-engineer",
  "https://www.clearancejobs.com/jobs/9173270/cyber-security-services-endpoint-security-administration",
  "https://www.dice.com/job-detail/1872801e-1f2e-45ca-b93c-03c4b4baefe0",
  "https://www.dice.com/job-detail/52d61535-b827-448f-a24e-ce44081bdfa5",
  "https://www.dice.com/job-detail/c8619ae9-bcc6-4b94-8024-119929a34d66",
  "https://www.dice.com/job-detail/dfc36df2-f44a-46cf-87a6-63988bb0a431",
  "https://www.learn4good.com/jobs/albany/georgia/info_technology/5475202860/e/",
  "https://www.learn4good.com/jobs/cleveland/tennessee/info_technology/5481054008/e/",
  "https://www.learn4good.com/jobs/cookeville/tennessee/info_technology/5481057739/e/",
  "https://www.learn4good.com/jobs/covington/kentucky/info_technology/5473094139/e/",
  "https://www.learn4good.com/jobs/hayden/idaho/management_and_managerial/5474818869/e/",
  "https://www.learn4good.com/jobs/seattle/washington/info_technology/5452191450/e/",
  "https://www.learn4good.com/jobs/winchester/kentucky/info_technology/5464418001/e/"
].map(normalizeJobSourceUrl));

const sourceFreshnessRules: Partial<
  Record<Job["source"], { maxFetchedAgeDays: number; maxPostedAgeDays?: number }>
> = {
  Adzuna: { maxFetchedAgeDays: 7, maxPostedAgeDays: 30 },
  [serpApiJobSourceName]: { maxFetchedAgeDays: 7 }
};

export function isSourceFreshnessExpired(job: Job, now = new Date()) {
  const rule = sourceFreshnessRules[job.source];
  if (!rule) return false;
  const { maxFetchedAgeDays, maxPostedAgeDays } = rule;
  return isOlderThanDays(job.fetchedAt, maxFetchedAgeDays, now)
    || (maxPostedAgeDays !== undefined && isOlderThanDays(job.postedAt, maxPostedAgeDays, now));
}

export function isExcludedJobSourceUrl(sourceUrl: string | undefined, additionalSourceUrls?: Iterable<string>) {
  const url = normalizeJobSourceUrl(sourceUrl);
  if (!url) return false;
  return excludedJobSourceUrls.has(url)
    || (additionalSourceUrls !== undefined && normalizedUrls(additionalSourceUrls).has(url));
}

let lastAdditional: { source: Iterable<string>; urls: ReadonlySet<string | undefined> } | undefined;

/** Read once per list: a refresh checks every listing against the same one, which may be a one-time iterator. */
function normalizedUrls(source: Iterable<string>) {
  if (lastAdditional?.source !== source) {
    lastAdditional = { source, urls: new Set([...source].map(normalizeJobSourceUrl)) };
  }
  return lastAdditional.urls;
}

export function normalizeJobSourceUrl(value: string | undefined) {
  if (!value) return undefined;
  const text = value.trim();
  if (!URL.canParse(text)) return text.replace(/\/$/, "");
  const url = new URL(text);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString().replace(/\/$/, "");
}

/** A date that cannot be read counts as too old. */
function isOlderThanDays(value: string, days: number, now: Date) {
  return !(now.getTime() - new Date(value).getTime() <= days * 24 * 60 * 60 * 1000);
}
