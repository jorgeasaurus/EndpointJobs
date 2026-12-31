import { Clock3 } from "lucide-react";

import { formatPostedDate, formatRelativePosted } from "@/lib/jobs";
import { cardSourceLabels } from "@/lib/listing-copy";
import type { Job } from "@/types/job";

/** The provider, or its attribution when that says more. */
export function SourceLabels({ job }: { job: Pick<Job, "source" | "attributionLabel"> }) {
  const { badge, detail } = cardSourceLabels(job.source, job.attributionLabel);
  return (
    <>
      {badge ? <span className="source-pill">{badge}</span> : null}
      {detail ? <span className="attribution-label" title={detail}>{detail}</span> : null}
    </>
  );
}

export function PostedDate({
  className,
  iconSize,
  job,
  now
}: {
  className: string;
  iconSize: number;
  job: Parameters<typeof formatRelativePosted>[0];
  now?: Date;
}) {
  const label = formatRelativePosted(job, now);
  if (!label) return <span className={className}>Date unknown</span>;
  return (
    <time className={className} dateTime={job.postedAt} title={formatPostedDate(job.postedAt)}>
      <Clock3 size={iconSize} aria-hidden="true" />
      {label}
    </time>
  );
}
