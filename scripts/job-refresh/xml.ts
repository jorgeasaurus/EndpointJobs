import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

import { request } from "./http";
import { getString } from "./shared";

const parser = new XMLParser({ ignoreAttributes: false });

// An element with attributes or children parses to an object, so its text sits under a key.
function readText(value: unknown, keys: string[]): string | undefined {
  if (Array.isArray(value)) return value.map((item) => readText(item, keys)).filter(Boolean).join("; ") || undefined;
  if (value === null || typeof value !== "object") return getString(value);
  const fields = new Map<string, unknown>(Object.entries(value));
  return keys.map((key) => readText(fields.get(key), keys)).find((text) => text !== undefined);
}

/** The text of an element, whether or not it is repeated or has attributes. */
export const xmlText = z.unknown().optional().transform((value) => readText(value, ["#text"]));
/** Like `xmlText`, but an element without text, such as an Atom link, reads as its address. */
export const xmlTextOrAddress = z.unknown().optional()
  .transform((value) => readText(value, ["#text", "href", "@_href", "url", "@_url"]));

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
