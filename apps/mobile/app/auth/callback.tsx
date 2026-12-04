import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { SessionLoading, useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { mobileHome } from "../../src/trading-profile";

export default function AuthCallback() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const { session, loading } = useSession();
  const [failedCode, setFailedCode] = useState<string>();
  const exchange = useRef<{ code: string; result: Promise<boolean> } | null>(null);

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

  if (loading) return <SessionLoading />;
  if (session) return <Redirect href={mobileHome()} />;
  if (!supabase || typeof code !== "string" || !code || code === failedCode) {
    return <Redirect href="/sign-in?confirmation=failed" />;
  }
  return <SessionLoading />;
}
