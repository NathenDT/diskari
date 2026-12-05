import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import {
  KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
  Text, TextInput, useWindowDimensions, View, type ColorValue, type StyleProp, type TextInputProps, type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  dollarUnits, formatMoney, sampleReplayChart, sideLabel, type EquityPoint, type PaperReturnSnapshot,
  type ReplayChartData, type StrategySpec,
} from "@diskari/core";
import { snapshotReturnChart, type PaperReturnChartData } from "@diskari/workspace";

export const colors = {
  bg: "#151716", sidebar: "#111312", panel: "#1c1f1d", inset: "#161917", raised: "#262a27",
  line: "#343a35", control: "#555e57", ink: "#f1f3ee", muted: "#b1b9b2", dim: "#959f98",
  accent: "#8de0bb", accentInk: "#12261b", warning: "#e5c28f", error: "#f0a6ae",
};

export const fonts = {
  body: "Inter_400Regular",
  medium: "Inter_500Medium",
  strong: "Inter_600SemiBold",
  heading: "SpaceGrotesk_500Medium",
};

export type IconName = keyof typeof Ionicons.glyphMap;
export function Icon({ name, size = 18, color = colors.accent }: { name: IconName; size?: number; color?: ColorValue }) {
  return <Ionicons name={name} size={size} accessible={false} accessibilityElementsHidden importantForAccessibility="no" aria-hidden color={typeof color === "number" || color === null ? colors.accent : color} />;
}

export function Label({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return <Text style={muted ? styles.muted : styles.label}>{children}</Text>;
}
export function InlineMessage({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <View style={[styles.notice, error && styles.errorNotice]} accessibilityLiveRegion="polite">
    <Text style={error ? styles.errorText : styles.label}>{children}</Text>
  </View>;
}

export function Button({ children, icon, onPress, disabled, expanded, variant = "secondary", style }: {
  children: string; icon?: IconName; onPress: () => void; disabled?: boolean; variant?: "primary" | "secondary" | "text" | "danger";
  style?: StyleProp<ViewStyle>; expanded?: boolean;
}) {
  const main = variant === "primary";
  const danger = variant === "danger";
  const transparent = variant === "text";
  return <Pressable accessibilityRole="button" accessibilityLabel={children} accessibilityState={{ disabled, expanded }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, main && styles.primary, danger && styles.danger, transparent && styles.textButton, pressed && styles.faded, disabled && styles.disabled, style]}>
    {icon && <Icon name={icon} size={17} color={disabled ? colors.dim : main ? colors.accentInk : colors.muted} />}
    <Text style={[styles.buttonText, main && styles.primaryText, danger && styles.dangerText, transparent && styles.textButtonText, disabled && styles.disabledText]}>{children}</Text>
  </Pressable>;
}

export function IconButton({ label, icon, onPress, disabled, primary = false }: {
  label: string; icon: IconName; onPress: () => void; disabled?: boolean; primary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [
      styles.iconButton, primary && styles.primary, pressed && styles.faded, disabled && styles.disabled,
    ]}>
    <Icon name={icon} color={disabled ? colors.dim : primary ? colors.accentInk : colors.muted} />
  </Pressable>;
}

export function Brand() {
  return <View style={styles.brandRow}><Icon name="pulse" size={25} /><Text style={styles.brand}>Diskari</Text></View>;
}

export function Heading({ title, subtitle }: { title: string; subtitle?: string }) {
  return <View style={styles.heading}>
    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    {subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
  </View>;
}

export function SideTag({ side }: { side: StrategySpec["side"] }) {
  const tint = side === "yes" ? colors.accent : side === "no" ? colors.error : colors.warning;
  return <View style={styles.tag}>
    <View style={[styles.tagDot, { backgroundColor: tint }]} />
    <Text style={[styles.tagText, { color: tint }]}>{sideLabel(side)}</Text>
  </View>;
}

export function Field({ label, error, ...props }: TextInputProps & { label: string; error?: string }) {
  return <View style={styles.field}>
    <Label>{label}</Label>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.dim} autoCorrect={false} {...props}
      style={[styles.input, props.multiline && styles.multiline, error ? styles.invalid : undefined, props.style]} />
    {error ? <Text style={styles.errorText}>{error}</Text> : null}
  </View>;
}

export function Choice<T extends string | number>({ label, value, choices, onChange }: {
  label: string; value: T; choices: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  const [opened, setOpened] = useState(false);
  const selected = choices.find((item) => item.value === value)?.label;
  return <View style={styles.field}>
    <Label>{label}</Label>
    <Pressable accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ expanded: opened }}
      accessibilityValue={{ text: selected ?? "" }}
      style={[styles.input, styles.choice]} onPress={() => setOpened(true)}>
      <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>{selected ?? "Select"}</Text>
      <Icon name="chevron-down" size={15} color={colors.muted} />
    </Pressable>
    <Modal visible={opened} transparent animationType="fade" onRequestClose={() => setOpened(false)}>
      <Pressable accessibilityLabel="Close options" style={styles.scrim} onPress={() => setOpened(false)} />
      <SafeAreaView edges={["bottom", "left", "right"]} style={styles.sheet} accessibilityViewIsModal>
        <Text style={styles.cardTitle}>{label}</Text>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 330 }}>
          {choices.map((item) => <Pressable key={item.value} style={styles.option} accessibilityRole="button"
            accessibilityState={{ selected: item.value === value }} onPress={() => { onChange(item.value); setOpened(false); }}>
            <Label>{item.label}</Label>{item.value === value && <Icon name="checkmark" />}
          </Pressable>)}
        </ScrollView>
        <Button variant="text" onPress={() => setOpened(false)}>Cancel</Button>
      </SafeAreaView>
    </Modal>
  </View>;
}

