import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { LandingSignIn } from "@/components/auth/landing-sign-in";
import { getActiveSourceFeed } from "@/lib/board-page";
import { getEndpointToolLabel } from "@/lib/job-taxonomy";
import { formatRelativePosted, formatRelativeUpdated, formatUpdatedAt } from "@/lib/jobs";
import { selectLanding } from "@/lib/landing";
import { getPublishedJobsFeed } from "@/lib/published-jobs-feed";
import { formatRolePlace } from "@/lib/role-place";
import { formatShownSalary } from "@/lib/shown-salary";
import { getJobWorkplace } from "@/lib/workplace";

import { getBoardPath, getEndpointToolPath, getJobPath, searchable } from "./site-metadata";
import { SitePage } from "./site-page";
import { getLandingJsonLd, serializeJsonLd } from "./structured-data";
import "./landing.css";

// Daily backstop. The refresh workflow revalidates this route after publishing the feed.
export const revalidate = 86400;

export const metadata: Metadata = { robots: searchable };

const countFormat = new Intl.NumberFormat("en-US");

// Tags a preview card can hold before its tool line wraps.
const previewToolTags = 3;

export default async function Home() {
  const activeFeed = getActiveSourceFeed(await getPublishedJobsFeed());
  const { total, preview, toolCounts } = selectLanding(activeFeed.jobs);

  return (
    <SitePage
      className="site-frame landing-frame"
      jsonLd={serializeJsonLd(getLandingJsonLd())}
      updatedAt={activeFeed.updatedAt}
    >
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-copy">
          <div className="landing-intro">
            <h1 id="landing-title">The board for endpoint engineers.</h1>
            <p className="landing-lead">
              Endpoint roles only, gathered daily from company career pages and job boards.
              Salary shown whenever the posting lists it.
            </p>
            <div className="landing-actions">
              <Link className="landing-jobs-link" href={getBoardPath()}>
                See all {countFormat.format(total)} jobs
                <ArrowRight aria-hidden="true" size={18} strokeWidth={2.25} />
              </Link>
            </div>
          </div>
          {toolCounts.length > 0 ? (
            <div className="landing-tools-block">
              <p className="landing-tools-caption" id="landing-tools-caption">Open roles by tool</p>
              <ul className="landing-tools" aria-labelledby="landing-tools-caption">
                {toolCounts.map(({ tool, count }) => {
                  const label = getEndpointToolLabel(tool);
                  const formatted = countFormat.format(count);

                  return (
                    <li key={tool}>
                      <Link
                        aria-label={`${formatted} ${label} open ${count === 1 ? "role" : "roles"}`}
                        href={getEndpointToolPath(tool)}
                      >
                        <span className="landing-tool-count">{formatted}</span>
                        <span className="landing-tool-name">
                          {label}
                          <ArrowRight aria-hidden="true" size={14} strokeWidth={2.25} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>

        <aside className="landing-preview" aria-label="Newest roles with salary">
          <header>
            <div className="landing-preview-heading">
              <h2 className="section-kicker">Newest with salary</h2>
              <time
                className="landing-updated"
                dateTime={activeFeed.updatedAt}
                title={formatUpdatedAt(activeFeed.updatedAt)}
              >
                {formatRelativeUpdated(activeFeed.updatedAt)}
              </time>
            </div>
            <Link href={getBoardPath()}>Job board</Link>
          </header>
          {preview.length === 0 ? (
            <p className="landing-preview-empty">No roles with a posted salary yet.</p>
          ) : (
            <ol>
              {preview.map(({ job, managementTools }) => {
                const place = formatRolePlace(job.location);
                const posted = formatRelativePosted(job);
                const tools = managementTools.slice(0, previewToolTags).map(getEndpointToolLabel);

                return (
                  <li key={job.id}>
                    <Link href={getJobPath(job.id)}>
                      <strong>{job.title}</strong>
                      <span className="landing-company">
                        {job.company}
                        {place ? <span className="landing-place"> · {place}</span> : null}
                      </span>
                      {tools.length > 0 ? <span className="landing-matched-tools">{tools.join(" · ")}</span> : null}
                      <span className="landing-role-facts">
                        <span className="landing-salary">{formatShownSalary(job)}</span>
                        <span className="landing-role-tags">
                          {posted ? (
                            <time className="landing-posted" dateTime={job.postedAt} title={formatUpdatedAt(job.postedAt)}>
                              {posted}
                            </time>
                          ) : null}
                          <span className="landing-workplace">{getJobWorkplace(job)}</span>
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
        </aside>
      </section>

      <LandingSignIn />
    </SitePage>
  );
}
