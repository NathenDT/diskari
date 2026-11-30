import Ionicons from "@expo/vector-icons/Ionicons";
import { useState, type ReactNode } from "react";
import {
  KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
  Text, TextInput, View, type ColorValue, type StyleProp, type TextInputProps, type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { dollarUnits, formatMoney, type EquityPoint } from "@diskari/core";

export const colors = {
  bg: "#101315", panel: "#191e22", inset: "#13171a", raised: "#22292e", line: "#333e45",
  ink: "#f1f5f3", muted: "#a5b1ba", accent: "#68e7b8", accentInk: "#0b251d",
  accentDark: "#223b32", violet: "#c1cef7", error: "#f5a5aa",
};

export type IconName = keyof typeof Ionicons.glyphMap;
export function Icon({ name, size = 18, color = colors.accent }: { name: IconName; size?: number; color?: ColorValue }) {
  return <Ionicons name={name} size={size} color={typeof color === "number" || color === null ? colors.accent : color} />;
}

export function Label({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return <Text style={muted ? styles.muted : styles.label}>{children}</Text>;
}
export function InlineMessage({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <View style={[styles.notice, error && styles.errorNotice]} accessibilityLiveRegion="polite">
    <Text style={error ? styles.errorText : styles.label}>{children}</Text>
  </View>;
}

export function Button({ children, icon, onPress, disabled, variant = "secondary", style }: {
  children: string; icon?: IconName; onPress: () => void; disabled?: boolean; variant?: "primary" | "secondary" | "text";
  style?: StyleProp<ViewStyle>;
}) {
  const main = variant === "primary";
  const transparent = variant === "text";
  return <Pressable accessibilityRole="button" accessibilityLabel={children} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, main && styles.primary, transparent && styles.textButton, (pressed || disabled) && styles.faded, style]}>
    {icon && <Icon name={icon} size={17} color={main ? colors.accentInk : colors.accent} />}
    <Text style={[styles.buttonText, main && styles.primaryText, transparent && styles.textButtonText]}>{children}</Text>
  </Pressable>;
}

export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  return <View style={styles.field}>
    <Label>{label}</Label>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} autoCorrect={false} {...props}
      style={[styles.input, props.multiline && styles.multiline, error ? styles.invalid : undefined, props.style]} />
    {error ? <Text style={styles.errorText}>{error}</Text> : null}
  </View>;
}

export function Choice<T extends string | number>({ label, value, choices, onChange }: {
  label: string; value: T; choices: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  const [opened, setOpened] = useState(false);
  return <View style={styles.field}>
    <Label>{label}</Label>
    <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ expanded: opened }}
      accessibilityValue={{ text: choices.find((item) => item.value === value)?.label ?? "" }}
      style={[styles.input, styles.choice]} onPress={() => setOpened(true)}>
      <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>{choices.find((item) => item.value === value)?.label ?? "Select"}</Text>
      <Icon name="chevron-down" size={15} color={colors.muted} />
    </Pressable>
    <Modal visible={opened} transparent animationType="fade" onRequestClose={() => setOpened(false)}>
      <Pressable accessibilityLabel="Close options" style={styles.scrim} onPress={() => setOpened(false)} />
      <View style={styles.sheet} accessibilityViewIsModal>
        <Text style={styles.cardTitle}>{label}</Text>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 330 }}>
          {choices.map((item) => <Pressable key={item.value} style={styles.option} accessibilityRole="button"
            accessibilityState={{ selected: item.value === value }} onPress={() => { onChange(item.value); setOpened(false); }}>
            <Label>{item.label}</Label>{item.value === value && <Icon name="checkmark" />}
          </Pressable>)}
        </ScrollView>
        <Button variant="text" onPress={() => setOpened(false)}>Cancel</Button>
      </View>
    </Modal>
  </View>;
}

export function Card({ title, note, icon, children, right }: {
  title: string; note?: string; icon: IconName; children: ReactNode; right?: ReactNode;
}) {
  return <View style={styles.card}>
    <View style={styles.cardHead}>
      <View style={styles.feature}><Icon name={icon} size={20} /></View>
      <View style={{ flex: 1, gap: 3 }}><Text accessibilityRole="header" style={styles.cardTitle}>{title}</Text>{note ? <Label muted>{note}</Label> : null}</View>
      {right}
    </View>
    {children}
  </View>;
}