export function Card({ title, note, icon, children, right }: {
  title: string; note?: string; icon?: IconName; children: ReactNode; right?: ReactNode;
}) {
  return <View style={[layout.panel, styles.card]}>
    <View style={styles.cardHead}>
      {icon && <View style={styles.feature}><Icon name={icon} size={17} color={colors.muted} /></View>}
      <View style={{ flex: 1, gap: 3 }}><Text accessibilityRole="header" style={styles.cardTitle}>{title}</Text>{note ? <Label muted>{note}</Label> : null}</View>
      {right}
    </View>
    {children}
  </View>;
}

export function Page({ title, subtitle, children, brand = false, standalone = false, scrollRef, contentStyle }: {
  title?: string; subtitle?: string; children: ReactNode; brand?: boolean; standalone?: boolean;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>; contentStyle?: StyleProp<ViewStyle>;
}) {
  return <SafeAreaView edges={standalone ? ["top", "left", "right", "bottom"] : ["top", "left", "right"]} style={layout.page}>
    <KeyboardAvoidingView collapsable={false} style={layout.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={[layout.content, contentStyle]}>
        {brand && <View style={styles.brandHeader}><Brand /></View>}
        {title && <Heading title={title} subtitle={subtitle} />}
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

export function Metric({ name, value, tint }: { name: string; value: string; tint?: string }) {
  return <View style={styles.metric}><Label muted>{name}</Label><Text style={[styles.metricNumber, tint ? { color: tint } : undefined]}>{value}</Text></View>;
}

function ChartSegment({ x1, y1, x2, y2, color }: { x1: number; y1: number; x2: number; y2: number; color?: string }) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  return <View style={[styles.chartLine, {
    ...(color ? { backgroundColor: color } : {}),
    left: (x1 + x2 - length) / 2, top: (y1 + y2) / 2, width: length + 1,
    transform: [{ rotate: `${Math.atan2(y2 - y1, x2 - x1)}rad` }],
  }]} />;
}

export function NativePaperReturnChart({ chart }: { chart: PaperReturnChartData }) {
  const [width, setWidth] = useState(0);
  const height = 124;
  const x = (percent: number) => 4 + percent / 100 * (width - 8);
  const y = (percent: number) => 6 + percent / 100 * (height - 12);
  const last = chart.points[chart.points.length - 1];
  return <View style={styles.returnChart}>
    <View style={layout.between}>
      <Text accessibilityRole="header" style={layout.sectionTitle}>Return over time</Text>
      <Text style={styles.metricNumber}>{chart.latest}</Text>
    </View>
    <View accessible accessibilityRole="image" accessibilityLabel={`Paper return over time, latest ${chart.latest}`} style={styles.returnChart}>
      <View style={styles.returnPlotRow}>
        <View style={[styles.chart, layout.flex, { height }]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {[0, 50, 100].map((tick) => <View key={tick} style={[styles.chartGrid, { top: y(tick) }, tick === 50 && styles.chartZero]} />)}
          {width > 10 && chart.points.slice(1).map(([right, bottom], index) => {
            const [left, top] = chart.points[index];
            return <ChartSegment key={index} x1={x(left)} y1={y(top)} x2={x(right)} y2={y(bottom)} />;
          })}
          {width > 10 && <View style={[styles.chartEnd, { left: x(last[0]) - 3, top: y(last[1]) - 3 }]} />}
        </View>
        <View style={styles.returnAxis}>{chart.ticks.map((tick) => <Text key={tick} style={styles.chartTick}>{tick}</Text>)}</View>
      </View>
      <View style={layout.between}>{chart.times.map((time, index) => <Text key={index} style={styles.chartTick}>{time}</Text>)}</View>
    </View>
  </View>;
}

export function PaperReturnMini({ snapshot, inactive = false, wide = false }: {
  snapshot: PaperReturnSnapshot; inactive?: boolean; wide?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const chart = snapshotReturnChart(snapshot);
  if (!chart) return null;
  const ink = snapshot.points.at(-1)![1] < 0 ? colors.error : colors.accent;
  const line = inactive ? colors.dim : ink;
  const plotWidth = wide ? width : 74;
  const height = wide ? 60 : 24;
  const x = (value: number) => 2 + value / 100 * Math.max(0, plotWidth - 4);
  const y = (value: number) => 2 + value / 100 * (height - 4);
  const [lastX, lastY] = chart.points.at(-1)!;
  const value = <Text style={{ color: ink, fontFamily: fonts.strong, fontSize: wide ? 20 : 15, fontVariant: ["tabular-nums"] }}>{chart.latest}</Text>;
  return <View accessible accessibilityRole="image" accessibilityLabel={`Simulated paper return ${chart.latest}, version ${snapshot.revisionNumber}`}
    style={[wide ? layout.stack : styles.returnMini, { gap: wide ? 8 : 2 }]}>
    {wide ? <View style={layout.between}>
      <View style={layout.flex}><Label>Simulated paper return</Label><Label muted>Version {snapshot.revisionNumber}</Label></View>
      {value}
    </View> : value}
    <View style={{ width: wide ? "100%" : plotWidth, height }}
      onLayout={wide ? (event) => setWidth(event.nativeEvent.layout.width) : undefined}>
      <View style={[styles.chartZero, { position: "absolute", top: height / 2, width: "100%" }]} />
      {plotWidth > 4 && chart.points.slice(1).map(([right, bottom], index) => {
        const [left, top] = chart.points[index];
        return <ChartSegment key={index} x1={x(left)} y1={y(top)} x2={x(right)} y2={y(bottom)} color={line} />;
      })}
      {plotWidth > 4 && chart.points.length === 1 && <View style={[styles.chartEnd, { backgroundColor: line, left: x(lastX) - 3, top: y(lastY) - 3 }]} />}
    </View>
  </View>;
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
      return <ChartSegment key={point.time} x1={x(previous.time)} y1={y(previous.equity)} x2={x(point.time)} y2={y(point.equity)} />;
    })}
  </View>;
}

