import type { CSSProperties } from "react";

import { ExternalLink, ListTree, Scale, X } from "lucide-react";

import { ApplyLink } from "@/components/apply-link";
import { ScrollRegion } from "@/components/scroll-region";
import type { BoardListing } from "@/lib/board-page";
import { formatPostedDate, getFreshnessLabel } from "@/lib/jobs";
import { getJobWorkplace } from "@/lib/workplace";

const comparisonRows: { label: string; read: (job: BoardListing) => string }[] = [
  { label: "Employer", read: (job) => job.company },
  { label: "Salary", read: (job) => job.salary?.label ?? "Not shown" },
  { label: "Location", read: (job) => job.location },
  { label: "Workplace", read: getJobWorkplace },
  { label: "Seniority", read: (job) => job.seniority },
  { label: "Tools", read: (job) => [...job.platforms, ...job.tools].join(", ") || "Not specified" },
  { label: "Match signals", read: (job) => job.matchReasons.join(", ") },
  { label: "Freshness", read: (job) => `${getFreshnessLabel(job.postedAt)} · ${formatPostedDate(job.postedAt)}` }
];

type JobComparisonProps = {
  jobs: readonly BoardListing[];
  onClear: () => void;
  onRemove: (jobId: string) => void;
};

export function JobComparison({ jobs, onClear, onRemove }: JobComparisonProps) {
  if (jobs.length === 0) return null;

  if (jobs.length === 1) {
    return (
      <aside className="comparison-prompt" aria-live="polite">
        <Scale size={20} aria-hidden="true" />
        <div>
          <strong>1 role selected</strong>
          <span>Select one more role to compare.</span>
        </div>
        <button type="button" onClick={onClear}>Clear</button>
      </aside>
    );
  }

  return (
    <section className="comparison-panel" id="job-comparison" aria-labelledby="comparison-title">
      <div className="comparison-heading">
        <div>
          <p id="comparison-title">Compare {jobs.length} roles</p>
        </div>
        <button className="comparison-clear" type="button" onClick={onClear}>
          Clear comparison
        </button>
      </div>

      <ScrollRegion label="Scrollable job comparison" className="comparison-scroll">
        <ComparisonTable jobs={jobs} onRemove={onRemove} />
      </ScrollRegion>
    </section>
  );
}

function ComparisonTable({ jobs, onRemove }: Pick<JobComparisonProps, "jobs" | "onRemove">) {
  const style: CSSProperties & { "--comparison-columns": number } = { "--comparison-columns": jobs.length };

  return (
    <table aria-label="Job comparison" className="comparison-grid" style={style}>
      <thead>
        <tr>
          <th className="comparison-label comparison-categories" scope="col">
            <span>
              <ListTree size={20} aria-hidden="true" />
              Categories
            </span>
          </th>
          {jobs.map((job, index) => (
            <th className="comparison-job-heading" key={job.id} scope="col">
              <span className="comparison-record-index" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <button
                aria-label={`Remove ${job.title} at ${job.company} from comparison`}
                className="comparison-remove"
                type="button"
                onClick={() => onRemove(job.id)}
              >
                <X size={16} aria-hidden="true" />
              </button>
              <strong>{job.title}</strong>
              <span>{job.company}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {comparisonRows.map(({ label, read }) => (
          <tr key={label}>
            <th className="comparison-label" scope="row">{label}</th>
            {jobs.map((job) => <td className="comparison-value" key={job.id}>{read(job)}</td>)}
          </tr>
        ))}
        <tr>
          <th className="comparison-label" scope="row">Apply</th>
          {jobs.map((job) => <ApplyCell job={job} key={job.id} />)}
        </tr>
      </tbody>
    </table>
  );
}

function ApplyCell({ job }: { job: BoardListing }) {
  return (
    <td className="comparison-value">
      {job.applyUrl ? (
        <ApplyLink href={job.applyUrl} placement="comparison">
          Open role
          <ExternalLink size={14} aria-hidden="true" />
        </ApplyLink>
      ) : (
        "Unavailable"
      )}
    </td>
  );
}
