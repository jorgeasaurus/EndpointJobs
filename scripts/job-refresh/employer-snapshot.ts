import { z } from "zod";

import type { Job } from "../../src/types/job";
import { addDays, getJobStaleDays, parseStrictIsoDate, toEndpointJob, type JobCandidate } from "./shared";

/** Milliseconds left before a deadline. A snapshot that runs past its deadline is rejected. */
export function timeLeft(deadline: number) {
  const milliseconds = deadline - Date.now();
  if (milliseconds <= 0) throw new Error("Exceeded the provider deadline");
  return milliseconds;
}

export function parseResponse<Schema extends z.ZodType>(
  label: string,
  schema: Schema,
  json: unknown
): z.output<Schema> {
  const parsed = schema.safeParse(json);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  throw new TypeError(`${label} response was malformed at ${issue?.path.join(".") || "root"}: ${issue?.message}`);
}

export const publicationDate = z.string("invalid posting date")
  .transform(parseStrictIsoDate)
  .pipe(z.string("invalid posting date"));

/** Blank means no deadline. A date without a time includes the employer's full closing day. */
export const closingDate = z.string("invalid closing date").nullish().transform((raw, context) => {
  const value = raw?.trim();
  if (!value) return undefined;
  const instant = parseStrictIsoDate(value);
  if (!instant) {
    context.addIssue("invalid closing date");
    return z.NEVER;
  }
  return value.includes("T") ? instant : new Date(Date.parse(instant) + 86_400_000 - 1).toISOString();
});

/** A job that is current until its closing date, or for the stale period after `freshFrom` if that ends first. */
export function toEmployerJob(candidate: JobCandidate, freshFrom: Date, closesAt: string | undefined): Job | null {
  const periodEnd = addDays(freshFrom, getJobStaleDays()).toISOString();
  const staleAfter = closesAt && closesAt < periodEnd ? closesAt : periodEnd;
  const job = toEndpointJob(candidate);
  return job && staleAfter > job.fetchedAt ? { ...job, staleAfter, expiresAt: closesAt ?? staleAfter } : null;
}
