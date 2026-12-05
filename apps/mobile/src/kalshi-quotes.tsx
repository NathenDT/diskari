import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, Platform, View } from "react-native";
import type { KalshiSeriesSnapshot } from "@diskari/core";
import { kalshiQuotePreview, requestKalshiMarket } from "@diskari/workspace";
import { mobileAccessToken, paperTargetUrl } from "./context";
import { colors, InlineMessage, Label, layout, Metric } from "./ui";

export function useKalshiSnapshot(series: string, { compact = false, reload = 0 } = {}) {
  const focused = useIsFocused();
  const [state, setState] = useState<{ series: string; snapshot: KalshiSeriesSnapshot | null; error: string }>();

  useEffect(() => {
    if (!paperTargetUrl || !series || !focused) return;
    let pending: AbortController | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;

    async function load() {
      if (pending) return;
      const request = new AbortController();
      pending = request;
      function showError(error: string) {
        setState((previous) => ({ series, snapshot: previous?.series === series ? previous.snapshot : null, error }));
      }
      const timeout = setTimeout(() => {
        request.abort();
        if (pending === request) {
          pending = null;
          showError("Kalshi market lookup timed out. Try again.");
        }
      }, 15_000);
      try {
        const token = await mobileAccessToken();
        if (request.signal.aborted) return;
        const body = await requestKalshiMarket(paperTargetUrl, { series, ...(compact ? { snapshot: "quote" } : {}) },
          request.signal, token);
        if (!("configured" in body)) throw new Error("The Kalshi market could not be loaded.");
        if (!request.signal.aborted) setState({ series, snapshot: body, error: "" });
      } catch (cause) {
        if (!request.signal.aborted) {
          showError(cause instanceof Error ? cause.message : "The Kalshi market could not be loaded.");
        }
      } finally {
        clearTimeout(timeout);
        if (pending === request) pending = null;
      }
    }

    function stop() {
      clearInterval(timer);
      timer = undefined;
      pending?.abort();
      pending = null;
    }

    function start() {
      if (timer !== undefined) return;
      void load();
      timer = setInterval(() => void load(), compact ? 15_000 : 5_000);
    }

    if (Platform.OS === "web") {
      const onVisibility = () => document.visibilityState === "hidden" ? stop() : start();
      document.addEventListener("visibilitychange", onVisibility);
      onVisibility();
      return () => { document.removeEventListener("visibilitychange", onVisibility); stop(); };
    }
    const subscription = AppState.addEventListener("change", (status) => status === "active" ? start() : stop());
    if (AppState.currentState === "active" || AppState.currentState === null) start();
    return () => { subscription.remove(); stop(); };
  }, [compact, focused, reload, series]);

  return {
    snapshot: state?.series === series ? state.snapshot : null,
    error: state?.series === series ? state.error : "",
  };
}

export function KalshiQuotes({ series, snapshot, error, showSignal }: {
  series: string; snapshot: KalshiSeriesSnapshot | null; error: string; showSignal?: boolean;
}) {
  if (!paperTargetUrl) return <InlineMessage>Kalshi lookup is unavailable. The app server is not configured.</InlineMessage>;
  if (snapshot?.configured === false) return <InlineMessage>Live Kalshi markets are not configured for this app.</InlineMessage>;
  const quote = kalshiQuotePreview(snapshot?.configured ? snapshot.current : null, showSignal);
  return <>
    {error !== "" && <InlineMessage error>{error}</InlineMessage>}
    {quote ? <>
      <Label muted>{quote.title} · {quote.timeToClose}</Label>
      <View style={layout.metrics}>
        <Metric name="YES bid / ask" value={quote.yes} tint={quote.signal === "yes" ? colors.accent : undefined} />
        <Metric name="NO bid / ask" value={quote.no} tint={quote.signal === "no" ? colors.accent : undefined} />
      </View>
      {quote.signalText && <Label>{quote.signalText}</Label>}
    </> : series && !error && <Label muted>{snapshot ? `No open contract in ${series}.` : `Loading ${series}…`}</Label>}
  </>;
}

export function ChatKalshiQuote({ series }: { series: string }) {
  const { snapshot, error } = useKalshiSnapshot(series, { compact: true });
  return <View style={layout.inset}>
    <Label>{series} · Kalshi quote snapshot</Label>
    <KalshiQuotes series={series} snapshot={snapshot} error={error} />
  </View>;
}
