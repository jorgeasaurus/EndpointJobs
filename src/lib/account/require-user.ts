import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { fetchWithAuthOnlyDeadline } from "@/lib/supabase/session-refresh";

export async function requireAccountUser() {
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient({ fetch: (input, init) => fetchWithAuthOnlyDeadline(input, init) });
  try {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return null;
    return { supabase, user: data.user };
  } catch {
    return null;
  }
}
