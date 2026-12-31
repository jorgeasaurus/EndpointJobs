import { z } from "zod";

import { cleanText, toArray } from "./shared";
import { required, rows } from "./wire";

/** Display text with entities decoded and whitespace collapsed; empty when absent. */
export const clean = z.unknown().optional().transform(cleanText);
export const requiredClean = required.transform(cleanText);
export const positive = z.number().positive().optional().catch(undefined);

/** Sources that collapse a one-item list to the bare item. */
export function oneOrMany<Schema extends z.ZodType>(schema: Schema) {
  return z.unknown().optional().transform((value) => toArray(value)).pipe(rows(schema));
}
