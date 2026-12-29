import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useDiskariFonts } from "../src/fonts";
import { SessionLoading, SessionProvider, useSession } from "../src/session";
import { mobileHome } from "../src/trading-profile";
import { colors } from "../src/ui";

const theme = {
  ...DarkTheme,
  colors: {
    primary: colors.accent, background: colors.bg, card: colors.panel,
    text: colors.ink, border: colors.line, notification: colors.accent,
  },
};

export default function RootLayout() {
  const [loaded, error] = useDiskariFonts();
  return <ThemeProvider value={theme}>
    <SessionProvider>
      <StatusBar style="light" />
      {loaded || error ? <RootStack /> : <SessionLoading />}
    </SessionProvider>
  </ThemeProvider>;
}

function RootStack() {
  const { session, loading } = useSession();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
    <Stack.Protected guard={loading || !session} redirectTo={mobileHome()}>
      <Stack.Screen name="index" />
      <Stack.Screen name="sign-up" />
      <Stack.Screen name="sign-in" />
    </Stack.Protected>
    <Stack.Protected guard={loading || Boolean(session)} redirectTo="/">
      <Stack.Screen name="(workspace)" />
    </Stack.Protected>
    <Stack.Screen name="auth/callback" />
    <Stack.Screen name="share/[id]" />
  </Stack>;
}
