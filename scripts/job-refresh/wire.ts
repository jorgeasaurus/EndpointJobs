import { z } from "zod";

// Provider payloads are untrusted and inconsistent. Optional fields read as undefined
// when they are missing or the wrong type; only `required` fields can reject a row.
export const text = z.union([z.string(), z.number().transform(String)]).optional().catch(undefined);
/** A source's own ID, of the type it was sent as. Zero is a placeholder, not an ID. */
export const nativeId = z.union([z.string().min(1), z.number().refine(Boolean)]);
export const required = nativeId.transform(String);
export const amount = z.number().optional().catch(undefined);
// Zod rejects a missing `unknown` key, so anything optional has to say so.
const anything = z.unknown().optional();
export const flag = anything.transform(Boolean);
export const texts = lenientList(required);
export const names = lenientList(z.object({ name: required }).transform(({ name }) => name));

/** A required array whose malformed rows are dropped. */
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

/** A nested object whose absence reads as every field being absent. */
export function nested<Shape extends z.ZodRawShape>(shape: Shape) {
  return anything
    .transform((value) => value !== null && typeof value === "object" ? value : {})
    .pipe(z.object(shape));
}
