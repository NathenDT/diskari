import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SessionProvider, useSession } from "../src/session";
import { colors } from "../src/ui";

export default function RootLayout() {
  return <SessionProvider>
    <StatusBar style="light" />
    <RootStack />
  </SessionProvider>;
}

function RootStack() {
  const { session, loading } = useSession();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
    <Stack.Protected guard={loading || !session} redirectTo="/discover">
      <Stack.Screen name="index" />
      <Stack.Screen name="sign-up" />
      <Stack.Screen name="sign-in" />
    </Stack.Protected>
    <Stack.Protected guard={loading || Boolean(session)} redirectTo="/">
      <Stack.Screen name="(workspace)" />
    </Stack.Protected>
    <Stack.Screen name="auth/callback" />
  </Stack>;
}
