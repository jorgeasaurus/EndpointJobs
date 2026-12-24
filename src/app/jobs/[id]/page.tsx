import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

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
import { seedPlatformChipFixture } from "@/lib/platform-chip-fixture";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";
import type { Job, JobsFeed } from "@/types/job";

import { JobAccountActions } from "@/components/account/job-account-actions";
import { DescriptionContent } from "@/components/job-board/description-content";
import { ParallaxBackground } from "@/components/job-board/parallax-background";
import { JobContextCards } from "@/components/job-board/job-context-cards";
import { VisaSponsorship } from "@/components/job-board/visa-sponsorship";
import { SiteFooter } from "@/components/job-board/site-footer";
import { Topbar } from "@/components/job-board/topbar";
import {
  getJobPath,
  getJobUrl,
  ogImage,
  siteDescription,
  siteName
} from "../../site-metadata";
import { getJobJsonLd, serializeJsonLd } from "../../structured-data";

type JobPageProps = {
  params: Promise<{ id: string }>;
};

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

function getActiveJobs(feed: JobsFeed, now = new Date()) {
  return seedPlatformChipFixture(feed.jobs.filter((job) => isActiveJob(job, now)), now);
}

export async function generateStaticParams() {
  const canonicalJobIndex = getCanonicalSeoIndex(getActiveJobs(await getPublishedJobsFeed()));
  return [...new Set(canonicalJobIndex.values())].map((id) => ({ id }));
}

type ResolvedJobPage =
  | { kind: "found"; job: Job; canonicalJobId: string }
  | { kind: "not-found" };

function resolveJobPageState(feed: JobsFeed, id: string): ResolvedJobPage {
  const activeJobs = getActiveJobs(feed);
  const job = activeJobs.find((candidate) => candidate.id === id);
  if (!job) return { kind: "not-found" };

  const canonicalJobId = getCanonicalSeoIndex(activeJobs).get(job.id) ?? job.id;
  return { kind: "found", job, canonicalJobId };
}

export async function generateMetadata({ params }: JobPageProps): Promise<Metadata> {
  const [{ id }, feed] = await Promise.all([params, getPublishedJobsFeed()]);
  const resolved = resolveJobPageState(feed, id);

  if (resolved.kind === "not-found") {
    return {
      title: "Job not found",
      description: siteDescription,
      robots: { index: false, follow: false }
    };
  }

  const { job, canonicalJobId } = resolved;
  const title = `${job.title} at ${job.company}`;
  const description = getMetaDescription(job);
  const url = getJobUrl(canonicalJobId);

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      siteName,
      title,
      description,
      images: [ogImage]
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage.url]
    }
  };
}

export default async function JobPage({ params }: JobPageProps) {
  const [{ id }, feed] = await Promise.all([params, getPublishedJobsFeed()]);
  const resolved = resolveJobPageState(feed, id);

  if (resolved.kind === "not-found") {
    notFound();
  }

  const { job, canonicalJobId } = resolved;

  if (canonicalJobId !== job.id) {
    permanentRedirect(getJobPath(canonicalJobId));
  }

  const applicationUrl = job.applyUrl ?? job.sourceUrl;
  const descriptionBlocks = getJobDescriptionBlocks(job);
  const summary = presentSummary(job.summary);
  const salary = presentSalary(job);
  const language = listingLanguage(job);
  const postedDateKnown = isPostedDateKnown(job);

  return (
    <main className="site-frame job-detail-frame">
      <ParallaxBackground />

      <div className="site-content">
        <Topbar updatedAt={feed.updatedAt} />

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
              <a
                className="job-detail-apply"
                href={applicationUrl}
                rel="noopener noreferrer"
                target="_blank"
              >
                Apply for this role
              </a>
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
                <a
                  className="job-detail-apply job-detail-apply--sidebar"
                  href={applicationUrl}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Apply
                  <span className="sr-only"> for {job.title}</span>
                </a>
                <dl>
                  <div>
                    <dt>Location</dt>
                    <dd>{job.location}</dd>
                  </div>
                  <div>
                    <dt>Workplace</dt>
                    <dd>{getJobWorkplace(job)}</dd>
                  </div>
                  <div>
                    <dt>Employment</dt>
                    <dd>{job.employmentType}</dd>
                  </div>
                  <div>
                    <dt>Seniority</dt>
                    <dd>{job.seniority}</dd>
                  </div>
                  <div>
                    <dt>Posted</dt>
                    <dd>
                      {postedDateKnown ? (
                        <time dateTime={job.postedAt}>{getJobPostedDateLabel(job)}</time>
                      ) : (
                        "Date unknown"
                      )}
                    </dd>
                  </div>
                  {salary ? (
                    <div>
                      <dt>Salary</dt>
                      <dd>{salaryLabelWithCurrency(salary)}</dd>
                    </div>
                  ) : null}
                </dl>

                <VisaSponsorship sponsorship={job.visaSponsorship} expanded />
                <JobContextCards job={job} />
              </div>
            </aside>
          </div>
        </article>

        <SiteFooter updatedAt={feed.updatedAt} />
      </div>

      <script type="application/ld+json">
        {serializeJsonLd(getJobJsonLd(job))}
      </script>
    </main>
  );
}

function getMetaDescription(job: Job) {
  const description = `${job.title} at ${job.company} in ${job.location}. ${presentSummary(job.summary)}`;

  if (description.length <= 155) {
    return description;
  }

  const shortened = description.slice(0, 152);
  const lastSpace = shortened.lastIndexOf(" ");
  return `${shortened.slice(0, lastSpace > 100 ? lastSpace : 152).trimEnd()}...`;
}
