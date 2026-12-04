import { StyleSheet, Text, View } from "react-native";
import { botHostingLabel, type BotHostingStatus } from "@diskari/workspace";
import { colors, fonts } from "./ui";

export function BotHosting({ status }: { status: BotHostingStatus }) {
  const color = status === "hosted" ? colors.accent : status === "unavailable" ? colors.warning : colors.muted;
  return <View style={styles.row}>
    <View aria-hidden style={[styles.dot, { borderColor: color, backgroundColor: status === "hosted" ? color : "transparent" }]} />
    <Text style={[styles.label, { color }]}>{botHostingLabel[status]}</Text>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 7, height: 7, borderWidth: 1, borderRadius: 4 },
  label: { fontFamily: fonts.medium, fontSize: 12 },
});
