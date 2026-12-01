import { createClient } from "@supabase/supabase-js";
import { supabaseUrl } from "./config";

export function createServiceClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !key) return null;
  return createClient(supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
