import { MapPin } from "lucide-react";
import Link from "next/link";

import { getJobPath } from "@/app/site-metadata";
import { formatShownSalary } from "@/lib/shown-salary";
import { coreEndpointTools } from "@/lib/similar-jobs";
import { getJobWorkplace } from "@/lib/workplace";
import type { Job } from "@/types/job";

import { EndpointToolChips, HiddenChips, PlatformChips } from "./job-board/tool-chips";
import { PostedDate, SourceLabels } from "./job-labels";

const cardChipLimit = 4;
const reservedPlatformChips = 2;

export function SimilarJobs({
  description,
  heading,
  headingId = "similar-jobs-heading",
  jobs,
  kicker,
  now
}: {
  description?: string;
  heading: string;
  headingId?: string;
  jobs: readonly Job[];
  kicker: string;
  now?: Date;
}) {
  if (jobs.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className="similar-jobs">
      <header className="similar-jobs-header">
        <span className="section-kicker">{kicker}</span>
        <h2 id={headingId}>{heading}</h2>
        {description ? <p className="similar-jobs-description">{description}</p> : null}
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

function SimilarJobCard({ job, now }: { job: Job; now?: Date }) {
  const workplace = getJobWorkplace(job);
  const shownSalary = formatShownSalary(job);

  return (
    <article className="similar-job-card">
      <div className="similar-job-top">
        <span className="similar-job-pills">
          {workplace === "Unknown" ? (
            <span className="similar-job-role-family">{job.roleFamily}</span>
          ) : (
            <span className="workplace">{workplace}</span>
          )}
          <SourceLabels job={job} />
        </span>
        <PostedDate className="similar-job-posted" iconSize={14} job={job} now={now} />
      </div>

      <h3>
        <Link className="similar-job-title-link" href={getJobPath(job.id)}>{job.title}</Link>
      </h3>

      <p className="similar-job-company">{job.company}</p>

      <ul aria-label="Role summary" className="similar-job-facts">
        <li className="similar-job-location" title={job.location}>
          <MapPin size={14} aria-hidden="true" />
          <span>{job.location}</span>
        </li>
        {shownSalary ? <li className="similar-job-salary">{shownSalary}</li> : null}
      </ul>

      <SimilarJobChips job={job} />
    </article>
  );
}

/** Core endpoint tools first, with room kept for the job's platforms. */
function SimilarJobChips({ job }: { job: Job }) {
  const total = job.tools.length + job.platforms.length;
  if (total === 0) return null;

  const isCore = (tool: Job["tools"][number]) => Number(coreEndpointTools.has(tool));
  const tools = [...job.tools]
    .sort((left, right) => isCore(right) - isCore(left))
    .slice(0, cardChipLimit - Math.min(reservedPlatformChips, job.platforms.length));
  const platforms = job.platforms.slice(0, cardChipLimit - tools.length);

  return (
    <ul aria-label="Key tools and platforms" className="tool-chips similar-job-chips">
      <EndpointToolChips tools={tools} />
      <PlatformChips platforms={platforms} />
      <HiddenChips count={total - tools.length - platforms.length} />
    </ul>
  );
}
