import { createServiceClient } from "../supabase/service";

function service() {
  const client = createServiceClient();
  if (!client) throw new Error("Kalshi credential storage is not configured.");
  return client;
}

export async function credentialStatus(userId: string) {
  const supabase = service();
  const user = await supabase.from("user_kalshi_credentials").select("user_id").eq("user_id", userId).maybeSingle();
  if (user.error) throw new Error("Kalshi credentials could not be read.");
  return { user: { configured: Boolean(user.data) } };
}

export async function clearCredential(userId: string) {
  const supabase = service();
  const result = await supabase.from("user_kalshi_credentials").delete().eq("user_id", userId);
  if (result.error) throw new Error("Kalshi credentials could not be removed.");
}
