import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext } from "react";
import type { useBetaPaper, useBotChatSession, useBotHosting, useChatReplays, WorkspaceModel } from "@diskari/workspace";
import type { AccountPlan, Market } from "@diskari/core";
import { supabase } from "./supabase";

export const replayStorage = {
  read: (key: string) => AsyncStorage.getItem(key),
  write: (key: string, value: string) => AsyncStorage.setItem(key, value),
};
export const apiOrigin = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, "");
export const proposalUrl = apiOrigin ? `${apiOrigin}/api/strategy-proposals` : "";
export const paperTargetUrl = apiOrigin ? `${apiOrigin}/api/kalshi/markets` : "";

export async function mobileAccessToken() {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session?.access_token || session.error) throw new Error("Sign in again to connect to the Diskari API.");
  return session.data.session.access_token;
}

export const WorkspaceContext = createContext<{
  model: WorkspaceModel;
  chat: ReturnType<typeof useBotChatSession>;
  chatReplays: ReturnType<typeof useChatReplays>;
  hosting: ReturnType<typeof useBotHosting>;
  beta: boolean;
  plan: AccountPlan;
  betaPaper: ReturnType<typeof useBetaPaper>;
  imports: Market[];
  addImport: (market: Market) => void;
} | null>(null);

export function useMobileWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("Workspace provider is missing.");
  return context;
}
