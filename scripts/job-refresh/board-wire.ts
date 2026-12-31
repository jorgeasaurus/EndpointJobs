import { z } from "zod";

import { cleanText, toArray } from "./shared";
import { nested, required, rows } from "./wire";

/** Display text with entities decoded and whitespace collapsed; empty when absent. */
export const clean = z.unknown().optional().transform(cleanText);
export const requiredClean = required.transform(cleanText);
export const positive = z.number().positive().optional().catch(undefined);

/** Any truthy value. */
export const present = z.unknown().refine(Boolean);
/** A more-pages flag. Only a literal true may spend another request. */
export const isTrue = z.unknown().optional().transform((value) => value === true);

/** Like `nested`, but a list or repeated element where one object belongs also reads as absent. */
export function section<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.unknown().optional().transform((value) => Array.isArray(value) ? {} : value).pipe(nested(shape));
}

/** Sources that collapse a one-item list to the bare item. */
export function oneOrMany<Schema extends z.ZodType>(schema: Schema) {
  return z.unknown().optional().transform((value) => toArray(value)).pipe(rows(schema));
}
