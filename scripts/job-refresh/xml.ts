import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

import { request } from "./http";
import { getString } from "./shared";

const parser = new XMLParser({ ignoreAttributes: false });

// An element with attributes or children parses to an object, so its text sits under a key.
function readText(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.map(readText).filter(Boolean).join("; ") || undefined;
  if (value === null || typeof value !== "object") return getString(value);
  return "#text" in value ? readText(value["#text"]) : undefined;
}

/** The text of an element, whether or not it is repeated or has attributes. */
export const xmlText = z.unknown().optional().transform(readText);

export async function fetchXml<Schema extends z.ZodType>(
  label: string,
  url: string,
  schema: Schema,
  headers: Record<string, string>
): Promise<z.output<Schema>> {
  const response = await request(label, url, { headers });
  const parsed = schema.safeParse(parser.parse(await response.text()));
  if (parsed.success) return parsed.data;
  throw new Error(`${label} response did not contain a feed`);
}
