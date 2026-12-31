import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import type { ReactNode } from "react";

import { memoizeHourly } from "@/lib/active-board-feed";
import { salaryLabelWithCurrency } from "@/lib/currency";
import { getCanonicalSeoIndex } from "@/lib/job-seo";
import {
  getJobDescriptionBlocks,
  getJobFreshnessLabel,
  getJobPostedDateLabel,
  isActiveJob,
  isPostedDateKnown
} from "@/lib/jobs";
import { getJobWorkplace } from "@/lib/workplace";
import { presentSummary } from "@/lib/listing-copy";
import { listingLanguage, presentSalary } from "@/lib/job-trust";
import { platformChipFixtureId, seedPlatformChipFixture } from "@/lib/platform-chip-fixture";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";
import { getMemoizedSimilarJobs } from "@/lib/similar-jobs";
import type { Job } from "@/types/job";

import { JobAccountActions } from "@/components/account/job-account-actions";
import { ApplyLink } from "@/components/apply-link";
import { DescriptionContent } from "@/components/job-board/description-content";
import { JobContextCards } from "@/components/job-board/job-context-cards";
import { VisaSponsorship } from "@/components/job-board/visa-sponsorship";
import { SimilarJobs } from "@/components/similar-jobs";
import {
  getJobPath,
  getJobUrl,
  rssFeedAlternates,
  shareCards,
  siteDescription,
  unlisted
} from "../../site-metadata";
import { SitePage } from "../../site-page";
import { getJobJsonLd, serializeJsonLd } from "../../structured-data";

type JobPageProps = {
  params: Promise<{ id: string }>;
};

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

const similarJobOptions = { limit: 4, excludeIds: new Set([platformChipFixtureId]) };

const getActiveJobs = memoizeHourly((feed, now) => {
  const jobs = seedPlatformChipFixture(feed.jobs.filter((job) => isActiveJob(job, now)), now);
  return { byId: new Map(jobs.map((job) => [job.id, job])), canonicalIds: getCanonicalSeoIndex(jobs) };
});

export async function generateStaticParams() {
  const { canonicalIds } = getActiveJobs(await getPublishedJobsFeed(), new Date());
  return [...new Set(canonicalIds.values())].map((id) => ({ id }));
}

async function loadJobPage({ params }: JobPageProps) {
  const [{ id }, feed] = await Promise.all([params, getPublishedJobsFeed()]);
  const now = new Date();
  const { byId, canonicalIds } = getActiveJobs(feed, now);
  return { canonicalJobId: canonicalIds.get(id) ?? id, feed, job: byId.get(id), now };
}

export async function generateMetadata(props: JobPageProps): Promise<Metadata> {
  const { canonicalJobId, job } = await loadJobPage(props);
  if (!job) return { title: "Job not found", description: siteDescription, robots: unlisted };

  const title = `${job.title} at ${job.company}`;
  const description = getMetaDescription(job);
  const url = getJobUrl(canonicalJobId);
  return {
    title,
    description,
    alternates: { canonical: url, types: rssFeedAlternates() },
    ...shareCards({ title, description, url })
  };
}

export default async function JobPage(props: JobPageProps) {
  const { canonicalJobId, feed, job, now } = await loadJobPage(props);
  if (!job) notFound();
  if (canonicalJobId !== job.id) permanentRedirect(getJobPath(canonicalJobId));

  const applicationUrl = job.applyUrl ?? job.sourceUrl;
  const descriptionBlocks = getJobDescriptionBlocks(job);
  const summary = presentSummary(job.summary);
  const salary = presentSalary(job);
  const language = listingLanguage(job);
  const postedDateKnown = isPostedDateKnown(job);
  const details: [term: string, detail: ReactNode][] = [
    ["Location", job.location],
    ["Workplace", getJobWorkplace(job)],
    ["Employment", job.employmentType],
    ["Seniority", job.seniority],
    ["Posted", postedDateKnown ? <time dateTime={job.postedAt}>{getJobPostedDateLabel(job)}</time> : "Date unknown"]
  ];
  if (salary) details.push(["Salary", salaryLabelWithCurrency(salary)]);
  const similarJobs = getMemoizedSimilarJobs(feed, job, { ...similarJobOptions, now });

  return (
    <SitePage
      className="site-frame job-detail-frame"
      jsonLd={serializeJsonLd(getJobJsonLd(job))}
      topbarUpdatedAt={feed.updatedAt}
      updatedAt={feed.updatedAt}
    >
      <nav aria-label="Breadcrumb" className="job-detail-breadcrumbs">
        <Link href="/board#open-roles">All endpoint jobs</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{job.title}</span>
      </nav>

      <article className="job-detail">
        <header className="job-detail-header">
          <div className="job-detail-kicker">
            <span className="source-pill">{job.source}</span>
            {language ? <span className="language-pill">{language}</span> : null}
            {postedDateKnown ? (
              <time dateTime={job.postedAt}>{getJobFreshnessLabel(job)}</time>
            ) : (
              <span>Date unknown</span>
            )}
          </div>

          <h1>{job.title}</h1>
          <p className="job-detail-company">{job.company}</p>
          <ul aria-label="Key facts" className="job-detail-facts">
            {salary ? <li className="job-detail-salary">{salaryLabelWithCurrency(salary)}</li> : null}
            <li>{getJobWorkplace(job)}</li>
            <li>{job.location}</li>
            <li>{job.employmentType}</li>
          </ul>

          <div className="job-detail-actions">
            <ApplyLink className="job-detail-apply" href={applicationUrl} placement="job-header">
              Apply for this role
            </ApplyLink>
            <JobAccountActions jobId={job.id} />
          </div>
        </header>

        <div className="job-detail-layout">
          <section aria-labelledby="job-description-heading" className="job-detail-description">
            <h2 id="job-description-heading">Job description</h2>
            {descriptionBlocks.length > 0 ? (
              <DescriptionContent blocks={descriptionBlocks} />
            ) : (
              <p>{summary}</p>
            )}
          </section>

          <aside aria-label="Job details" className="job-detail-sidebar">
            <div className="job-detail-sidebar-body">
              <h2>Role details</h2>
              <ApplyLink
                className="job-detail-apply job-detail-apply--sidebar"
                href={applicationUrl}
                placement="job-sidebar"
              >
                Apply
                <span className="sr-only"> for {job.title}</span>
              </ApplyLink>
              <dl>
                {details.map(([term, detail]) => (
                  <div key={term}>
                    <dt>{term}</dt>
                    <dd>{detail}</dd>
                  </div>
                ))}
              </dl>

              <VisaSponsorship sponsorship={job.visaSponsorship} expanded />
              <JobContextCards job={job} />
            </div>
          </aside>
        </div>
      </article>

      <SimilarJobs
        description={`Active endpoint roles with overlapping stack, platform, and ${job.roleFamily} signals.`}
        heading="Similar open roles"
        headingId="similar-open-roles-heading"
        jobs={similarJobs}
        kicker="Related roles"
        now={now}
      />
    </SitePage>
  );
}

function getMetaDescription(job: Job) {
  const description = `${job.title} at ${job.company} in ${job.location}. ${presentSummary(job.summary)}`;

  if (description.length <= 155) return description;

  const shortened = description.slice(0, 152);
  const lastSpace = shortened.lastIndexOf(" ");
  return `${shortened.slice(0, lastSpace > 100 ? lastSpace : 152).trimEnd()}...`;
}
