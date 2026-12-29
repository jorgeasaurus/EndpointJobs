import Link from "next/link";
import { Clock3, MapPin } from "lucide-react";

import { getJobPath } from "@/app/site-metadata";
import {
  getEndpointToolLabel,
  type EndpointTool,
  type Platform
} from "@/lib/job-taxonomy";
import {
  formatPostedDate,
  getCardPostedLabel,
  isPostedDateKnown
} from "@/lib/jobs";
import { cardSourceLabels } from "@/lib/listing-copy";
import { formatShownSalary } from "@/lib/shown-salary";
import { coreEndpointTools } from "@/lib/similar-jobs";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job } from "@/types/job";

const cardChipLimit = 4;

type SimilarJobsProps = {
  description?: string;
  heading: string;
  headingId?: string;
  jobs: readonly Job[];
  kicker: string;
  now?: Date;
};

export function SimilarJobs({
  description,
  heading,
  headingId = "similar-jobs-heading",
  jobs,
  kicker,
  now = new Date()
}: SimilarJobsProps) {
  if (jobs.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby={headingId} className="similar-jobs">
      <header className="similar-jobs-header">
        <span className="section-kicker">{kicker}</span>
        <h2 id={headingId}>{heading}</h2>
        {description ? (
          <p className="similar-jobs-description">{description}</p>
        ) : null}
      </header>

      <ul className="similar-jobs-grid">
        {jobs.map((job) => (
          <li key={job.id}>
            <SimilarJobCard job={job} now={now} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SimilarJobCard({ job, now }: { job: Job; now: Date }) {
  const workplace = getJobWorkplace(job);
  const shownSalary = formatShownSalary(job);
  const postedKnown = isPostedDateKnown(job);
  const postedLabel = getCardPostedLabel(job, now);
  const chips = selectCardChips(job.tools, job.platforms);
  const sourceLabels = cardSourceLabels(job.source, job.attributionLabel);

  return (
    <article className="similar-job-card">
      <div className="similar-job-top">
        <span className="similar-job-pills">
          {workplace !== "Unknown" ? (
            <span className="workplace">{workplace}</span>
          ) : (
            <span className="similar-job-role-family">{job.roleFamily}</span>
          )}
          {sourceLabels.badge ? (
            <span className="source-pill">{sourceLabels.badge}</span>
          ) : null}
          {sourceLabels.detail ? (
            <span className="attribution-label" title={sourceLabels.detail}>
              {sourceLabels.detail}
            </span>
          ) : null}
        </span>
        {postedKnown ? (
          <time
            className="similar-job-posted"
            dateTime={job.postedAt}
            title={formatPostedDate(job.postedAt)}
          >
            <Clock3 size={14} aria-hidden="true" />
            {postedLabel}
          </time>
        ) : (
          <span className="similar-job-posted">{postedLabel}</span>
        )}
      </div>

      <h3>
        <Link className="similar-job-title-link" href={getJobPath(job.id)}>
          {job.title}
        </Link>
      </h3>

      <p className="similar-job-company">{job.company}</p>

      <ul aria-label="Role summary" className="similar-job-facts">
        <li className="similar-job-location" title={job.location}>
          <MapPin size={14} aria-hidden="true" />
          <span>{job.location}</span>
        </li>
        {shownSalary ? (
          <li className="similar-job-salary">{shownSalary}</li>
        ) : null}
      </ul>

      {chips.tools.length > 0 || chips.platforms.length > 0 ? (
        <ul aria-label="Key tools and platforms" className="tool-chips similar-job-chips">
          {chips.tools.map((tool) => (
            <li
              aria-label={`Tool: ${getEndpointToolLabel(tool)}`}
              className="tool-chip tool-chip--tool"
              key={`tool-${tool}`}
            >
              {getEndpointToolLabel(tool)}
            </li>
          ))}
          {chips.platforms.map((platform) => (
            <li
              aria-label={`Platform: ${platform}`}
              className="tool-chip tool-chip--platform"
              key={`platform-${platform}`}
            >
              {platform}
            </li>
          ))}
          {chips.hiddenCount > 0 ? (
            <li
              aria-label={`${chips.hiddenCount} additional ${chips.hiddenCount === 1 ? "technology" : "technologies"}`}
              className="tool-chip tool-chip--more"
            >
              +{chips.hiddenCount} more
            </li>
          ) : null}
        </ul>
      ) : null}
    </article>
  );
}

function selectCardChips(
  tools: readonly EndpointTool[],
  platforms: readonly Platform[]
) {
  const orderedTools = [...tools].sort((left, right) => {
    const leftCore = coreEndpointTools.has(left) ? 1 : 0;
    const rightCore = coreEndpointTools.has(right) ? 1 : 0;
    return rightCore - leftCore;
  });

  const reservedPlatformSlots = platforms.length > 0 ? Math.min(2, platforms.length) : 0;
  const maxTools = Math.max(2, cardChipLimit - reservedPlatformSlots);
  const visibleTools = orderedTools.slice(0, Math.min(orderedTools.length, maxTools));
  const remainingSlots = Math.max(0, cardChipLimit - visibleTools.length);
  const visiblePlatforms = platforms.slice(0, remainingSlots);
  const leftoverSlots = Math.max(0, cardChipLimit - visibleTools.length - visiblePlatforms.length);

  if (leftoverSlots > 0 && visibleTools.length < orderedTools.length) {
    visibleTools.push(
      ...orderedTools.slice(visibleTools.length, visibleTools.length + leftoverSlots)
    );
  }

  const hiddenCount =
    tools.length + platforms.length - visibleTools.length - visiblePlatforms.length;

  return {
    hiddenCount,
    platforms: visiblePlatforms,
    tools: visibleTools
  };
}
