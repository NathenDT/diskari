"use client";

import { sharedPostPath } from "@diskari/core";
import { useState } from "react";

export function FeedPublicLink({ postId, enabled, onChange }: {
  postId: string;
  enabled: boolean;
  onChange: (enabled: boolean) => Promise<boolean>;
}) {
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [manualUrl, setManualUrl] = useState("");

  async function toggle() {
    setSaving(true);
    setManualUrl("");
    const changed = await onChange(!enabled);
    setStatus(changed ? (enabled ? "Public link disabled." : "Public link enabled.") : "Couldn’t change the public link.");
    setSaving(false);
  }

  async function copy() {
    const url = new URL(sharedPostPath(postId), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Link copied.");
    } catch {
      setManualUrl(url);
      setStatus("Select and copy the public link.");
    }
  }

  return <details className="feed-follow-up">
    <summary>Public link{enabled ? " · On" : ""}</summary>
    <p>Anyone with the link can see the caption, published rules, attribution, and any attached results.</p>
    <div className="button-row">
      {enabled && <button type="button" className="primary-button" disabled={saving} onClick={copy}>Copy public link</button>}
      <button type="button" className="secondary-button" disabled={saving} onClick={toggle}>
        {enabled ? "Disable public link" : "Enable public link"}
      </button>
    </div>
    {enabled && manualUrl && <input aria-label="Public link" readOnly value={manualUrl} onFocus={(event) => event.currentTarget.select()} />}
    {status && <p role="status">{status}</p>}
  </details>;
}
