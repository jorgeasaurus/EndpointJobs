/**
 * Stands in for `@/lib/account/require-user`: user-1 is signed in unless a
 * test signs out, and every database write the routes make is logged. Also
 * stands in for the published feed and the admin client, so no route leaves the process.
 */
export const writes: { table?: string; op?: string; rpc?: string; values: Record<string, unknown> }[] = [];

let signedIn = true;
let signOut: () => Promise<unknown> = async () => undefined;
const queryErrors = new Map<string, { message: string }>();

export function setSignedIn(value: boolean) {
  signedIn = value;
}

export function setSignOut(value: () => Promise<unknown>) {
  signOut = value;
}

export function setQueryError(table: string, error: { message: string } | null) {
  if (error) queryErrors.set(table, error);
  else queryErrors.delete(table);
}

export function resetQueryErrors() {
  queryErrors.clear();
}

const seedRows: Record<string, unknown> = {
  profiles: { id: "user-1", email: "user@example.com", created_at: "2026-10-27T00:00:00.000Z", privacy_version_accepted: "2026-10-27" },
  user_preferences: { filters: { q: "Intune" }, schema_version: 1, updated_at: "2026-10-27T00:00:00.000Z" },
  saved_jobs: [{ job_id: "job-1", job_snapshot: { title: "Role" }, saved_at: "2026-10-27T00:00:00.000Z" }],
  job_views: [{ job_id: "job-1", first_viewed_at: "2026-10-27T00:00:00.000Z", last_viewed_at: "2026-10-27T00:00:00.000Z", view_count: 2 }]
};

const supabase = {
  auth: { signOut: () => signOut() },
  from: (table: string) => ({
    select: () => {
      const error = queryErrors.get(table) ?? null;
      const result = Promise.resolve({
        data: error ? null : (seedRows[table] ?? []),
        error
      });
      return {
        eq: () => Object.assign(result, { maybeSingle: () => result })
      };
    },
    upsert: async (values: Record<string, unknown>) => {
      writes.push({ table, op: "upsert", values });
      return { error: null };
    },
    delete: () => ({
      eq: (column: string, value: string) => {
        const record = { [column]: value };
        const result = Promise.resolve().then(() => {
          writes.push({ table, op: "delete", values: record });
          return { error: null };
        });
        return Object.assign(result, {
          eq: (nextColumn: string, nextValue: string) => {
            record[nextColumn] = nextValue;
            return result;
          }
        });
      }
    })
  }),
  rpc: async (name: string, values: Record<string, unknown>) => {
    writes.push({ rpc: name, values });
    return { error: null };
  }
};

export async function requireAccountUser() {
  return signedIn ? { supabase, user: { id: "user-1" } } : null;
}

export function createAdminClient() {
  const deleteUser = async (id: string) => {
    writes.push({ op: "deleteUser", values: { id } });
    return { error: null };
  };
  return { auth: { admin: { deleteUser } } };
}

export async function getPublishedJobsFeed() {
  return { updatedAt: "2026-10-27T00:00:00.000Z", source: { name: "Audit", url: "https://example.com" }, jobs: [] };
}
