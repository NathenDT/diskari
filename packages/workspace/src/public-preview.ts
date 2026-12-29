import { publicFeedPreview } from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export async function readPublicFeedPreview(client: SupabaseClient, postId: string, signal: AbortSignal) {
  const { data, error } = await client.rpc("read_feed_public_preview", { p_post_id: postId }).abortSignal(signal);
  if (error) throw error;
  return publicFeedPreview.safeParse(data).data ?? null;
}
