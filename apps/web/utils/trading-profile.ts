import { tradingProfile } from "@diskari/core";
import { createClient } from "@supabase/supabase-js";
import { cache } from "react";
import { supabaseKey, supabaseUrl } from "./supabase/config";

export function webTradingProfile() {
  return tradingProfile(process.env.DISKARI_TRADING_PROFILE);
}

export function workspaceHome() {
  return webTradingProfile() === "beta" ? "/replay" : "/feed";
}

export const tradingProfileMatchesDatabase = cache(async () => {
  const profile = webTradingProfile();
  if (!supabaseUrl || !supabaseKey) return profile === "public";
  const client = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.rpc("trading_profile").abortSignal(AbortSignal.timeout(5000));
  return !error && data === profile;
});

export async function publicTradingAvailable() {
  return webTradingProfile() === "public" && await tradingProfileMatchesDatabase();
}
