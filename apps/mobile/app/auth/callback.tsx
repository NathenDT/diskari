import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { SessionLoading, useSession } from "../../src/session";
import { readAuthSharedPost, storeAuthSharedPost } from "../../src/shared-post-auth";
import { supabase } from "../../src/supabase";
import { mobileHome } from "../../src/trading-profile";

export default function AuthCallback() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const { session, loading } = useSession();
  const [failedCode, setFailedCode] = useState<string>();
  const [continuation, setContinuation] = useState<{ postId?: string }>();
  const exchange = useRef<{ code: string; result: Promise<boolean> } | null>(null);

  useEffect(() => {
    let active = true;
    void readAuthSharedPost().catch(() => undefined).then((postId) => {
      if (active) setContinuation({ postId });
    });
    return () => { active = false; };
  }, []);

  const sharedPost = continuation?.postId;
  useEffect(() => {
    if (session && sharedPost) void storeAuthSharedPost().catch(() => {});
  }, [session, sharedPost]);

  useEffect(() => {
    if (loading || session || !supabase || typeof code !== "string" || !code) return;
    if (exchange.current?.code !== code) {
      const result = supabase.auth.exchangeCodeForSession(code)
        .then(({ data, error }) => !error && Boolean(data.session), () => false);
      exchange.current = { code, result };
    }

    let active = true;
    void exchange.current.result.then((success) => {
      if (active && !success) setFailedCode(code);
    });
    return () => { active = false; };
  }, [code, loading, session]);

  if (loading || !continuation) return <SessionLoading />;
  if (session) return <Redirect href={sharedPost ? { pathname: "/share/[id]", params: { id: sharedPost } } : mobileHome()} />;
  if (!supabase || typeof code !== "string" || !code || code === failedCode) {
    return <Redirect href={sharedPost
      ? { pathname: "/share/[id]", params: { id: sharedPost, confirmation: "failed" } } : "/sign-in?confirmation=failed"} />;
  }
  return <SessionLoading />;
}
