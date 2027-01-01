import {
  isExcludedJobSourceUrl,
  isSourceFreshnessExpired
} from "../../src/lib/job-exclusions";
import * as boardPage from "../../src/app/board/page";
import * as jobPage from "../../src/app/jobs/[id]/page";
import * as remotePage from "../../src/app/remote/page";
import * as toolPage from "../../src/app/[tool]/page";
import * as sitemap from "../../src/app/sitemap";
import { isActiveJob } from "../../src/lib/jobs";

import { workdayProvider } from "../job-refresh/providers/workday";

import {
  assertEqual,
  assertIncludes,
  assertNotIncludes,
  assertTruthy,
  assertValidJobShape,
  deadAdzunaUrl,
  fixedAuditNow,
  makeAdzunaJob,
  makeJob,
  type AuditContext
} from "./shared";
import { renderPage, withPublishedJobs } from "./pages";
import { greenhousePosting, runProvider, runRefresh } from "./refresh-run";

export async function auditFeedIntegrity({ feed, run, sources }: AuditContext) {
  await run("FEAT-036", "Static JSON feed builds without runtime fetching", () => {
    assertTruthy(feed.updatedAt, "feed missing updatedAt");
    feed.jobs.slice(0, 10).forEach(assertValidJobShape);
    assertIncludes(sources.page, "getPublishedJobsFeed()");
    assertNotIncludes(sources.page, "fetch(");
  });

  await run("FEAT-059", "Confirmed-dead Adzuna listing is excluded from data and runtime active jobs", async () => {
    const matchingJobs = feed.jobs.filter(
      (job) => job.sourceUrl === deadAdzunaUrl || job.id.includes("5763079616")
    );
    assertEqual(matchingJobs.length, 0, "dead Adzuna listing still exists in feed");
    assertTruthy(isExcludedJobSourceUrl(deadAdzunaUrl), "exact dead URL is not excluded");
    assertTruthy(
      isExcludedJobSourceUrl(`${deadAdzunaUrl}/#source`),
      "normalized dead URL is not excluded"
    );
    const refresh = await runRefresh({
      env: {
        JOB_PROVIDERS: "greenhouse",
        JOB_GREENHOUSE_BOARDS: "audit",
        JOB_GREENHOUSE_API_URL: "https://boards.test",
        JOB_EXCLUDED_SOURCE_URLS: "https://example.com/other, https://example.com/jobs/1#source"
      },
      responses: {
        "https://boards.test": {
          jobs: [greenhousePosting(1, "Intune Engineer", 1), greenhousePosting(2, "Endpoint Engineer", 1)]
        }
      }
    });
    assertEqual(
      refresh.feed.jobs.map((job) => job.sourceUrl).join(","),
      "https://example.com/jobs/2",
      "refresh should drop configured source URLs"
    );
    assertIncludes(sources.workflow, "JOB_EXCLUDED_SOURCE_URLS", "workflow exclusion env passthrough");
    assertEqual(isActiveJob(makeAdzunaJob({ sourceUrl: deadAdzunaUrl }), fixedAuditNow), false);
  });

  await run("FEAT-060", "Adzuna aggregator listings expire on source-specific freshness rules", async () => {
    const oldFetchedJob = makeAdzunaJob({
      id: "audit-old-fetched-adzuna",
      fetchedAt: "2026-06-20T02:04:09.167Z",
      postedAt: "2026-06-27T02:04:09.167Z",
      sourceUrl: "https://www.adzuna.com/details/audit-old-fetched"
    });
    const oldPostedJob = makeAdzunaJob({
      id: "audit-old-posted-adzuna",
      fetchedAt: "2026-06-28T02:04:09.167Z",
      postedAt: "2026-05-20T02:04:09.167Z",
      sourceUrl: "https://www.adzuna.com/details/audit-old-posted"
    });
    const freshJob = makeAdzunaJob({
      id: "audit-fresh-adzuna",
      fetchedAt: "2026-06-28T02:04:09.167Z",
      postedAt: "2026-06-27T02:04:09.167Z",
      sourceUrl: "https://www.adzuna.com/details/audit-fresh"
    });

    assertTruthy(isSourceFreshnessExpired(oldFetchedJob, fixedAuditNow));
    assertTruthy(isSourceFreshnessExpired(oldPostedJob, fixedAuditNow));
    assertEqual(isSourceFreshnessExpired(freshJob, fixedAuditNow), false);
    assertEqual(isActiveJob(oldFetchedJob, fixedAuditNow), false);
    assertEqual(isActiveJob(oldPostedJob, fixedAuditNow), false);
    assertEqual(isActiveJob(freshJob, fixedAuditNow), true);
    const daysOld = (days: number) => new Date(fixedAuditNow.getTime() - days * 86_400_000).toISOString();
    for (const [age, expired] of [[29, false], [31, true]] as const) {
      const job = makeAdzunaJob({ fetchedAt: daysOld(1), postedAt: daysOld(age) });
      assertEqual(isSourceFreshnessExpired(job, fixedAuditNow), expired, `Adzuna job posted ${age} days ago`);
    }

    const listed = makeJob({ id: "listed", title: "Listed Endpoint Engineer" });
    const expired = makeJob({ id: "expired", title: "Expired Endpoint Engineer", staleAfter: daysOld(1) });
    await withPublishedJobs([listed, expired], async () => {
      // The page carries both the board and its JSON-LD.
      const markup = renderPage(await boardPage.default());
      assertIncludes(markup, listed.title);
      assertNotIncludes(markup, expired.title, "board page and JSON-LD");
    });

    for (const [name, route] of Object.entries({ boardPage, jobPage, remotePage, toolPage })) {
      assertEqual(route.revalidate, 86400, `${name} daily feed revalidate backstop`);
    }
    assertIncludes(sources.page, "export const revalidate = 86400", "home daily feed revalidate backstop");
    const workday = await runProvider(workdayProvider, {
      env: { JOB_WORKDAY_SITES: "Example|https://example.wd1.myworkdayjobs.com/wday/cxs/example/Careers/jobs|Intune;Jamf" },
      respond: ({ body }) => body.includes("Intune")
        ? undefined
        : { total: 1, jobPostings: [{ title: "Jamf Engineer", externalPath: "/job/Chicago/Jamf_R1" }] }
    });
    assertEqual(workday.jobs.length, 1, "Workday skips isolated query failures");
    assertEqual(sitemap.dynamic, "force-dynamic", "sitemap reads the current feed on every request");
    assertIncludes(sources.packageJson, '"audit:data"', "package script for data audit");

    const activeExpiredAdzuna = feed.jobs.filter(
      (job) =>
        job.source === "Adzuna" &&
        isSourceFreshnessExpired(job, fixedAuditNow) &&
        isActiveJob(job, fixedAuditNow)
    );
    assertEqual(activeExpiredAdzuna.length, 0, "expired Adzuna jobs still active");
  });
}
