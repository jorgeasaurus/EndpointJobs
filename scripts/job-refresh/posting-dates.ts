import { hasAnyAlias, normalizeSearchText } from "./posting-text";

const dayMs = 24 * 60 * 60 * 1000;
const unitMs: Record<string, number> = {
  minute: 60 * 1000,
  hour: 60 * 60 * 1000,
  day: dayMs,
  week: 7 * dayMs,
  month: 30 * dayMs
};

export function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * dayMs);
}

/** Reads date text or epoch milliseconds. */
export function parseDateLike(value: string | number | undefined) {
  const parsed = new Date(value || Number.NaN);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

/**
 * Accepts a calendar date or a timestamp with a zone, so the host's own zone never shifts the result.
 * Years below 100 are placeholders, such as .NET's empty date, 0001-01-01.
 */
export function parseStrictIsoDate(value: string | undefined) {
  const date = value?.trim();
  const calendarDate = /^((?!00)\d{4}-\d{2}-\d{2})(?:$|T.*(?:[Zz]|[+-]\d{2}:\d{2})$)/.exec(date ?? "")?.[1];
  // JavaScript rolls 30 February over to March instead of rejecting it.
  const isRealDay = calendarDate && parseDateLike(`${calendarDate}T00:00:00Z`)?.startsWith(calendarDate);
  return isRealDay ? parseDateLike(date) : undefined;
}

export function parseRelativeAgeDate(value: string | undefined, fetchedAt: Date) {
  const text = normalizeSearchText(value ?? "");
  if (hasAnyAlias(text, ["today", "just posted"])) return fetchedAt.toISOString();
  if (hasAnyAlias(text, ["yesterday"])) return addDays(fetchedAt, -1).toISOString();

  const [, amount, unit = ""] = /(\d+)\+?\s+(minute|hour|day|week|month)s?\s+ago/.exec(text) ?? [];
  const age = Number(amount) * (unitMs[unit] ?? Number.NaN);
  return Number.isNaN(age) ? parseDateLike(value) : new Date(fetchedAt.getTime() - age).toISOString();
}
