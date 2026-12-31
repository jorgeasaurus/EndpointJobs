import type { SupabaseClient } from "@supabase/supabase-js";

import { decodePreferences, preferenceSchemaVersion, type SavedPreferences } from "./preferences";
import { isRecord } from "./records";

/** Supabase answers `data: null` with every error, so a failed read is an empty one. */
type Result = PromiseLike<{ data: unknown }>;

/** One user's rows: awaited directly, as a single row, or ordered. */
type UserRowsQuery = {
  eq: (column: string, value: string) => Result & {
    maybeSingle: () => Result;
    order: (column: string, options: { ascending: boolean }) => Result;
  };
};

/** Reads only; account writes go through the `/api/account/*` routes (see `requests.ts`). */
export type AccountClient = {
  from: (table: string) => {
    select: (columns: string) => UserRowsQuery;
  };
};

/** The query builder's own generics are too deep for TypeScript to match against `AccountClient`. */
export function accountClient(supabase: SupabaseClient): AccountClient {
  return {
    from: (table) => ({
      select: (columns) => ({ eq: (column, value) => supabase.from(table).select(columns).eq(column, value) })
    })
  };
}

export async function readPreferences(client: AccountClient, userId: string): Promise<SavedPreferences | null> {
  const { data } = await client
    .from("user_preferences")
    .select("filters, schema_version")
    .eq("user_id", userId)
    .maybeSingle();
  if (!isRecord(data)) return null;
  const { filters, schema_version: version = preferenceSchemaVersion } = data;
  return version === preferenceSchemaVersion ? decodePreferences(filters) : null;
}

export async function listViewedIds(client: AccountClient, userId: string) {
  const { data } = await client.from("job_views").select("job_id").eq("user_id", userId);
  return jobIdsFromRows(data);
}

export function jobIdsFromRows(data: unknown) {
  return jobRows(data).map(({ jobId }) => jobId);
}

export async function listSavedJobs(client: AccountClient, userId: string) {
  const { data } = await client
    .from("saved_jobs")
    .select("job_id, job_snapshot, saved_at")
    .eq("user_id", userId)
    .order("saved_at", { ascending: false });
  return jobRows(data).map(({ jobId, row }) => {
    const { title, company, location, sourceUrl } = isRecord(row.job_snapshot) ? row.job_snapshot : {};
    return {
      jobId,
      snapshot: {
        title: textOr(title, jobId),
        company: textOr(company, ""),
        location: textOr(location, ""),
        sourceUrl: textOr(sourceUrl, "")
      }
    };
  });
}

export async function listSavedIds(client: AccountClient, userId: string) {
  const saved = await listSavedJobs(client, userId);
  return saved.map((job) => job.jobId);
}

function jobRows(data: unknown) {
  if (!Array.isArray(data)) return [];
  return data.filter(isRecord).flatMap((row) => typeof row.job_id === "string" ? [{ jobId: row.job_id, row }] : []);
}

function textOr(value: unknown, fallback: string) {
  return typeof value === "string" ? value : fallback;
}
