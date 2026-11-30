import { View } from "react-native";
import { useMobileWorkspace } from "./context";
import { Button, InlineMessage, Label, layout } from "./ui";

export function WorkspaceSync({ showSynced = false }: { showSynced?: boolean }) {
  const { model } = useMobileWorkspace();

  if (model.storageError) {
    return <View style={layout.stack}>
      <InlineMessage error>{model.storageError}</InlineMessage>
      {model.syncStatus === "conflict"
        ? <Button onPress={model.reloadWorkspace}>Discard unsynced edits and reload</Button>
        : <Button onPress={model.retrySync}>{model.ready ? "Retry sync" : "Retry loading"}</Button>}
    </View>;
  }

  if (model.syncStatus === "loading") return <Label muted>Loading from Supabase…</Label>;
  if (model.syncStatus === "saving") return <Label muted>Syncing to Supabase…</Label>;
  return showSynced ? <Label muted>Synced to your account</Label> : null;
}
