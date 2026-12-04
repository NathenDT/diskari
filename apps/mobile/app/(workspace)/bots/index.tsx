import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { botDeploymentLabel } from "@diskari/workspace";
import { BotShare } from "../../../src/bot-share";
import { DeleteBot } from "../../../src/delete-bot";
import { useMobileWorkspace } from "../../../src/context";
import { Button, colors, fonts, Icon, Label, layout, Page, PaperReturnMini, SideTag } from "../../../src/ui";
import { WorkspaceSync } from "../../../src/workspace-sync";

export default function Bots() {
  const { model, hosting, beta } = useMobileWorkspace();
  const router = useRouter();
  const { bots } = model.state;

  return <Page title="My bots" subtitle={beta ? "Open a strategy to edit its rules or enter a paper round" : "Open a strategy to edit its rules or run a replay"}>
    <WorkspaceSync showSynced />
    {model.ready && <View style={[layout.panel, styles.panel]}>
      <View style={[layout.between, styles.header]}>
        <Text accessibilityRole="header" style={layout.sectionTitle}>{bots.length === 1 ? "1 strategy" : `${bots.length} strategies`}</Text>
        <Button icon="add" variant="primary" onPress={() => router.push("/bots/new")}>New bot</Button>
      </View>
      {!beta && hosting.deployedCount !== undefined && <View style={styles.deployed}><Label muted>{hosting.deployedCount} deployed</Label></View>}
      {!bots.length && <View style={styles.empty}><Label muted>No bots yet. Create one to start a strategy.</Label></View>}
      {bots.map((bot) => {
        const name = bot.draft.name.trim() || "Untitled strategy";
        const latest = bot.revisions.at(-1);
        const hostingStatus = hosting.status(bot.id);
        const returns = hosting.returns(bot.id);
        return <View key={bot.id} style={styles.row}>
          <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityHint={beta ? undefined : botDeploymentLabel[hostingStatus]}
            onPress={() => router.push({ pathname: "/bots/[id]", params: { id: bot.id } })}
            style={({ pressed }) => [styles.bot, pressed && styles.pressed]}>
            <View style={styles.description}>
              <Text style={styles.name}>{name}</Text>
              {!beta && <View style={styles.status}>
                <View style={[styles.dot, hostingStatus === "hosted" && styles.deployedDot]} />
                <Label muted>{botDeploymentLabel[hostingStatus]}</Label>
              </View>}
              {Boolean(bot.draft.description.trim()) && <Label muted>{bot.draft.description}</Label>}
              {!beta && !latest && <Label muted>Draft</Label>}
              {beta && <View style={[layout.row, styles.meta]}>
                <SideTag side={bot.draft.side} />
                <Label muted>{latest ? `Version ${latest.number}` : "Draft"}</Label>
              </View>}
              {bot.source && <View style={layout.row}>
                <Icon name="git-branch-outline" size={14} color={colors.dim} />
                <View style={layout.flex}><Label muted>Forked from {bot.source.name} by @{bot.source.creator}</Label></View>
              </View>}
            </View>
            {!beta && (returns
              ? <PaperReturnMini snapshot={returns.snapshot} inactive={hostingStatus === "inactive"} />
              : hostingStatus === "hosted" || hostingStatus === "inactive"
                ? <View style={styles.emptyReturn}><Label muted>No returns yet</Label></View> : null)}
          </Pressable>
          {!beta && <BotShare bot={bot} />}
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
  bot: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", paddingLeft: 14, paddingRight: 4, paddingVertical: 14, gap: 8, minHeight: 74 },
  description: { flex: 1, minWidth: 0, gap: 4 },
  deployed: { paddingHorizontal: 16, paddingBottom: 10 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { height: 7, width: 7, borderRadius: 4, backgroundColor: colors.dim },
  deployedDot: { backgroundColor: colors.accent },
  emptyReturn: { maxWidth: 75, alignItems: "flex-end" },
  pressed: { backgroundColor: colors.raised },
  meta: { flexWrap: "wrap" },
  name: { color: colors.ink, fontFamily: fonts.medium, fontSize: 16, lineHeight: 21 },
  empty: { padding: 16, borderTopWidth: 1, borderTopColor: colors.line },
});
