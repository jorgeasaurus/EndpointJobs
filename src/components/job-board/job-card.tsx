"use client";

import { BriefcaseBusiness, ExternalLink, GitCompareArrows, MapPin } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";

import { getJobPath } from "@/app/site-metadata";
import { ApplyLink } from "@/components/apply-link";
import { PostedDate, SourceLabels } from "@/components/job-labels";
import { SaveButton } from "@/components/save-button";
import type { BoardListing } from "@/lib/board-page";
import { salaryLabelWithCurrency } from "@/lib/currency";
import { presentSalary } from "@/lib/job-trust";
import { isBoilerplateListingText, presentSummary } from "@/lib/listing-copy";
import { getJobWorkplace } from "@/lib/workplace";

import { ToolChips } from "./tool-chips";
import { VisaSponsorship } from "./visa-sponsorship";

const cardToolLimit = 4;

type JobCardProps = {
  compareDisabled: boolean;
  isCompared: boolean;
  isSaved?: boolean;
  isViewed?: boolean;
  job: BoardListing;
  onToggleComparison: (job: BoardListing) => void;
  onToggleSaved?: (job: BoardListing) => void;
  query: string;
};

export function JobCard(props: JobCardProps) {
  const { isViewed, job, query } = props;
  const salary = presentSalary(job);
  const salaryLabel = salary && salaryLabelWithCurrency(salary);
  const summary = isBoilerplateListingText(job.summary) ? "" : presentSummary(job.summary);

  return (
    <article className="job-card" id={`job-${job.id}`}>
      <div className="job-card-top">
        <span className="job-card-pills">
          <SourceLabels job={job} />
          {isViewed ? <span className="viewed-pill">Viewed</span> : null}
          {job.language ? <span className="language-pill">{job.language}</span> : null}
        </span>
        <PostedDate className="posted-pill" iconSize={15} job={job} />
      </div>

      <div className="job-main">
        <h2>
          <Link className="job-title-link" href={getJobPath(job.id)}>
            <HighlightedText query={query} text={job.title} />
          </Link>
        </h2>
        <div className="job-facts">
          <p className="company-line">
            <BriefcaseBusiness size={16} aria-hidden="true" />
            <HighlightedText query={query} text={job.company} />
          </p>
          {salary ? (
            <span aria-label={`Salary ${salaryLabel}`} className="salary-pill" role="group">
              {salaryLabel}
            </span>
          ) : null}
          <span className="workplace">{getJobWorkplace(job)}</span>
        </div>
      </div>

      {summary ? (
        <p className="summary">
          <HighlightedText query={query} text={summary} />
        </p>
      ) : null}

      <VisaSponsorship sponsorship={job.visaSponsorship} />

      <div className="metadata-row">
        <span className="metadata-location" title={job.location}>
          <MapPin size={15} aria-hidden="true" />
          <span className="metadata-location-text">{job.location}</span>
        </span>
        <span>{job.roleFamily}</span>
        <span>{job.seniority}</span>
        <span>{job.employmentType}</span>
        <ToolChips platforms={[]} tools={job.tools} limit={cardToolLimit} />
      </div>

      <JobCardActions {...props} />
    </article>
  );
}

function JobCardActions({
  compareDisabled,
  isCompared,
  isSaved = false,
  job,
  onToggleComparison,
  onToggleSaved
}: JobCardProps) {
  return (
    <div className="job-actions">
      <button
        aria-pressed={isCompared}
        className={`action-button compare-button${isCompared ? " is-active" : ""}`}
        disabled={compareDisabled}
        type="button"
        onClick={() => onToggleComparison(job)}
      >
        <GitCompareArrows size={16} aria-hidden="true" />
        {isCompared ? "Selected" : "Compare"}
      </button>
      {onToggleSaved ? <SaveButton isSaved={isSaved} onClick={() => onToggleSaved(job)} /> : null}
      {job.applyUrl ? (
        <ApplyLink className="apply-link" href={job.applyUrl} placement="board">
          Apply
          <ExternalLink size={16} aria-hidden="true" />
        </ApplyLink>
      ) : (
        <span className="apply-link is-disabled">
          Seed listing
          <BriefcaseBusiness size={16} aria-hidden="true" />
        </span>
      )}
    </div>
  );
}

function HighlightedText({ query, text }: { query: string; text: string }) {
  const phrase = query.trim();
  if (phrase.length < 2) return text;

  // The capture group keeps each match in the split result.
  const pattern = new RegExp(`(${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig");
  return text.split(pattern).map((part, index) =>
    part.toLowerCase() === phrase.toLowerCase()
      ? <mark className="search-hit" key={index}>{part}</mark>
      : <Fragment key={index}>{part}</Fragment>
  );
}
