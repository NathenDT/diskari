import { conditionLabel, formatMoney, markets, runReplay, starterStrategy } from "@diskari/core";
import { defaultRange } from "@diskari/workspace";
import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { SessionLoading, useSession } from "../src/session";
import { mobileTradingProfile } from "../src/trading-profile";
import { Brand, Button, colors, fonts, Label, layout, Metric, NativeChart, Page, SideTag } from "../src/ui";

const market = markets[0];
const sample = runReplay(starterStrategy, market, defaultRange(market));

export default function Landing() {
  const router = useRouter();
  const { loading } = useSession();
  const beta = mobileTradingProfile() === "beta";

  if (loading) return <SessionLoading />;

  return <Page standalone>
    <View style={[layout.between, styles.header]}>
      <Brand />
      <Button variant="text" onPress={() => router.push("/sign-in")}>Sign in</Button>
    </View>
    <View style={styles.hero}>
      <Text accessibilityRole="header" style={styles.title}>{beta ? "Paper trading" : "Build and replay event trading strategies"}</Text>
      <Text style={styles.description}>{beta ? "Describe a strategy, run it with simulated cash on a shared market, and see why each trade happened."
        : "Find a bot in the community feed or write your own rules. See how it would have performed on historical quotes."}</Text>
      <Button variant="primary" icon="arrow-forward" style={styles.signUp} onPress={() => router.push("/sign-up")}>Sign up</Button>
    </View>
    {!beta && <View style={[layout.panel, styles.sample]}>
      <View style={[layout.between, styles.sampleHeader]}>
        <View style={layout.flex}>
          <Label muted>Sample replay</Label>
          <Text style={layout.sectionTitle}>{starterStrategy.name}</Text>
          <Label muted>{market.label} · Synthetic quotes</Label>
        </View>
        <SideTag side={starterStrategy.side} />
      </View>
      <View style={styles.chart}>
        <Label muted>Simulated net P&L</Label>
        <Text style={styles.profit}>{formatMoney(sample.netPnl, true)}</Text>
        <NativeChart points={sample.equity} />
        <View style={layout.metrics}>
          <Metric name="Max drawdown" value={formatMoney(sample.drawdown)} />
          <Metric name="Simulated fills" value={String(sample.fillCount)} />
        </View>
      </View>
      <View style={styles.rules}>
        <Label>Entry rules</Label>
        {starterStrategy.entry.conditions.map((condition) => <Label muted key={condition.signal}>{conditionLabel(condition)}</Label>)}
      </View>
    </View>}
  </Page>;
}

const styles = StyleSheet.create({
  header: { borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: 8 },
  hero: { paddingVertical: 16, gap: 16 },
  title: { color: colors.ink, fontFamily: fonts.heading, fontSize: 40, letterSpacing: -1.3, lineHeight: 43, maxWidth: 370 },
  description: { color: colors.muted, fontFamily: fonts.body, fontSize: 16, lineHeight: 24, maxWidth: 370 },
  signUp: { minHeight: 48, alignSelf: "flex-start", paddingHorizontal: 18 },
  sample: { overflow: "hidden" },
  sampleHeader: { padding: 16, borderBottomWidth: 1, borderBottomColor: colors.line },
  chart: { padding: 16, gap: 8 },
  profit: { color: sample.netPnl < 0 ? colors.error : colors.accent, fontSize: 34, fontFamily: fonts.heading },
  rules: { backgroundColor: colors.inset, padding: 16, borderTopWidth: 1, borderTopColor: colors.line, gap: 4 },
});