export function NativeReplayChart({ chart }: { chart: ReplayChartData }) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const points = useMemo(() => sampleReplayChart(chart.points), [chart.points]);
  const height = 148 * Math.max(1, fontScale);
  const x = (position: number) => 4 + position / 100 * Math.max(0, width - 8);
  const y = (position: number) => position * height / 100;
  const last = points.at(-1);
  const widest = chart.values.reduce((label, tick) => tick.label.length > label.length ? tick.label : label, "");

  return <View accessibilityRole="image" accessibilityLabel={chart.label} accessible>
    <View aria-hidden style={styles.replayChartRow}>
      <View style={styles.replayChartLabels}>
        <View style={{ height }}>
          <Text style={[styles.replayChartText, styles.replayChartSizer]}>{widest}</Text>
          {chart.values.map(({ value, label, position }) => <Text key={value} numberOfLines={1}
            style={[styles.replayChartText, styles.replayChartTick, { top: y(position) - 8 * fontScale }]}>{label}</Text>)}
        </View>
        <Text style={styles.replayChartText}>UTC</Text>
      </View>
      <View style={layout.flex}>
        <View style={[styles.replayChartPlot, { height }]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {chart.values.map(({ value, position }) => <View key={value} style={[
            value === 0 ? styles.replayChartZero : styles.chartGrid, { top: y(position) },
          ]} />)}
          {width > 10 && points.slice(1).map(([left, top], index) => (
            <ChartSegment key={index} x1={x(points[index][0])} y1={y(points[index][1])} x2={x(left)} y2={y(top)} />
          ))}
          {width > 10 && last && <View style={[styles.replayChartEnd, { left: x(last[0]) - 3, top: y(last[1]) - 3 }]} />}
        </View>
        <View style={styles.replayChartTimes}>
          {chart.times.map((time) => <Text key={time} style={styles.replayChartText}>{time}</Text>)}
        </View>
      </View>
    </View>
  </View>;
}

export const layout = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 16, paddingTop: 24, paddingBottom: 24, gap: 16, width: "100%", maxWidth: 680, alignSelf: "center" },
  panel: { borderWidth: 1, borderColor: colors.line, borderRadius: 16, backgroundColor: colors.panel },
  stack: { gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  divider: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10, gap: 8 },
  inset: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, backgroundColor: colors.inset, padding: 12, gap: 7 },
  flex: { flex: 1, minWidth: 0 },
  sectionTitle: { color: colors.ink, fontFamily: fonts.heading, fontSize: 18 },
});

