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
 * Role keys that keep known, different Workday requisitions apart. A listing
 * without a requisition ID, such as an aggregator copy, joins the first known
 * requisition for its role, so it neither merges two openings nor adds a third.
 */
export function requisitionRoleKeys<T extends RequisitionUrls>(
  jobs: readonly T[],
  roleKey: (job: T) => string
) {
  const entries = jobs.map((job) => ({ role: roleKey(job), requisition: workdayRequisitionKey(job) }));
  const firstRequisitions = new Map<string, string>();
  for (const { role, requisition } of entries) {
    if (requisition && !firstRequisitions.has(role)) firstRequisitions.set(role, requisition);
  }
  return entries.map(({ role, requisition }) =>
    `${role}|${requisition ?? firstRequisitions.get(role) ?? ""}`);
}
