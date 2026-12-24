"use client";

import Link from "next/link";
import { Fragment } from "react";

import { getJobPath } from "@/app/site-metadata";
import {
  BriefcaseBusiness,
  Clock3,
  ExternalLink,
  GitCompareArrows,
  MapPin
} from "lucide-react";

import { salaryLabelWithCurrency } from "@/lib/currency";
import { cardSourceLabels, isBoilerplateListingText, presentSummary } from "@/lib/listing-copy";
import { formatPostedDate, getCardPostedLabel } from "@/lib/jobs";
import { getJobWorkplace } from "@/lib/workplace";
import type { BoardListing } from "@/lib/board-page";
import { presentSalary } from "@/lib/job-trust";

import { ToolChips } from "./tool-chips";
import { VisaSponsorship } from "./visa-sponsorship";

const cardToolLimit = 4;

export function JobCard({
  compareDisabled,
  isCompared,
  isSaved = false,
  isViewed = false,
  job,
  onToggleComparison,
  onToggleSaved,
  query
}: {
  compareDisabled: boolean;
  isCompared: boolean;
  isSaved?: boolean;
  isViewed?: boolean;
  job: BoardListing;
  onToggleComparison: (job: BoardListing) => void;
  onToggleSaved?: (job: BoardListing) => void;
  query: string;
}) {
  const presentation = presentJobCard(job);
  const salary = presentSalary(job);
  const salaryLabel = salary ? salaryLabelWithCurrency(salary) : "";

  return (
    <article className="job-card" id={`job-${job.id}`}>
      <div className="job-card-top">
        <span className="job-card-pills">
          {presentation.sourceLabels.badge ? <span className="source-pill">{presentation.sourceLabels.badge}</span> : null}
          {presentation.sourceLabels.detail ? (
            <span className="attribution-label" title={presentation.sourceLabels.detail}>
              {presentation.sourceLabels.detail}
            </span>
          ) : null}
          {isViewed ? <span className="viewed-pill">Viewed</span> : null}
          {presentation.language ? <span className="language-pill">{presentation.language}</span> : null}
        </span>
        {presentation.postedKnown ? (
          <time className="posted-pill" dateTime={job.postedAt} title={formatPostedDate(job.postedAt)}>
            <Clock3 size={15} aria-hidden="true" />
            {presentation.postedLabel}
          </time>
        ) : (
          <span className="posted-pill">{presentation.postedLabel}</span>
        )}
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

      {presentation.displaySummary ? (
        <p className="summary">
          <HighlightedText query={query} text={presentation.displaySummary} />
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

      <JobCardActions
        compareDisabled={compareDisabled}
        isCompared={isCompared}
        isSaved={isSaved}
        job={job}
        onToggleComparison={onToggleComparison}
        onToggleSaved={onToggleSaved}
      />
    </article>
  );
}

function JobCardActions({
  compareDisabled,
  isCompared,
  isSaved,
  job,
  onToggleComparison,
  onToggleSaved
}: {
  compareDisabled: boolean;
  isCompared: boolean;
  isSaved: boolean;
  job: BoardListing;
  onToggleComparison: (job: BoardListing) => void;
  onToggleSaved?: (job: BoardListing) => void;
}) {
  return (
    <div className="job-actions">
      <button
        aria-pressed={isCompared ? "true" : "false"}
        className={`action-button compare-button${isCompared ? " is-active" : ""}`}
        disabled={compareDisabled}
        type="button"
        onClick={() => onToggleComparison(job)}
      >
        <GitCompareArrows size={16} aria-hidden="true" />
        {isCompared ? "Selected" : "Compare"}
      </button>
      {onToggleSaved ? (
        <button
          aria-pressed={isSaved ? "true" : "false"}
          className={`action-button save-button${isSaved ? " is-active" : ""}`}
          type="button"
          onClick={() => onToggleSaved(job)}
        >
          {isSaved ? "Saved" : "Save"}
        </button>
      ) : null}
      {job.applyUrl ? (
        <a
          className="apply-link"
          href={job.applyUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          Apply
          <ExternalLink size={16} aria-hidden="true" />
        </a>
      ) : (
        <span className="apply-link is-disabled">
          Seed listing
          <BriefcaseBusiness size={16} aria-hidden="true" />
        </span>
      )}
    </div>
  );
}

type HighlightPart = {
  isMatch: boolean;
  text: string;
};

function presentJobCard(job: BoardListing) {
  const postedLabel = getCardPostedLabel(job);

  return {
    displaySummary: isBoilerplateListingText(job.summary) ? "" : presentSummary(job.summary),
    language: job.language,
    postedKnown: postedLabel !== "Date unknown",
    postedLabel,
    sourceLabels: cardSourceLabels(job.source, job.attributionLabel)
  };
}

function HighlightedText({ query, text }: { query: string; text: string }) {
  return getHighlightParts(text, query).map((part, index) =>
    part.isMatch ? (
      <mark className="search-hit" key={part.text + index}>
        {part.text}
      </mark>
    ) : (
      <Fragment key={part.text + index}>{part.text}</Fragment>
    )
  );
}

function getHighlightParts(text: string, query: string): HighlightPart[] {
  const normalizedQuery = query.trim();

  if (normalizedQuery.length < 2) {
    return [{ isMatch: false, text }];
  }

  const pattern = new RegExp(`(${escapeRegExp(normalizedQuery)})`, "ig");
  const parts = text.split(pattern);

  const highlightedParts: HighlightPart[] = [];

  for (const part of parts) {
    if (!part) continue;

    highlightedParts.push({
      isMatch: part.toLowerCase() === normalizedQuery.toLowerCase(),
      text: part
    });
  }

  return highlightedParts;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
