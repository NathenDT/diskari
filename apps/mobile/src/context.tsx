import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext } from "react";
import type { useBotChatSession, WorkspaceModel } from "@diskari/workspace";
import type { Market } from "@diskari/core";

export const replayStorage = {
  read: (key: string) => AsyncStorage.getItem(key),
  write: (key: string, value: string) => AsyncStorage.setItem(key, value),
};
export const proposalUrl = process.env.EXPO_PUBLIC_API_URL
  ? `${process.env.EXPO_PUBLIC_API_URL.replace(/\/$/, "")}/api/strategy-proposals` : "";

export const WorkspaceContext = createContext<{
  model: WorkspaceModel;
  chat: ReturnType<typeof useBotChatSession>;
  imports: Market[];
  addImport: (market: Market) => void;
} | null>(null);

export function useMobileWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("Workspace provider is missing.");
  return context;
}
