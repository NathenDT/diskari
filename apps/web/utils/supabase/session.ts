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

export async function readWorkspaceAccount() {
  const claims = await workspaceClaims();
  if (!claims?.sub) return null;
  return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : "" };
}

export async function requireWorkspaceAccount() {
  const account = await readWorkspaceAccount();
  if (!account) redirect("/");
  return account;
}