export function Page({ title, subtitle, children, action }: { title: string; subtitle: string; children: ReactNode; action?: ReactNode }) {
  return <SafeAreaView edges={["top", "left", "right"]} style={styles.page}>
    <View style={styles.top}>
      <View style={styles.brandMark}><Icon name="pulse" size={22} color={colors.accentInk} /></View>
      <Text style={styles.brand}>Diskari<Text style={{ color: colors.accent }}>.</Text></Text>
      <View style={{ flex: 1 }} />{action}
    </View>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={{ gap: 5 }}><Text accessibilityRole="header" style={styles.title}>{title}</Text><Label muted>{subtitle}</Label></View>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

export function Metric({ name, value, tint }: { name: string; value: string; tint?: string }) {
  return <View style={styles.metric}><Label muted>{name}</Label><Text style={[styles.metricNumber, tint ? { color: tint } : undefined]}>{value}</Text></View>;
}

export function NativeChart({ points }: { points: EquityPoint[] }) {
  const [width, setWidth] = useState(0);
  const height = 108;
  const base = points[0]?.equity ?? 0;
  const values = points.map((point) => point.equity - base);
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values);
  const spread = maximum - minimum || dollarUnits;
  const padding = spread / 7;
  const step = Math.max(1, Math.ceil(points.length / 65));
  const sampled = points.filter((_, index) => index % step === 0 || index === points.length - 1);
  const beginning = points[0]?.time ?? 0;
  const duration = (points.at(-1)?.time ?? beginning) - beginning || 1;
  const x = (time: number) => 3 + (time - beginning) / duration * Math.max(0, width - 6);
  const y = (equity: number) => 4 + (maximum + padding - (equity - base)) / (spread + 2 * padding) * (height - 8);

  return <View accessibilityRole="image" accessibilityLabel={`Equity curve: ${formatMoney((points.at(-1)?.equity ?? base) - base, true)} simulated change`}
    onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.chart}>
    {[0.18, 0.44, 0.7, 0.94].map((grid) => <View key={grid} style={[styles.chartGrid, { top: height * grid }]} />)}
    {width > 10 && sampled.slice(1).map((point, index) => {
      const previous = sampled[index];
      const x1 = x(previous.time);
      const x2 = x(point.time);
      const y1 = y(previous.equity);
      const y2 = y(point.equity);
      const length = Math.hypot(x2 - x1, y2 - y1);
      return <View key={point.time} style={[styles.chartLine, {
        left: (x1 + x2 - length) / 2, top: (y1 + y2) / 2, width: length + 1,
        transform: [{ rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` }],
      }]} />;
    })}
  </View>;
}

export const layout = StyleSheet.create({
  stack: { gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  divider: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10, gap: 8 },
  inset: { borderWidth: 1, borderColor: colors.line, borderRadius: 9, backgroundColor: colors.inset, padding: 10, gap: 7 },
  flex: { flex: 1, minWidth: 0 },
  sectionTitle: { color: colors.ink, fontWeight: "700", fontSize: 16 },
});

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 15, minHeight: 60, borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.panel },
  brandMark: { width: 34, height: 34, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
  brand: { fontSize: 25, fontWeight: "800", color: colors.ink, letterSpacing: -1.2 },
  title: { color: colors.ink, fontWeight: "800", fontSize: 32, letterSpacing: -1.1 },
  content: { padding: 15, paddingBottom: 28, gap: 15, width: "100%", maxWidth: 680, alignSelf: "center" },
  card: { padding: 14, borderRadius: 14, backgroundColor: colors.panel, borderColor: colors.line, borderWidth: 1, gap: 11 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 2 },
  cardTitle: { color: colors.ink, fontWeight: "700", fontSize: 19, letterSpacing: -0.4 },
  feature: { width: 39, height: 39, borderRadius: 10, backgroundColor: colors.accentDark, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#36584c" },
  label: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  field: { minWidth: 0, gap: 5 },
  input: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 9, backgroundColor: colors.inset, color: colors.ink, borderColor: colors.line, borderWidth: 1, borderRadius: 8, fontSize: 15 },
  multiline: { minHeight: 100, textAlignVertical: "top" },
  invalid: { borderColor: colors.error },
  choice: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5 },
  scrim: { position: "absolute", inset: 0, backgroundColor: "#0009" },
  sheet: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: colors.panel, padding: 16, paddingBottom: 31, borderTopLeftRadius: 15, borderTopRightRadius: 15, borderWidth: 1, borderColor: colors.line, gap: 8 },
  option: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 4 },
  button: { minHeight: 44, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderColor: colors.line, borderWidth: 1, backgroundColor: colors.raised, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  textButton: { backgroundColor: "transparent", borderColor: "transparent", paddingHorizontal: 0 },
  faded: { opacity: 0.55 },
  buttonText: { fontSize: 13, color: colors.ink, fontWeight: "600" },
  primaryText: { color: colors.accentInk },
  textButtonText: { color: colors.accent },
  notice: { borderColor: "#3b5151", borderWidth: 1, borderRadius: 8, backgroundColor: "#202e30", padding: 9 },
  errorNotice: { backgroundColor: "#36292c", borderColor: "#64454c" },
  errorText: { fontSize: 13, color: colors.error },
  metric: { flex: 1, padding: 8, borderRadius: 8, backgroundColor: colors.inset, gap: 3 },
  metricNumber: { fontSize: 17, fontWeight: "700", color: colors.ink, fontVariant: ["tabular-nums"] },
  chart: { height: 108, backgroundColor: colors.inset, borderRadius: 8, overflow: "hidden" },
  chartGrid: { position: "absolute", left: 4, right: 4, borderTopWidth: 1, borderColor: colors.line },
  chartLine: { position: "absolute", height: 2, borderRadius: 1, backgroundColor: colors.accent },
});
