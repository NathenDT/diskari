import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { DeleteBot } from "../../../src/delete-bot";
import { useMobileWorkspace } from "../../../src/context";
import { Button, colors, fonts, Icon, Label, layout, Page, SideTag } from "../../../src/ui";
import { WorkspaceSync } from "../../../src/workspace-sync";

export default function Bots() {
  const { model } = useMobileWorkspace();
  const router = useRouter();
  const { bots } = model.state;

  return <Page title="My bots" subtitle="Open a strategy to edit its rules or run a replay">
    <WorkspaceSync showSynced />
    {model.ready && <View style={[layout.panel, styles.panel]}>
      <View style={[layout.between, styles.header]}>
        <Text accessibilityRole="header" style={layout.sectionTitle}>{bots.length === 1 ? "1 strategy" : `${bots.length} strategies`}</Text>
        <Button icon="add" variant="primary" onPress={() => router.push("/bots/new")}>New bot</Button>
      </View>
      {!bots.length && <View style={styles.empty}><Label muted>No bots yet. Create one to start a strategy.</Label></View>}
      {bots.map((bot) => {
        const name = bot.draft.name.trim() || "Untitled strategy";
        const latest = bot.revisions.at(-1);
        return <View key={bot.id} style={styles.row}>
          <Pressable accessibilityRole="button" accessibilityLabel={name}
            onPress={() => router.push({ pathname: "/bots/[id]", params: { id: bot.id } })}
            style={({ pressed }) => [styles.bot, pressed && styles.pressed]}>
            <Text style={styles.name}>{name}</Text>
            {Boolean(bot.draft.description.trim()) && <Label muted>{bot.draft.description}</Label>}
            <View style={layout.row}>
              <SideTag side={bot.draft.side} />
              <Label muted>{latest ? `Version ${latest.number}` : "Draft"}</Label>
            </View>
            {bot.source && <View style={layout.row}>
              <Icon name="git-branch-outline" size={14} color={colors.dim} />
              <View style={layout.flex}><Label muted>Forked from {bot.source.name} by @{bot.source.creator}</Label></View>
            </View>}
          </Pressable>
          <DeleteBot id={bot.id} name={name} />
        </View>;
      })}
    </View>}
  </Page>;
}

const styles = StyleSheet.create({
  panel: { overflow: "hidden" },
  header: { paddingHorizontal: 16, paddingVertical: 12 },
  row: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderTopColor: colors.line, paddingRight: 6 },
  bot: { flex: 1, minWidth: 0, paddingHorizontal: 16, paddingVertical: 14, gap: 5 },
  pressed: { backgroundColor: colors.raised },
  name: { color: colors.ink, fontFamily: fonts.medium, fontSize: 16, lineHeight: 21 },
  empty: { padding: 16, borderTopWidth: 1, borderTopColor: colors.line },
});
