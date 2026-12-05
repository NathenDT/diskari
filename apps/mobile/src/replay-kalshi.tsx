import { useEffect, useRef, useState } from "react";
import { kalshiMarketChoices, requestKalshiMarket } from "@diskari/workspace";
import type { KalshiSeriesSnapshot, Market } from "@diskari/core";
import { View } from "react-native";
import { paperTargetUrl } from "./context";
import { supabase } from "./supabase";
import { Button, Choice, Field, InlineMessage, Label, layout } from "./ui";

export function ReplayKalshi({ preset, onLoad }: { preset: string; onLoad: (market: Market) => void }) {
  const [series, setSeries] = useState(preset);
  const [snapshot, setSnapshot] = useState<KalshiSeriesSnapshot | null>(null);
  const [ticker, setTicker] = useState("");
  const [busy, setBusy] = useState<"series" | "ticker" | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setBusy(null);
    setError("");
  }

  async function load(kind: "series" | "ticker") {
    cancel();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(kind);
    if (kind === "series") {
      setSnapshot(null);
      setTicker("");
    }
    try {
      const session = await supabase?.auth.getSession();
      const bearer = session?.data.session?.access_token;
      if (!bearer) throw new Error("Sign in to load Kalshi markets.");
      if (controller.signal.aborted) return;
      const body = await requestKalshiMarket(paperTargetUrl, kind === "series" ? { series: series.trim().toUpperCase() } : { ticker },
        controller.signal, bearer);
      if (controller.signal.aborted) return;
      if ("configured" in body && (kind === "series" || !body.configured)) {
        setSnapshot(body);
        setTicker(kalshiMarketChoices(body)[0]?.value ?? "");
      } else if (kind === "ticker" && "market" in body && body.market) {
        onLoad(body.market);
      } else {
        throw new Error("The Kalshi market could not be loaded.");
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "The Kalshi market could not be loaded.");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(null);
      }
    }
  }

  const choices = kalshiMarketChoices(snapshot);
  if (!paperTargetUrl) return <InlineMessage>Kalshi lookup is unavailable. The app server is not configured.</InlineMessage>;
  return <View style={layout.inset}>
    <Label muted>Load recent or open contracts from a Kalshi series</Label>
    <Field label="Series ticker" autoCapitalize="characters" placeholder="e.g. KXBTC15M" value={series} onChangeText={(next) => {
      cancel();
      setSnapshot(null);
      setTicker("");
      setSeries(next);
    }} />
    <Button disabled={!series.trim() || busy !== null} onPress={() => void load("series")}>
      {busy === "series" ? "Loading series…" : "Load series"}
    </Button>
    {error !== "" && <InlineMessage error>{error}</InlineMessage>}
    {snapshot?.configured === false && <InlineMessage>Live Kalshi markets are not configured for this app.</InlineMessage>}
    {snapshot?.configured && choices.length === 0 && <Label muted>No available contracts in {snapshot.series}</Label>}
    {choices.length > 0 && <>
      <Choice label="Market window" value={ticker} choices={choices} onChange={(next) => { cancel(); setTicker(next); }} />
      <Button disabled={!ticker || busy !== null} onPress={() => void load("ticker")}>
        {busy === "ticker" ? "Loading history…" : "Load into replay"}
      </Button>
    </>}
  </View>;
}
