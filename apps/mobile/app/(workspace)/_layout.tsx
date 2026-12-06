import { useCallback, useEffect, useMemo, useState } from "react";
import { Tabs, usePathname, useRouter } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { AppState, Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { trialTimeRemaining, workspaceAccess, type AccountPlan, type Market } from "@diskari/core";
import { createSupabaseWorkspaceStore, useBetaPaper, useBotChatSession, useBotHosting, useChatReplays, useWorkspace } from "@diskari/workspace";
import { readAccountPlan } from "@diskari/workspace/account-plan";
import { ChoosePlan } from "../../src/choose-plan";
import { apiOrigin, mobileAccessToken, proposalUrl, replayStorage, WorkspaceContext } from "../../src/context";
import { SessionLoading, useSession } from "../../src/session";
import { supabase } from "../../src/supabase";
import { mobileTradingProfile } from "../../src/trading-profile";
import { Button, colors, fonts, Icon, InlineMessage, Page } from "../../src/ui";

export const unstable_settings = { anchor: mobileTradingProfile() === "beta" ? "replay" : "feed" };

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
  return <WorkspaceGate key={accountId} accountId={accountId} client={supabase} />;
}

type WorkspaceProps = { accountId: string; client: NonNullable<typeof supabase> };

function WorkspaceGate({ accountId, client }: WorkspaceProps) {
  const profile = mobileTradingProfile();
  const [valid, setValid] = useState<boolean>();
  const [plan, setPlan] = useState<AccountPlan | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const { data, error } = await client.rpc("trading_profile");
        if (active) setValid(!error && data === profile);
      } catch {
        if (active) setValid(false);
      }
    }
    void check();
    return () => { active = false; };
  }, [client, profile, attempt]);

  useEffect(() => {
    let active = true;
    void readAccountPlan(client).then((value) => { if (active) setPlan(value); }, () => { if (active) setPlan(null); });
    return () => { active = false; };
  }, [client, attempt]);

  useEffect(() => {
    const remaining = plan ? trialTimeRemaining(plan) : 0;
    if (!plan || plan.role === "admin" || plan.activePlan || !workspaceAccess(plan) || remaining === 0) return;
    const expiresAt = Date.now() + remaining;
    function refresh() { setAttempt((current) => current + 1); }
    const timer = setTimeout(refresh, remaining);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active" && Date.now() >= expiresAt) refresh();
    });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [plan]);

  if (valid === undefined) return <SessionLoading />;
  if (!valid) return <Page title="Workspace unavailable" standalone>
    <InlineMessage error>The app and database trading profiles must match.</InlineMessage>
    <Button onPress={() => { setValid(undefined); setAttempt((value) => value + 1); }}>Retry</Button>
  </Page>;
  if (plan === undefined) return <SessionLoading />;
  if (!plan) return <Page title="Plan unavailable" standalone>
    <InlineMessage error>Couldn’t load your account plan.</InlineMessage>
    <Button onPress={() => { setPlan(undefined); setAttempt((value) => value + 1); }}>Retry</Button>
  </Page>;
  if (!workspaceAccess(plan)) return <ChoosePlan client={client} account={plan} onChoice={setPlan} />;
  return <WorkspaceTabs accountId={accountId} client={client} plan={plan} beta={profile === "beta"} />;
}

function WorkspaceTabs({ accountId, client, beta, plan }: WorkspaceProps & { beta: boolean; plan: AccountPlan }) {
  const getClient = useCallback(() => client, [client]);
  const store = useMemo(() => createSupabaseWorkspaceStore(getClient, accountId), [accountId, getClient]);
  const hosting = useBotHosting(getClient, accountId, !beta);
  const betaPaper = useBetaPaper(beta ? client : null);
  const refreshPaper = betaPaper.refreshNow;
  useEffect(() => {
    if (!beta) return;
    const listener = AppState.addEventListener("change", (state) => { if (state === "active") refreshPaper(); });
    return () => listener.remove();
  }, [beta, refreshPaper]);
  const pathname = usePathname();
  const router = useRouter();
  const model = useWorkspace(store, replayStorage, accountId, proposalUrl, pathname === "/bots/new", beta);
  const chat = useBotChatSession(model, proposalUrl, (id) => router.replace({ pathname: "/bots/[id]", params: { id } }), {
    kalshi: !beta, beta, accessToken: mobileAccessToken,
  });
  const chatReplays = useChatReplays(accountId, replayStorage, apiOrigin ? `${apiOrigin}/api/kalshi/replay` : "", mobileAccessToken);
  const [imports, setImports] = useState<Market[]>([]);
  return <WorkspaceContext.Provider value={{
    model, chat, chatReplays, hosting, beta, plan, betaPaper, imports, addImport: (market) => setImports((current) => [...current.filter((item) => item.id !== market.id), market]),
  }}>
    {Platform.OS === "ios" ? <IosTabs beta={beta} /> : <WorkspaceTabBar beta={beta} />}
  </WorkspaceContext.Provider>;
}

function IosTabs({ beta }: { beta: boolean }) {
  return <NativeTabs backBehavior="initialRoute" tintColor={colors.accent} backgroundColor={colors.sidebar} disableTransparentOnScrollEdge>
    {tabs.map(({ name, label, symbol, selected }) => <NativeTabs.Trigger key={name} name={name} hidden={beta && name === "feed"}
      disableAutomaticContentInsets={name === "bots" || name === "feed"}>
      <NativeTabs.Trigger.Icon sf={{ default: symbol, selected }} />
      <NativeTabs.Trigger.Label>{beta && name === "replay" ? "Paper trading" : label}</NativeTabs.Trigger.Label>
    </NativeTabs.Trigger>)}
  </NativeTabs>;
}

function WorkspaceTabBar({ beta }: { beta: boolean }) {
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();

  return <Tabs backBehavior="initialRoute" screenOptions={{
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
      title: beta && name === "replay" ? "Paper trading" : label,
      ...(beta && name === "feed" ? { href: null } : {}),
      popToTopOnBlur: name === "bots",
      tabBarIcon: ({ focused, color }) => <Icon name={icon} color={focused ? colors.accent : color} />,
    }} />)}
  </Tabs>;
}
