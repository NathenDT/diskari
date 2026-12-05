import { useEffect, useRef, useState } from "react";
import { kalshiMarketChoices, requestKalshiMarket } from "@diskari/workspace";
import type { Market } from "@diskari/core";
import { View } from "react-native";
import { mobileAccessToken, paperTargetUrl } from "./context";
import { KalshiQuotes, useKalshiSnapshot } from "./kalshi-quotes";
import { Button, Choice, Field, InlineMessage, Label, layout } from "./ui";

export function ReplayKalshi({ preset, showSignal, onLoad }: { preset: string; showSignal: boolean; onLoad: (market: Market) => void }) {
  const [series, setSeries] = useState(preset);
  const [draft, setDraft] = useState(preset);
  const [reload, setReload] = useState(0);
  const [selected, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const { snapshot, error: quoteError } = useKalshiSnapshot(series, { reload });
  const choices = kalshiMarketChoices(snapshot);
  const ticker = choices.some((choice) => choice.value === selected) ? selected : choices[0]?.value ?? "";

  function cancelHistory() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setError("");
  }

  function loadSeries() {
    cancelHistory();
    select("");
    setSeries(draft.trim().toUpperCase());
    setReload((value) => value + 1);
  }

  async function loadHistory() {
    if (!ticker || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const token = await mobileAccessToken();
      if (request.signal.aborted) return;
      const body = await requestKalshiMarket(paperTargetUrl, { ticker }, request.signal, token);
      if (request.signal.aborted) return;
      if (!("market" in body) || !body.market) throw new Error("That market history could not be loaded.");
      onLoad(body.market);
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "That market history could not be loaded.");
    } finally {
      if (pending.current === request && !request.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  if (!paperTargetUrl) return <InlineMessage>Kalshi lookup is unavailable. The app server is not configured.</InlineMessage>;
  return <View style={layout.inset}>
    <Label muted>Load recent or open contracts from a Kalshi series</Label>
    <Field label="Series ticker" autoCapitalize="characters" placeholder="e.g. KXBTC15M" value={draft} onChangeText={(next) => {
      cancelHistory();
      setSeries("");
      setDraft(next);
    }} />
    <Button disabled={!draft.trim()} onPress={loadSeries}>Load series</Button>
    <KalshiQuotes series={series} snapshot={snapshot} error={quoteError} showSignal={showSignal} />
    {error !== "" && <InlineMessage error>{error}</InlineMessage>}
    {choices.length > 0 && <>
      <Choice label="Market window" value={ticker} choices={choices} onChange={(next) => { cancelHistory(); select(next); }} />
      <Button disabled={!ticker || busy} onPress={() => void loadHistory()}>
        {busy ? "Loading history…" : "Load into replay"}
      </Button>
    </>}
  </View>;
}
