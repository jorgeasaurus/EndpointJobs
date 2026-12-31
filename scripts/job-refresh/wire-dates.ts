import { z } from "zod";

/** A date as text. An epoch of zero or out of range stays present, as "", so that it still hides a fallback field. */
export const dateText = z.union([z.string(), z.number().transform(epochToIso)]).optional().catch(undefined);

function epochToIso(milliseconds: number) {
  const date = new Date(milliseconds || NaN);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}
