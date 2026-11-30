import type { Session } from "@supabase/supabase-js";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { ActivityIndicator, AppState, Platform, StyleSheet, View } from "react-native";
import { supabase } from "./supabase";
import { colors } from "./ui";

const SessionContext = createContext<{ session: Session | null; loading: boolean }>({ session: null, loading: true });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    if (!supabase) return;
    const { auth } = supabase;
    const { data: { subscription } } = auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setLoading(false);
    });

    function refreshWhileActive(state: typeof AppState.currentState) {
      if (state === "active") void auth.startAutoRefresh();
      else void auth.stopAutoRefresh();
    }

    const listener = Platform.OS === "web" ? null : AppState.addEventListener("change", refreshWhileActive);
    if (listener) refreshWhileActive(AppState.currentState);
    return () => {
      subscription.unsubscribe();
      if (listener) {
        listener.remove();
        void auth.stopAutoRefresh();
      }
    };
  }, []);

  return <SessionContext.Provider value={{ session, loading }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}

export function SessionLoading() {
  return <View style={styles.loading}>
    <ActivityIndicator color={colors.accent} accessibilityLabel="Loading Diskari" />
  </View>;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg },
});
