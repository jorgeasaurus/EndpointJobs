import type { Job } from "../types/job";

type RequisitionUrls = Pick<Job, "applyUrl" | "sourceUrl">;

/** Tenant and requisition ID from a Workday posting URL, or undefined when either is unknown. */
export function workdayRequisitionKey(job: RequisitionUrls) {
  return (job.applyUrl && parseRequisitionUrl(job.applyUrl)) || parseRequisitionUrl(job.sourceUrl);
}

function parseRequisitionUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  const host = url.hostname.toLowerCase();
  if (!host.endsWith(".myworkdayjobs.com")) return undefined;

  // Paths look like /Site/job/Location/Title_REQ-ID, optionally followed by /apply.
  const segments = url.pathname.split("/").filter(Boolean);
  const applyIndex = segments.findIndex((segment) => segment.toLowerCase() === "apply");
  const slug = (applyIndex === -1 ? segments : segments.slice(0, applyIndex)).at(-1) ?? "";
  const separator = slug.lastIndexOf("_");
  const reported = separator === -1 ? "" : slug.slice(separator + 1).toLowerCase();
  if (!/\d/.test(reported)) return undefined;

  // Workday adds -1, -2 when one requisition is posted more than once.
  const base = reported.replace(/-\d{1,2}$/, "");
  return `${host.split(".")[0]}|${/\d/.test(base) ? base : reported}`;
}

/**
 * Duplicate keys that keep known, different Workday requisitions apart. A
 * listing without a requisition ID, such as an aggregator copy, joins the first
 * known requisition with its key, so it doesn't add another opening.
 */
export function requisitionKeys<T extends RequisitionUrls>(
  jobs: readonly T[],
  keyOf: (job: T) => string
) {
  const entries = jobs.map((job) => ({ key: keyOf(job), requisition: workdayRequisitionKey(job) }));
  const firstRequisitions = new Map<string, string>();
  for (const { key, requisition } of entries) {
    if (requisition && !firstRequisitions.has(key)) firstRequisitions.set(key, requisition);
  }
  return entries.map(({ key, requisition }) =>
    `${key}|${requisition ?? firstRequisitions.get(key) ?? ""}`);
}
