import type { ReactNode } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, fonts } from "./ui";

export function BotSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.backdrop}>
      <SafeAreaView edges={["bottom", "left", "right"]} style={styles.sheet}>
        <View style={styles.content} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {children}
        </View>
      </SafeAreaView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.6)" },
  sheet: { width: "100%", maxWidth: 680, alignSelf: "center", backgroundColor: colors.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  content: { padding: 20, gap: 12 },
  title: { color: colors.ink, fontFamily: fonts.heading, fontSize: 24 },
});
