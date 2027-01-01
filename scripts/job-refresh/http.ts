import type { z } from "zod";

import { cleanText, summarize } from "./shared";

export class HttpError extends Error {
  constructor(label: string, readonly status: number, statusText: string, detail: string) {
    super(`${label} request failed: ${status} ${statusText}${detail && ` - ${detail}`}`);
    this.name = "HttpError";
  }
}

export async function request(label: string, url: string | URL, init: RequestInit = {}) {
  const response = await fetch(String(url), {
    ...init,
    headers: {
      accept: "application/json",
      "user-agent": "EndpointJobs/1.0 (+https://github.com/jorgeasaurus/EndpointJobs)",
      ...init.headers
    }
  });
  if (response.ok) return response;
  throw new HttpError(label, response.status, response.statusText, summarize(cleanText(await response.text())));
}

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

export async function fetchJson<Schema extends z.ZodType>(
  label: string,
  url: string | URL,
  schema: Schema,
  init?: RequestInit
): Promise<z.output<Schema>> {
  return parseResponse(label, schema, await (await request(label, url, init)).json());
}

/** Resolves relative paths and sets the defined query parameters. */
export function buildUrl(base: string, params: Record<string, string | number | undefined> = {}, path = "") {
  const url = new URL(path ? `${base.replace(/\/+$/, "")}/${path}` : base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  return url.toString();
}
