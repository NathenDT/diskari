import type { SupabaseClient } from "@supabase/supabase-js";
import type { PropsWithChildren, ReactNode } from "react";
import { vi } from "vitest";

export const native = {
  platform: "web",
  focused: true,
  pathname: "/feed",
  params: {} as Record<string, string | string[] | undefined>,
  routeBody: null as ReactNode,
  client: null as SupabaseClient | null,
  push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn(), navigate: vi.fn(),
  appState: "active", onAppStateChange: vi.fn(), removeAppStateListener: vi.fn(),
  pick: vi.fn(), readFile: vi.fn(), writeFile: vi.fn(), deleteFile: vi.fn(),
  sharingAvailable: vi.fn(), share: vi.fn(), readStorage: vi.fn(), writeStorage: vi.fn(),
  removeStorage: vi.fn(),
  redirect: vi.fn(),
  voiceGranted: true,
  voiceUri: "",
  prepareRecording: vi.fn(),
  startRecording: vi.fn(),
  stopRecording: vi.fn(async () => {}),
};

vi.mock("react-native", async (importOriginal) => {
  const { Platform, ...web } = await importOriginal<typeof import("react-native")>();
  return {
    ...web,
    Platform: { ...Platform, get OS() { return native.platform; } },
    Modal: ({ visible, children, onRequestClose }: PropsWithChildren<{ visible: boolean; onRequestClose: () => void }>) =>
      visible ? <section role="dialog" onKeyDown={(event) => {
        if (event.key === "Escape") onRequestClose();
      }}>{children}</section> : null,
    AppState: {
      get currentState() { return native.appState; },
      addEventListener: native.onAppStateChange,
    },
  };
});
vi.mock("react-native-safe-area-context", async () => {
  const { View } = await import("react-native");
  return { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }), SafeAreaView: ({ children, style }: PropsWithChildren<{ style?: React.ComponentProps<typeof View>["style"] }>) =>
    <View style={style}>{children}</View>, SafeAreaProvider: ({ children }: PropsWithChildren) => <>{children}</> };
});
vi.mock("react-native-screens/experimental", async () => {
  const { View } = await import("react-native");
  return { SafeAreaView: ({ children, style }: PropsWithChildren<{ style?: React.ComponentProps<typeof View>["style"] }>) =>
    <View style={style}>{children}</View> };
});
vi.mock("@expo/vector-icons/Ionicons", () => ({ default: () => null }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: native.readStorage, setItem: native.writeStorage, removeItem: native.removeStorage },
}));
vi.mock("expo-router", () => ({
  DarkTheme: { dark: true },
  ThemeProvider: ({ children }: PropsWithChildren) => <>{children}</>,
  useRouter: () => native,
  useLocalSearchParams: () => native.params,
  usePathname: () => native.pathname,
  useIsFocused: () => native.focused,
  Redirect: ({ href }: { href: string }) => { native.redirect(href); return <a href={href}>Continue</a>; },
  Stack: Object.assign(({ children }: PropsWithChildren) => <>{children}</>, {
    Protected: ({ guard, children }: PropsWithChildren<{ guard: boolean }>) => guard ? children : null,
    Screen: ({ name }: { name: string }) => <span>{name}</span>,
  }),
  Tabs: Object.assign(({ children }: PropsWithChildren) => <>{children}{native.routeBody}</>, {
    Screen: ({ options }: { options: { title: string; tabBarIcon: (input: { color: string }) => ReactNode } }) =>
      <span>{options.title}{options.tabBarIcon({ color: "black" })}</span>,
  }),
}));
vi.mock("expo-router/native-tabs", () => ({
  NativeTabs: Object.assign(({ children }: PropsWithChildren) => <>{children}{native.routeBody}</>, {
    Trigger: Object.assign(({ children }: PropsWithChildren) => <span>{children}</span>, {
      Icon: () => null,
      Label: ({ children }: PropsWithChildren) => <>{children}</>,
    }),
  }),
}));
vi.mock("expo-linking", () => ({ createURL: (path: string) => "https://diskari.test/" + path }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("../src/fonts", () => ({ useDiskariFonts: () => [true, null] }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: native.pick }));
vi.mock("expo-audio", () => ({
  requestRecordingPermissionsAsync: async () => ({ granted: native.voiceGranted, status: native.voiceGranted ? "granted" : "denied" }),
  setAudioModeAsync: async () => {},
  useAudioRecorder: () => ({
    get uri() { return native.voiceUri; },
    prepareToRecordAsync: (...args: unknown[]) => native.prepareRecording(...args),
    record: (...args: unknown[]) => native.startRecording(...args),
    stop: () => native.stopRecording(),
  }),
  RecordingPresets: { HIGH_QUALITY: { extension: ".m4a" } },
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    uri: string;
    size = 100;
    exists = true;
    text = native.readFile;
    write = native.writeFile;
    delete = native.deleteFile;
    constructor(path: string | { uri: string }, name = "") {
      this.uri = typeof path === "string" ? path : path.uri + name;
    }
  },
}));
vi.mock("expo-sharing", () => ({ isAvailableAsync: native.sharingAvailable, shareAsync: native.share }));
vi.mock("../src/supabase", () => ({
  get supabase() { return native.client; },
  nativeConfirmationUrl: "diskari://auth/callback",
}));

export function resetNative() {
  vi.resetAllMocks();
  native.platform = "web";
  native.focused = true;
  native.pathname = "/feed";
  native.params = {};
  native.routeBody = null;
  native.client = null;
  native.appState = "active";
  native.voiceGranted = true;
  native.voiceUri = "";
  native.readStorage.mockResolvedValue(null);
  native.writeStorage.mockResolvedValue(undefined);
  native.removeStorage.mockResolvedValue(undefined);
  native.onAppStateChange.mockReturnValue({ remove: native.removeAppStateListener });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
}
