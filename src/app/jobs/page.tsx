import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ParallaxBackground } from "@/components/job-board/parallax-background";
import { SiteFooter } from "@/components/job-board/site-footer";
import { Topbar } from "@/components/job-board/topbar";
import { getCanonicalSeoIndex } from "@/lib/job-seo";
import { formatPostedDate, isActiveJob } from "@/lib/jobs";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";

import {
  getJobPath,
  getJobsDirectoryPath,
  jobsDirectoryPageSize as jobsPerPage,
  rssFeedAlternates,
  siteUrl
} from "../site-metadata";

type DirectoryPageProps = {
  searchParams: Promise<{ page?: string | string[] }>;
};

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

async function resolveDirectoryPage(value: string | string[] | undefined) {
  const feed = await getPublishedJobsFeed();
  const page = parsePage(value);
  const now = new Date();
  const unexpiredJobs = feed.jobs.filter((job) => isActiveJob(job, now));
  const canonicalJobIds = new Set(getCanonicalSeoIndex(unexpiredJobs).values());
  const activeJobs = unexpiredJobs.filter((job) => canonicalJobIds.has(job.id));
  const totalPages = Math.ceil(activeJobs.length / jobsPerPage);

  // Page 1 remains valid when the directory is empty.
  if (page > Math.max(totalPages, 1)) notFound();
  return { page, activeJobs, totalPages, updatedAt: feed.updatedAt };
}

export async function generateMetadata({ searchParams }: DirectoryPageProps): Promise<Metadata> {
  const { page } = await resolveDirectoryPage((await searchParams).page);
  const title = page > 1 ? `Endpoint Jobs Directory — Page ${page}` : "Endpoint Jobs Directory";
  const canonical = page > 1 ? `${siteUrl}/jobs?page=${page}` : `${siteUrl}/jobs`;

  return {
    title,
    description: `${page > 1 ? `Page ${page}: ` : ""}Browse active endpoint engineering jobs by title, company, and location. Explore Jamf, Intune, macOS, and Windows roles in the jobs directory.`,
    alternates: { canonical, types: rssFeedAlternates() },
    robots: { index: true, follow: true }
  };
}

export default async function JobsDirectory({ searchParams }: DirectoryPageProps) {
  const { page, activeJobs, totalPages, updatedAt } = await resolveDirectoryPage((await searchParams).page);

  const pageJobs = activeJobs.slice((page - 1) * jobsPerPage, page * jobsPerPage);

  return (
    <main className="site-frame">
      <ParallaxBackground />

      <div className="site-content">
        <Topbar updatedAt={updatedAt} />

        <section className="job-directory">
          <header className="job-directory-header">
            <span className="section-kicker">Endpoint roles directory</span>
            <h1>All endpoint jobs</h1>
            <p>
              Browse {activeJobs.length} active endpoint engineering roles by title,
              company, and location.
            </p>
          </header>

          <ol className="job-directory-list" start={(page - 1) * jobsPerPage + 1}>
            {pageJobs.map((job) => (
              <li key={job.id}>
                <Link href={getJobPath(job.id)}>
                  <strong>{job.title}</strong>
                  <span>{job.company}</span>
                  <small>
                    {job.location} · <time dateTime={job.postedAt}>{formatPostedDate(job.postedAt)}</time>
                  </small>
                </Link>
              </li>
            ))}
          </ol>

          <nav aria-label="Job directory pages" className="job-directory-pagination">
            {Array.from({ length: totalPages }, (_, index) => index + 1).map((item) => (
              <Link
                aria-current={item === page ? "page" : undefined}
                className={item === page ? "is-current" : undefined}
                href={getJobsDirectoryPath(item)}
                key={item}
              >
                <span className="sr-only">Page </span>{item}
              </Link>
            ))}
          </nav>
        </section>

        <SiteFooter updatedAt={updatedAt} />
      </div>
    </main>
  );
}

function parsePage(value: string | string[] | undefined) {
  const candidate = Array.isArray(value) ? value[0] : value;
  const page = Number(candidate ?? "1");
  return Number.isInteger(page) && page > 0 ? page : 1;
}
