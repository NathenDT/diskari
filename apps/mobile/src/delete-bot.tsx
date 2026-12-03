import { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useMobileWorkspace } from "./context";
import { Button, colors, IconButton, Label, layout } from "./ui";

export function DeleteBot({ id, name, onDeleted }: { id: string; name: string; onDeleted?: () => void }) {
  const { model } = useMobileWorkspace();
  const [confirming, setConfirming] = useState(false);

  function remove() {
    if (!model.remove(id)) return;
    setConfirming(false);
    onDeleted?.();
  }

  return <>
    <IconButton label={onDeleted ? "Delete bot" : `Delete ${name}`} icon="trash-outline" onPress={() => setConfirming(true)} />
    <Modal visible={confirming} transparent animationType="fade" onRequestClose={() => setConfirming(false)}>
      <View style={styles.modal}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close confirmation" onPress={() => setConfirming(false)} />
        <View style={[layout.panel, styles.confirmation]} accessibilityViewIsModal>
          <Label>Delete {name}?</Label>
          <View style={layout.between}>
            <Button onPress={() => setConfirming(false)}>Cancel</Button>
            <Button onPress={remove}>Delete</Button>
          </View>
        </View>
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: "center", alignItems: "center", padding: 20, backgroundColor: "#0009" },
  confirmation: { width: "100%", maxWidth: 360, borderColor: colors.control, padding: 16, gap: 16 },
});
