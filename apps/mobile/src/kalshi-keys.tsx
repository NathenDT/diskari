import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { apiOrigin, mobileAccessToken } from "./context";
import { Button, Card, InlineMessage } from "./ui";

const credentialsUrl = apiOrigin ? `${apiOrigin}/api/kalshi/credentials` : "";

async function requestStatus(signal: AbortSignal, remove = false) {
  const token = await mobileAccessToken();
  signal.throwIfAborted();
  const response = await fetch(credentialsUrl, {
    signal,
    credentials: "omit",
    headers: { Authorization: `Bearer ${token}`, ...(remove ? { "Content-Type": "application/json" } : {}) },
    ...(remove ? { method: "DELETE", body: "{}" } : {}),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.user?.configured !== "boolean") {
    throw new Error(typeof body?.error === "string" ? body.error
      : remove ? "The saved Kalshi key could not be removed." : "Kalshi credentials could not be read.");
  }
  return body.user.configured as boolean;
}

export function KalshiKeys() {
  const focused = useIsFocused();
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const statusRequest = useRef<AbortController | null>(null);
  const removal = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!credentialsUrl || !focused || removal.current) return;
    const request = new AbortController();
    statusRequest.current = request;
    void requestStatus(request.signal).then((status) => {
      if (!request.signal.aborted && !removal.current) setConfigured(status);
    }).catch(() => {
      // The panel only applies to accounts with an existing key.
    });
    return () => request.abort();
  }, [focused]);
  useEffect(() => () => removal.current?.abort(), []);

  async function remove() {
    if (removal.current) return;
    statusRequest.current?.abort();
    const request = new AbortController();
    removal.current = request;
    setBusy(true);
    setError("");
    try {
      const status = await requestStatus(request.signal, true);
      if (!request.signal.aborted) setConfigured(status);
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "The saved Kalshi key could not be removed.");
    } finally {
      removal.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  if (!configured) return null;
  return <Card title="Saved Kalshi key" note="Paper trading uses public market data." icon="key-outline">
    {error !== "" && <InlineMessage error>{error}</InlineMessage>}
    <Button disabled={busy} onPress={() => void remove()}>{busy ? "Removing saved key…" : "Remove saved key"}</Button>
  </Card>;
}
