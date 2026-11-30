import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "./config";
import { createClient } from "./server";

const signedInUserId = cache(async () => {
  if (!isSupabaseConfigured) return null;
  const supabase = createClient(await cookies());
  const { data } = await supabase.auth.getClaims();
  return data?.claims.sub ?? null;
});

export async function isSignedIn() {
  return Boolean(await signedInUserId());
}

export async function requireWorkspaceSession() {
  const userId = await signedInUserId();
  if (!userId) redirect("/");
  return userId;
}
