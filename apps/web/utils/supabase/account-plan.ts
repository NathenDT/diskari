import { readAccountPlan } from "@diskari/workspace/account-plan";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { supabaseKey, supabaseUrl } from "./config";
import { createClient } from "./server";

export async function readWebPlan() {
  return readAccountPlan(createClient(await cookies())).catch(() => null);
}

export async function readRequestPlan(bearer?: string | null) {
  if (bearer === null || !supabaseUrl || !supabaseKey) return null;
  try {
    const client = bearer
      ? createSupabaseClient(supabaseUrl, supabaseKey, {
        global: { headers: { Authorization: `Bearer ${bearer}` } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
      : createClient(await cookies());
    return await readAccountPlan(client);
  } catch {
    return null;
  }
}
