"use client";

import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";

export function KalshiKeys() {
  const [configured, setConfigured] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/kalshi/credentials");
        if (!response?.ok) return;
        const body = await response.json() as { user?: { configured?: boolean } };
        if (active && body.user?.configured) setConfigured(true);
      } catch {
        // This panel only applies to accounts with old credentials.
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/kalshi/credentials", {
        method: "DELETE", headers: { "content-type": "application/json" }, body: "{}",
      });
      if (!response.ok) throw new Error("The saved Kalshi key could not be removed.");
      setConfigured(false);
    } catch {
      setError("The saved Kalshi key could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  if (!configured) return null;
  return <section className="panel account-panel">
    <div className="panel-heading">
      <span className="feature-icon"><KeyRound size={16} aria-hidden="true" /></span>
      <div>
        <h2>Saved Kalshi key</h2>
        <p>Paper trading uses public market data.</p>
      </div>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
    <button className="secondary-button" type="button" disabled={busy} onClick={() => void remove()}>Remove saved key</button>
  </section>;
}
