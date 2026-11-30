import { useMemo, useState } from "react";
import { Tabs } from "expo-router";
import type { Market } from "@diskari/core";
import { createSupabaseWorkspaceStore, useWorkspace } from "@diskari/workspace";
import { proposalUrl, replayStorage, WorkspaceContext } from "../../src/context";
import { SessionLoading, useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { colors, Icon } from "../../src/ui";

export const unstable_settings = { initialRouteName: "discover" };

export default function WorkspaceLayout() {
  const { loading, session } = useSession();
  if (loading || !session || !supabase) return <SessionLoading />;
  const accountId = session.user.id;
  return <WorkspaceTabs key={accountId} accountId={accountId} client={supabase} />;
}

function WorkspaceTabs({ accountId, client }: { accountId: string; client: NonNullable<typeof supabase> }) {
  const store = useMemo(() => createSupabaseWorkspaceStore(() => client, accountId), [accountId, client]);
  const model = useWorkspace(store, replayStorage, accountId, proposalUrl);
  const [imports, setImports] = useState<Market[]>([]);
  return <WorkspaceContext.Provider value={{ model, imports, addImport: (market) => setImports((current) => [...current, market]) }}>
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: colors.accent,
      tabBarInactiveTintColor: colors.muted,
      tabBarStyle: { backgroundColor: colors.panel, borderTopColor: colors.line },
      sceneStyle: { backgroundColor: colors.bg },
    }}>
      <Tabs.Screen name="discover" options={{ title: "Discover", tabBarIcon: ({ color }) => <Icon name="compass-outline" color={color} /> }} />
      <Tabs.Screen name="bots" options={{ title: "My Bots", tabBarIcon: ({ color }) => <Icon name="grid-outline" color={color} /> }} />
      <Tabs.Screen name="replay" options={{ title: "Replay", tabBarIcon: ({ color }) => <Icon name="flask-outline" color={color} /> }} />
    </Tabs>
  </WorkspaceContext.Provider>;
}
