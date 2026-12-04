"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isSupabaseConfigured } from "../../utils/supabase/config";
import { createClient } from "../../utils/supabase/server";
import { workspaceHome } from "../../utils/trading-profile";

const credentialsSchema = z.object({
  email: z.string().trim().pipe(z.email()),
  password: z.string().min(1),
});

const signupSchema = credentialsSchema.extend({
  password: z.string().min(8),
});

export type AuthState = { error: string } | { confirmation: true } | null;

export async function signUp(_previousState: AuthState, formData: FormData): Promise<AuthState> {
  const credentials = signupSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!credentials.success) return { error: "Enter a valid email address and a password of at least 8 characters." };
  if (!isSupabaseConfigured) return { error: "Sign-up is unavailable. Supabase isn’t configured." };

  const callbackUrl = new URL("/auth/callback", process.env.AUTH_SITE_URL || "http://localhost:3000");
  const supabase = createClient(await cookies());
  const { data, error } = await supabase.auth.signUp({
    ...credentials.data,
    options: { emailRedirectTo: callbackUrl.href },
  });

  if (error) {
    if (error.code === "user_already_exists" || error.code === "email_exists") return { confirmation: true };
    if (error.status === 429) return { error: "Too many attempts. Wait a moment and try again." };
    if (error.code === "email_address_not_authorized") {
      return { error: "This email address can’t receive a confirmation from Diskari yet." };
    }
    if (error.code === "weak_password") return { error: "Choose a stronger password and try again." };
    return { error: "Couldn’t create your account. Try again shortly." };
  }

  if (data.session) redirect(workspaceHome());
  return { confirmation: true };
}

export async function signIn(_previousState: AuthState, formData: FormData): Promise<AuthState> {
  const credentials = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!credentials.success) return { error: "Enter a valid email address and a password." };
  if (!isSupabaseConfigured) return { error: "Sign-in is unavailable. Supabase isn’t configured." };

  const supabase = createClient(await cookies());
  const { error } = await supabase.auth.signInWithPassword(credentials.data);

  if (error) {
    if (error.status === 429) return { error: "Too many attempts. Wait a moment and try again." };
    if (!error.status || error.status >= 500) return { error: "Sign-in is temporarily unavailable. Try again shortly." };
    return { error: "Couldn’t sign in. Check your email and password and try again." };
  }

  redirect(workspaceHome());
}

export async function signOut() {
  if (!isSupabaseConfigured) redirect("/");

  const supabase = createClient(await cookies());
  const { error } = await supabase.auth.signOut({ scope: "local" });

  if (error) return "Couldn’t sign out. Try again.";

  redirect("/");
}
