import { createServiceClient } from "../supabase/service";
import { encryptPrivateKey } from "./crypto";

export type KeyStatus = { configured: boolean; keyId: string | null };

function service() {
  const client = createServiceClient();
  if (!client) throw new Error("Kalshi credential storage is not configured.");
  return client;
}

function status(row: { key_id: string } | null): KeyStatus {
  return row ? { configured: true, keyId: row.key_id } : { configured: false, keyId: null };
}

export async function credentialStatus(userId: string) {
  const supabase = service();
  const user = await supabase.from("user_kalshi_credentials").select("key_id").eq("user_id", userId).maybeSingle();
  if (user.error) throw new Error("Kalshi credentials could not be read.");
  return { user: status(user.data) };
}

export async function saveCredential(userId: string, keyId: string, privateKey: string) {
  const supabase = service();
  const result = await supabase.from("user_kalshi_credentials").upsert({
    user_id: userId, key_id: keyId, private_key: encryptPrivateKey(privateKey), updated_at: new Date().toISOString(),
  });
  if (result.error) throw new Error("Kalshi credentials could not be saved.");
}

export async function clearCredential(userId: string) {
  const supabase = service();
  const result = await supabase.from("user_kalshi_credentials").delete().eq("user_id", userId);
  if (result.error) throw new Error("Kalshi credentials could not be removed.");
}
