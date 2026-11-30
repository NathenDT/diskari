import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SessionLoading, useSession } from "../src/session";
import { Button, colors, Icon } from "../src/ui";

export default function Landing() {
  const router = useRouter();
  const { loading } = useSession();

  if (loading) return <SessionLoading />;

  return <SafeAreaView style={styles.page}>
    <View style={styles.content}>
      <View style={styles.brand}>
        <View style={styles.brandMark}><Icon name="pulse" size={22} color={colors.accentInk} /></View>
        <Text style={styles.brandName}>Diskari<Text style={styles.accent}>.</Text></Text>
      </View>
      <View style={styles.hero}>
        <Text accessibilityRole="header" style={styles.title}>Build trading bots together</Text>
        <Text style={styles.description}>Discover community bots, create your own strategy, and test it with Replay.</Text>
      </View>
      <Button variant="primary" style={styles.signUp} onPress={() => router.push("/sign-up")}>Sign up</Button>
    </View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { flex: 1, width: "100%", maxWidth: 500, alignSelf: "center", padding: 22 },
  brand: { flexDirection: "row", alignItems: "center", gap: 10 },
  brandMark: { width: 36, height: 36, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
  brandName: { color: colors.ink, fontSize: 25, fontWeight: "800", letterSpacing: -1.2 },
  accent: { color: colors.accent },
  hero: { flex: 1, justifyContent: "center", gap: 12 },
  title: { color: colors.ink, fontSize: 39, fontWeight: "800", letterSpacing: -1.5, lineHeight: 43 },
  description: { color: colors.muted, fontSize: 16, lineHeight: 23, maxWidth: 320 },
  signUp: { minHeight: 50 },
});