const styles = StyleSheet.create({
  returnMini: { alignItems: "flex-end" },
  replayChartRow: { flexDirection: "row", gap: 8, paddingVertical: 4 },
  replayChartLabels: { gap: 4, alignItems: "flex-end" },
  replayChartPlot: { position: "relative" },
  replayChartSizer: { opacity: 0 },
  replayChartTick: { position: "absolute", right: 0 },
  replayChartText: { color: colors.dim, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 11, lineHeight: 16 },
  replayChartTimes: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 8, paddingTop: 4 },
  replayChartZero: { position: "absolute", left: 0, right: 0, borderTopWidth: 1, borderStyle: "dashed", borderColor: colors.dim },
  replayChartEnd: { position: "absolute", width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  brandHeader: { borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: 16 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  brand: { fontSize: 22, fontFamily: fonts.heading, color: colors.ink },
  heading: { gap: 4, paddingBottom: 4 },
  title: { color: colors.ink, fontFamily: fonts.heading, fontSize: 32, letterSpacing: -0.65, lineHeight: 36 },
  subtitle: { color: colors.muted, fontFamily: fonts.body, fontSize: 14, lineHeight: 21 },
  card: { padding: 16, gap: 12 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 4 },
  cardTitle: { color: colors.ink, fontFamily: fonts.heading, fontSize: 20, lineHeight: 24 },
  feature: { width: 36, height: 36, borderRadius: 8, backgroundColor: colors.inset, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.line },
  tag: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 24, paddingHorizontal: 7, borderRadius: 4, borderWidth: 1, borderColor: colors.line },
  tagDot: { width: 6, height: 6, borderRadius: 3 },
  tagText: { fontFamily: fonts.medium, fontSize: 12 },
  label: { color: colors.ink, fontFamily: fonts.body, fontSize: 14, lineHeight: 21 },
  muted: { color: colors.muted, fontFamily: fonts.body, fontSize: 13, lineHeight: 19 },
  field: { minWidth: 0, gap: 6 },
  input: { minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: colors.inset, color: colors.ink, borderColor: colors.control, borderWidth: 1, borderRadius: 8, fontFamily: fonts.body, fontSize: 16 },
  multiline: { minHeight: 100, textAlignVertical: "top" },
  invalid: { borderColor: colors.error },
  choice: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5 },
  scrim: { position: "absolute", inset: 0, backgroundColor: "#0009" },
  sheet: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: colors.panel, padding: 16, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderWidth: 1, borderColor: colors.line, gap: 8 },
  option: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 4 },
  button: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderColor: colors.line, borderWidth: 1, backgroundColor: colors.panel, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  iconButton: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  textButton: { backgroundColor: "transparent", borderColor: "transparent", paddingHorizontal: 0 },
  faded: { opacity: 0.72 },
  disabled: { backgroundColor: colors.raised, borderColor: colors.line },
  disabledText: { color: colors.dim },
  buttonText: { fontSize: 13, color: colors.ink, fontFamily: fonts.medium, flexShrink: 1 },
  danger: { backgroundColor: colors.error, borderColor: colors.error },
  dangerText: { color: "#26171b" },
  primaryText: { color: colors.accentInk },
  textButtonText: { color: colors.accent },
  notice: { borderColor: colors.line, borderWidth: 1, borderRadius: 8, backgroundColor: colors.inset, padding: 9 },
  errorNotice: { backgroundColor: "#2e2022", borderColor: "#63454a" },
  errorText: { fontFamily: fonts.body, fontSize: 13, color: colors.error },
  metric: { flex: 1, minWidth: 88, padding: 8, borderRadius: 8, backgroundColor: colors.inset, gap: 3 },
  metricNumber: { fontSize: 17, fontFamily: fonts.medium, color: colors.ink, fontVariant: ["tabular-nums"] },
  chart: { height: 108, backgroundColor: colors.inset, borderRadius: 8, overflow: "hidden" },
  chartGrid: { position: "absolute", left: 4, right: 4, borderTopWidth: 1, borderColor: colors.line },
  chartLine: { position: "absolute", height: 2, borderRadius: 1, backgroundColor: colors.accent },
  chartZero: { borderColor: colors.dim, borderStyle: "dashed" },
  chartEnd: { position: "absolute", width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  returnChart: { gap: 6 },
  returnPlotRow: { flexDirection: "row", gap: 8 },
  returnAxis: { alignItems: "flex-end", justifyContent: "space-between" },
  chartTick: { color: colors.muted, fontFamily: fonts.body, fontSize: 11, fontVariant: ["tabular-nums"] },
});
