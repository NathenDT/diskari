import { localId, returnsImagePath, type Bot } from "@diskari/workspace";
import { File as CacheFile, Paths } from "expo-file-system";
import { useRouter } from "expo-router";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { useEffect, useState } from "react";
import { Image, Modal, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BotSheet } from "./bot-sheet";
import { apiOrigin, useMobileWorkspace } from "./context";
import { useSession } from "./session";
import { Button, colors, IconButton, InlineMessage, Label, layout } from "./ui";

type Preview = { uri: string; webFile?: File };

function ReturnsPreview({ path, onClose }: { path: string; onClose: () => void }) {
  const { session } = useSession();
  const token = session?.access_token;
  const { height } = useWindowDimensions();
  const [image, setImage] = useState<Preview>();
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    let cached: CacheFile | undefined;
    setImage(undefined);
    void (async () => {
      try {
        if (!apiOrigin || !token) throw new Error("Sign in and connect to Diskari to prepare an image.");
        const response = await fetch(apiOrigin + path, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        if (!response.ok) throw new Error("Couldn’t prepare the returns image.");
        const bytes = await response.arrayBuffer();
        if (controller.signal.aborted) return;
        if (Platform.OS === "web") {
          const webFile = new File([bytes], "diskari-paper-returns.png", { type: "image/png" });
          objectUrl = URL.createObjectURL(webFile);
          setImage({ uri: objectUrl, webFile });
        } else {
          cached = new CacheFile(Paths.cache, `diskari-paper-returns-${localId()}.png`);
          cached.write(new Uint8Array(bytes));
          setImage({ uri: cached.uri });
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t prepare the returns image.");
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (cached?.exists) {
        try { cached.delete(); } catch { /* The operating system can reclaim its cache. */ }
      }
    };
  }, [path, request, token]);

  const webShare = image?.webFile && typeof navigator.share === "function" && navigator.canShare?.({ files: [image.webFile] });
  async function share(preview: Preview) {
    setBusy(true);
    setError("");
    try {
      if (preview.webFile) {
        if (webShare) await navigator.share({ files: [preview.webFile] });
        else {
          const download = document.createElement("a");
          download.href = preview.uri;
          download.download = preview.webFile.name;
          download.click();
        }
      } else {
        if (!await isAvailableAsync()) throw new Error("File sharing is unavailable on this device.");
        await shareAsync(preview.uri, { mimeType: "image/png", UTI: "public.png" });
      }
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === "AbortError")) {
        setError(cause instanceof Error ? cause.message : "Couldn’t share the image.");
      }
    } finally {
      setBusy(false);
    }
  }

  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={[layout.page, styles.preview]}>
      <View style={layout.between}>
        <Label>Share returns image</Label>
        <IconButton label="Close share" icon="close" onPress={onClose} disabled={busy} />
      </View>
      <View style={styles.media}>
        {image ? <Image source={{ uri: image.uri }} style={{ width: "100%", height: height * 0.63 }}
          resizeMode="contain" accessibilityLabel="Shareable chart showing this bot’s simulated paper return" />
          : !error && <Label muted>Preparing returns image…</Label>}
      </View>
      {error && <InlineMessage error>{error}</InlineMessage>}
      {image ? <Button variant="primary" icon="share-outline" disabled={busy} onPress={() => void share(image)}>
        {image.webFile && !webShare ? "Download PNG" : "Share"}
      </Button> : error && <Button onPress={() => { setError(""); setRequest((current) => current + 1); }}>Try again</Button>}
    </SafeAreaView>
  </Modal>;
}

export function BotShare({ bot }: { bot: Bot }) {
  const { hosting } = useMobileWorkspace();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const name = bot.revisions.at(-1)?.strategy.name || bot.draft.name.trim() || "Untitled strategy";
  const returns = hosting.returns(bot.id);

  return <>
    <IconButton label={`Share ${name}`} icon="share-outline" onPress={() => setOpen(true)} />
    {open && !path && <BotSheet title="Share bot" onClose={() => setOpen(false)}>
      <Label muted>{name}</Label>
      {bot.revisions.length > 0
        ? <Button icon="paper-plane-outline" onPress={() => {
          setOpen(false);
          router.navigate({ pathname: "/feed", params: { bot: bot.id, compose: localId() } });
        }}>Post to Feed</Button>
        : <Label muted>Save a revision to post to the Feed.</Label>}
      <Button icon="image-outline" disabled={!returns} onPress={() => {
        if (returns) setPath(returnsImagePath(bot.id, returns.runId, returns.snapshot));
      }}>Share returns image</Button>
      {!returns && <Label muted>{hosting.status(bot.id) === "checking" ? "Checking for paper returns…"
        : hosting.status(bot.id) === "unavailable" ? "Paper returns are unavailable." : "No returns yet."}</Label>}
      <Button variant="text" onPress={() => setOpen(false)}>Cancel</Button>
    </BotSheet>}
    {path && <ReturnsPreview path={path} onClose={() => { setOpen(false); setPath(""); }} />}
  </>;
}

const styles = StyleSheet.create({
  preview: { padding: 16, gap: 12 },
  media: { flex: 1, justifyContent: "center" },
});
