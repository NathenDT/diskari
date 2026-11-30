import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "./config";
import { createClient } from "./server";

const workspaceClaims = cache(async () => {
  if (!isSupabaseConfigured) return null;
  const supabase = createClient(await cookies());
  const { data } = await supabase.auth.getClaims();
  return data?.claims ?? null;
});

export async function isSignedIn() {
  return Boolean((await workspaceClaims())?.sub);
}

export async function requireWorkspaceSession() {
  const userId = (await workspaceClaims())?.sub;
  if (!userId) redirect("/");
  return userId;
}

export async function requireWorkspaceAccount() {
  const claims = await workspaceClaims();
  if (!claims?.sub) redirect("/");
  return { id: claims.sub, email: claims.email ?? "" };
}
