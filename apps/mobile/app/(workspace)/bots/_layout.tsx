import { Stack } from "expo-router";
import { Platform } from "react-native";
import { SafeAreaView } from "react-native-screens/experimental";
import { colors, layout } from "../../../src/ui";

export const unstable_settings = { initialRouteName: "index" };

export default function BotsLayout() {
  const stack = <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
  // The native tab bar floats over the scene. Keep the chat composer above it.
  return Platform.OS === "ios"
    ? <SafeAreaView edges={{ bottom: true }} style={layout.page}>{stack}</SafeAreaView>
    : stack;
}
