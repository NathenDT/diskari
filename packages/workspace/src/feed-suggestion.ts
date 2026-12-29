import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

export type FeedSuggestionLink = { postId: string; replyId: string };

type Suggestion = {
  bot_id: string;
  revision_number: number;
  author_name: string | null;
  body: string | null;
};

async function readSuggestion(client: SupabaseClient, postId: string, replyId: string | null, signal: AbortSignal) {
  const { data, error } = await client.rpc("feed_suggestion", { p_post_id: postId, p_reply_id: replyId })
    .abortSignal(signal).maybeSingle<Suggestion>();
  if (error) throw error;
  return data;
}

export function useOpenFeedSuggestion(client: SupabaseClient | null, postId: string | undefined) {
  const active = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setOpening(false);
    setError("");
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [client, postId]);

  async function open(replyId: string, navigate: (botId: string, link: FeedSuggestionLink) => void) {
    if (!client || !postId || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setOpening(true);
    setError("");
    try {
      const source = await readSuggestion(client, postId, null, controller.signal);
      if (controller.signal.aborted) return;
      if (source) navigate(source.bot_id, { postId, replyId });
      else setError("Diskari couldn’t find the bot for this post. If you still have it, open it from My bots and describe the change in chat.");
    } catch {
      if (!controller.signal.aborted) setError("Diskari couldn’t open this suggestion. Try again.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setOpening(false);
      }
    }
  }

  return { open, opening, error };
}

type Feedback = { author: string; text: string; revision: number };
type Attachment = { status: "loading" | "missing" | "error" | "empty" } | { status: "ready"; feedback: Feedback };

export const feedSuggestionPrompt = "Propose a change based on this feedback.";
export const feedSuggestionMissing = "This reply is no longer available. You can still describe a change in chat.";
export const feedSuggestionError = "Diskari couldn’t load the reply. Reopen the suggestion to retry, or describe a change in chat.";

export function feedSuggestionRevision(published: number, latest: number | undefined, dirty: boolean) {
  const version = latest ? `Version ${latest}` : undefined;
  const base = dirty ? `your unsaved draft${version ? ` based on ${version}` : ""}` : version ?? "your current draft";
  return `Published as Version ${published}. The proposal will use ${base}.`;
}

export function useFeedSuggestion(client: SupabaseClient | null, botId: string | undefined, link?: FeedSuggestionLink) {
  const { postId, replyId } = link ?? {};
  const [attachment, setAttachment] = useState<Attachment>({ status: link ? "loading" : "empty" });

  useEffect(() => {
    if (!client || !botId || !postId || !replyId) return;
    const controller = new AbortController();
    void readSuggestion(client, postId, replyId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result?.bot_id === botId && result.author_name && result.body) {
        setAttachment({ status: "ready", feedback: { author: result.author_name, text: result.body, revision: result.revision_number } });
      } else setAttachment({ status: "missing" });
    }).catch(() => {
      if (!controller.signal.aborted) setAttachment({ status: "error" });
    });
    return () => controller.abort();
  }, [client, botId, postId, replyId]);

  function edit(text: string) {
    setAttachment((current) => current.status === "ready" ? { ...current, feedback: { ...current.feedback, text } } : current);
  }

  return { attachment, edit, remove: () => setAttachment({ status: "empty" }) };
}
