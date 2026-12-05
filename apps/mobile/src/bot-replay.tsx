import { formatMoney, formatUtcInput } from "@diskari/core";
import type { ChatReplayState, ReplayInput } from "@diskari/workspace";
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { Button, Card, colors, InlineMessage, Label, layout, Metric } from "./ui";

function Details({ label, children }: { label: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={layout.inset}>
    <Button variant="text" icon={expanded ? "chevron-up" : "chevron-down"} expanded={expanded}
      onPress={() => setExpanded((value) => !value)}>{label}</Button>
    {expanded && children}
  </View>;
}

export function BotReplay({ state, retry }: { state?: ChatReplayState; retry: (input: ReplayInput) => void }) {
  if (!state) return <Label muted>Replay details are unavailable on this device.</Label>;
  if (state.status === "loading") return <InlineMessage>Replaying settled Kalshi markets…</InlineMessage>;
  if (state.status === "error") return <View style={layout.inset}>
    <InlineMessage error>{state.message}</InlineMessage>
    <Button onPress={() => retry(state.input)}>Retry replay</Button>
  </View>;

  const { summary, input } = state;
  const pnl = summary.markets.reduce((total, market) => total + market.netPnl, 0);
  const fills = summary.markets.reduce((total, market) => total + market.fills, 0);
  return <Card title="Historical replay" icon="time-outline"
    note={`${summary.target.ticker} · ${summary.markets.length} ${summary.markets.length === 1 ? "market" : "markets"} replayed`}>
    {summary.markets.length > 0 ? <>
      <View style={layout.metrics}>
        <Metric name="Simulated net P&L" value={formatMoney(pnl, true)} tint={pnl < 0 ? colors.error : colors.accent} />
        <Metric name="Simulated fills" value={String(fills)} />
      </View>
      {summary.markets.map((market) => <Details key={market.ticker} label={`${market.ticker} · ${formatMoney(market.netPnl, true)}`}>
        <Label>{market.title}</Label>
        <Label muted>{formatUtcInput(market.from).replace("T", " ")} – {formatUtcInput(market.to).replace("T", " ")} UTC</Label>
        <Label muted>Settled {market.outcome.toUpperCase()} · {market.fills} {market.fills === 1 ? "fill" : "fills"} · {formatMoney(market.drawdown)} max drawdown</Label>
      </Details>)}
    </> : <Label>No usable settled market history was available.</Label>}
    {summary.skipped.length > 0 && <Details label={`${summary.skipped.length} ${summary.skipped.length === 1 ? "market" : "markets"} skipped`}>
      {summary.skipped.map(({ ticker, reason }) => <Label key={ticker}>{ticker} · {reason}</Label>)}
    </Details>}
    <Label muted>One-minute Kalshi bid/ask candles. Fills use the next available quote. Each market starts with {formatMoney(summary.cash)} in simulated cash and a {formatMoney(summary.fee)} fee per contract fill.</Label>
    {input && (!summary.markets.length || summary.skipped.length > 0) &&
      <Button onPress={() => retry(input)}>Retry replay</Button>}
  </Card>;
}
