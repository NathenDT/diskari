import { sharedPostPath } from "@diskari/core";
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import { apiOrigin } from "./context";
import { Button, InlineMessage, Label, layout } from "./ui";

export function FeedPublicLink({ postId, enabled, onChange }: {
  postId: string;
  enabled: boolean;
  onChange: (enabled: boolean) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function toggle() {
    setBusy(true);
    setStatus("");
    setError("");
    const changed = await onChange(!enabled);
    if (!changed) setError("Couldn’t change the public link.");
    setBusy(false);
  }

  async function share() {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (!apiOrigin) throw new Error("Missing public web origin");
      const url = new URL(sharedPostPath(postId), apiOrigin).href;
      if (Platform.OS === "web") {
        if (navigator.share) await navigator.share({ url });
        else {
          await navigator.clipboard.writeText(url);
          setStatus("Link copied.");
        }
      } else await Share.share(Platform.OS === "ios" ? { url } : { message: url });
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === "AbortError")) setError("Couldn’t share the public link.");
    } finally {
      setBusy(false);
    }
  }

  return <View style={layout.stack}>
    <Button variant="text" expanded={expanded} onPress={() => setExpanded(!expanded)}>{enabled ? "Public link · On" : "Public link"}</Button>
    {expanded && <>
      <Label muted>Anyone with the link can see the caption, published rules, attribution, and any attached results.</Label>
      {enabled && <Button variant="primary" icon="share-outline" disabled={busy} onPress={share}>Share public link</Button>}
      <Button disabled={busy} onPress={toggle}>{enabled ? "Disable public link" : "Enable public link"}</Button>
      {error ? <InlineMessage error>{error}</InlineMessage> : null}
      {status ? <InlineMessage>{status}</InlineMessage> : null}
    </>}
  </View>;
}
