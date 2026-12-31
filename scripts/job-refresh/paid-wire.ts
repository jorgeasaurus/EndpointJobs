import { z } from "zod";

import { nested } from "./wire";

/** A date as text. An epoch of zero or out of range stays present, as "", so that it still hides a fallback field. */
export const dateText = z.union([z.string(), z.number().transform(epochToIso)]).optional().catch(undefined);

function epochToIso(milliseconds: number) {
  const date = new Date(milliseconds || NaN);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

/** Like `nested`, but a list in place of the object reads as absent. `nested` rejects the row, which can end paging. */
export function nestedOrList<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.unknown().optional().transform((value) => Array.isArray(value) ? {} : value).pipe(nested(shape));
}
