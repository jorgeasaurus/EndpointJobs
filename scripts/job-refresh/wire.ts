import { z } from "zod";

import { cleanText, parseDateLike, parseStrictIsoDate, toArray } from "./shared";

// Provider payloads are untrusted and inconsistent. An optional field that is missing or has the
// wrong type reads as undefined; only the fields marked "required" can reject a row.

// Zod rejects a missing `unknown` key, so anything optional has to say so.
const anything = z.unknown().optional();

export const text = z.union([z.string(), z.number().transform(String)]).optional().catch(undefined);
/** Required. A source's own ID, of the type it was sent as. Zero is a placeholder, not an ID. */
export const nativeId = z.union([z.string().min(1), z.number().refine(Boolean)]);
/** Required. */
export const required = nativeId.transform(String);

/** Display text with entities decoded and whitespace collapsed; empty when absent. */
export const clean = anything.transform(cleanText);
/** Required. */
export const requiredClean = required.transform(cleanText);

export const amount = z.number().optional().catch(undefined);
export const positive = z.number().positive().optional().catch(undefined);

export const flag = anything.transform(Boolean);
/** A more-pages flag. Only a literal true may spend another request. */
export const isTrue = anything.transform((value) => value === true);
/** Required. Any truthy value. */
export const present = z.unknown().refine(Boolean);

/** Date text or epoch milliseconds, unread, so that an unreadable date can still hide a fallback field. */
export const rawDate = z.union([z.string(), z.number()]).optional().catch(undefined);
export const date = rawDate.transform(parseDateLike);

/** Required. */
export const strictDate = z.string({ error: "invalid posting date" })
  .transform(parseStrictIsoDate)
  .pipe(z.string({ error: "invalid posting date" }));

/** Blank means no deadline, and any other unreadable value rejects. A date without a time includes that whole day. */
export const strictClosingDate = z.string({ error: "invalid closing date" }).nullish().transform((raw, context) => {
  const value = raw?.trim();
  if (!value) return undefined;
  const instant = parseStrictIsoDate(value);
  if (!instant) {
    context.addIssue("invalid closing date");
    return z.NEVER;
  }
  return value.includes("T") ? instant : new Date(Date.parse(instant) + 86_400_000 - 1).toISOString();
});

/** Required. An array whose malformed rows are dropped. */
export function rows<Schema extends z.ZodType>(schema: Schema) {
  return z.array(z.unknown()).transform((items) => items.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }));
}

/** Like `rows`, but a missing or malformed array reads as empty. */
export function lenientList<Schema extends z.ZodType>(schema: Schema) {
  return z.array(z.unknown()).catch([]).pipe(rows(schema));
}

/** Like `rows`, for sources that collapse a one-item list to the bare item. */
export function oneOrMany<Schema extends z.ZodType>(schema: Schema) {
  return anything.transform((value) => toArray(value)).pipe(rows(schema));
}

export const texts = lenientList(required);
export const names = lenientList(z.object({ name: required }).transform(({ name }) => name));

/** An object. Anything else in its place, a list included, reads as every field being absent. */
export function nested<Shape extends z.ZodRawShape>(shape: Shape) {
  return anything
    .transform((value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {})
    .pipe(z.object(shape));
}
