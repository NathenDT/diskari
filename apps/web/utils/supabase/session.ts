import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "./config";
import { createClient } from "./server";

const workspaceClaims = cache(async (accessToken?: string) => {
  if (!isSupabaseConfigured) return null;
  const supabase = createClient(await cookies());
  const { data } = await supabase.auth.getClaims(accessToken);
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

export async function readWorkspaceAccount(accessToken?: string) {
  const claims = await (accessToken ? workspaceClaims(accessToken) : workspaceClaims());
  if (!claims?.sub) return null;
  return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : "" };
}

export async function requireWorkspaceAccount() {
  const account = await readWorkspaceAccount();
  if (!account) redirect("/");
  return account;
}
