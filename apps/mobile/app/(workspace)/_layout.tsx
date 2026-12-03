import { useMemo, useState } from "react";
import { Tabs, usePathname, useRouter } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Market } from "@diskari/core";
import { createSupabaseWorkspaceStore, useBotChatSession, useWorkspace } from "@diskari/workspace";
import { proposalUrl, replayStorage, WorkspaceContext } from "../../src/context";
import { SessionLoading, useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { colors, fonts, Icon } from "../../src/ui";

export const unstable_settings = { initialRouteName: "feed" };

const tabs = [
  { name: "feed", label: "Feed", icon: "newspaper-outline", symbol: "newspaper", selected: "newspaper.fill" },
  { name: "bots", label: "My bots", icon: "grid-outline", symbol: "square.grid.2x2", selected: "square.grid.2x2.fill" },
  { name: "replay", label: "Replay", icon: "flask-outline", symbol: "clock.arrow.circlepath", selected: "clock.arrow.circlepath" },
  { name: "settings", label: "Settings", icon: "settings-outline", symbol: "gearshape", selected: "gearshape.fill" },
] as const;

export default function WorkspaceLayout() {
  const { loading, session } = useSession();
  if (loading || !session || !supabase) return <SessionLoading />;
  const accountId = session.user.id;
  return <WorkspaceTabs key={accountId} accountId={accountId} client={supabase} />;
}

function WorkspaceTabs({ accountId, client }: { accountId: string; client: NonNullable<typeof supabase> }) {
  const store = useMemo(() => createSupabaseWorkspaceStore(() => client, accountId), [accountId, client]);
  const pathname = usePathname();
  const router = useRouter();
  const model = useWorkspace(store, replayStorage, accountId, proposalUrl, pathname === "/bots/new");
  const chat = useBotChatSession(model, proposalUrl, (id) => router.replace({ pathname: "/bots/[id]", params: { id } }));
  const [imports, setImports] = useState<Market[]>([]);
  return <WorkspaceContext.Provider value={{
    model, chat, imports, addImport: (market) => setImports((current) => [...current.filter((item) => item.id !== market.id), market]),
  }}>
    {Platform.OS === "ios" ? <IosTabs /> : <WorkspaceTabBar />}
  </WorkspaceContext.Provider>;
}

function IosTabs() {
  return <NativeTabs tintColor={colors.accent} backgroundColor={colors.sidebar} disableTransparentOnScrollEdge>
    {tabs.map(({ name, label, symbol, selected }) => <NativeTabs.Trigger key={name} name={name}
      disableAutomaticContentInsets={name === "bots"}>
      <NativeTabs.Trigger.Icon sf={{ default: symbol, selected }} />
      <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
    </NativeTabs.Trigger>)}
  </NativeTabs>;
}

function WorkspaceTabBar() {
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();

  return <Tabs screenOptions={{
    headerShown: false,
    tabBarActiveTintColor: colors.ink,
    tabBarInactiveTintColor: colors.muted,
    tabBarActiveBackgroundColor: colors.raised,
    tabBarHideOnKeyboard: true,
    tabBarStyle: { height: Math.max(60, 42 + 14 * fontScale) + bottom, backgroundColor: colors.sidebar, borderTopColor: colors.line, paddingHorizontal: 8 },
    tabBarItemStyle: { margin: 4, borderRadius: 8, overflow: "hidden" },
    tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 14 },
    sceneStyle: { backgroundColor: colors.bg },
  }}>
    {tabs.map(({ name, label, icon }) => <Tabs.Screen key={name} name={name} options={{
      title: label,
      popToTopOnBlur: name === "bots",
      tabBarIcon: ({ focused, color }) => <Icon name={icon} color={focused ? colors.accent : color} />,
    }} />)}
  </Tabs>;
}
