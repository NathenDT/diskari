"use client";

import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type KeyStatus = { configured: boolean; keyId: string | null };

function shorten(keyId: string) {
  return keyId.length <= 13 ? keyId : `${keyId.slice(0, 8)}…${keyId.slice(-4)}`;
}

export function KalshiKeys() {
  const [status, setStatus] = useState<KeyStatus>({ configured: false, keyId: null });
  const [keyId, setKeyId] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/kalshi/credentials");
        if (!response) throw new Error("Your Kalshi key could not be loaded.");
        const body = await response.json() as { user?: KeyStatus; error?: string };
        if (!response.ok || !body.user) throw new Error(body.error || "Your Kalshi key could not be loaded.");
        if (active) setStatus(body.user);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Your Kalshi key could not be loaded.");
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/kalshi/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ keyId, privateKey }),
      });
      const body = await response.json() as { user?: KeyStatus; error?: string };
      if (!response.ok || !body.user) throw new Error(body.error || "The key could not be saved.");
      setKeyId("");
      setPrivateKey("");
      setStatus(body.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The key could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/kalshi/credentials", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = await response.json() as { user?: KeyStatus; error?: string };
      if (!response.ok || !body.user) throw new Error(body.error || "The key could not be removed.");
      setStatus(body.user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The key could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel account-panel">
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="panel-heading">
      <span className="feature-icon"><KeyRound size={16} aria-hidden="true" /></span>
      <div>
        <h2>Your Kalshi key</h2>
        <p>Diskari uses this key for market data. All replays are simulated.</p>
      </div>
    </div>
    <p className="key-status">{status.configured && status.keyId ? `Saved · ${shorten(status.keyId)}` : "No key saved"}</p>
    <form className="key-form" onSubmit={submit}>
      <label className="field-label">Your Kalshi key ID
        <input value={keyId} autoComplete="off" spellCheck={false} onChange={(event) => setKeyId(event.target.value)} />
      </label>
      <label className="field-label">Your Kalshi private key
        <textarea className="secret-key" value={privateKey} autoComplete="off" spellCheck={false}
          placeholder="-----BEGIN PRIVATE KEY-----" onChange={(event) => setPrivateKey(event.target.value)} />
      </label>
      <label className="field-label">Your Kalshi key file
        <input type="file" accept=".txt,text/plain" onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          if (file.size > 16_000) return setError("Choose a key file under 16 KB.");
          setPrivateKey(await file.text());
          setError("");
        }} />
      </label>
      <div className="button-row">
        {status.configured && <button className="secondary-button" type="button" disabled={busy} onClick={() => void remove()}>
          Remove your Kalshi key
        </button>}
        <button className="primary-button" disabled={busy || !keyId.trim() || !privateKey.trim()} type="submit">
          {busy ? "Saving…" : "Save your Kalshi key"}
        </button>
      </div>
    </form>
  </section>;
}
