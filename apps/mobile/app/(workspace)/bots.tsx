import { useRouter } from "expo-router";
import { Alert, Text, View } from "react-native";
import {
  conditionLabel, formatMoney, markets, maxConditions, operatorLabels, operators, promptExamples,
  runReplay, signalInfo, signals, strategyChanges, type DraftGroup, type RuleField,
} from "@diskari/core";
import { defaultRange, type WorkspaceModel } from "@diskari/workspace";
import { useMemo } from "react";
import { useMobileWorkspace } from "../../src/context";
import { WorkspaceSync } from "../../src/workspace-sync";
import { Button, Card, Choice, colors, Field, InlineMessage, Label, layout, Metric, NativeChart, Page } from "../../src/ui";

function Assistant({ model }: { model: WorkspaceModel }) {
  const proposal = model.proposal?.result;
  const changes = proposal?.type === "proposal" && model.proposal ? strategyChanges(model.proposal.base, proposal.strategy) : [];
  return <Card title="AI Strategy Assistant" note="Turn an idea into editable rules" icon="sparkles-outline" right={<Label muted>OpenAI</Label>}>
    {model.feedback && <View style={layout.inset}>
      <Label>Feedback from @{model.feedback.author}</Label><Label muted>{model.feedback.text}</Label>
      <Button variant="text" onPress={() => model.setFeedback(null)}>Remove feedback</Button>
    </View>}
    <Field label="Describe your strategy" multiline maxLength={2000} value={model.prompt} onChangeText={model.setPrompt}
      placeholder="Buy YES in the last hour if its price rises 3¢ in five minutes. Exit at 85¢." />
    <View style={layout.row}>{promptExamples.map((example) =>
      <Button key={example.label} onPress={() => model.setPrompt(example.text)}>{example.label}</Button>
    )}</View>
    <Button icon="sparkles-outline" variant="primary" disabled={model.busy || !model.ready} onPress={() => { void model.generate(); }}>
      {model.busy ? "Generating…" : model.feedback ? "Propose revision" : "Generate strategy"}
    </Button>
    {model.aiError ? <InlineMessage error>{model.aiError}</InlineMessage> : null}
    {proposal?.type === "clarification" && <InlineMessage>{proposal.question}</InlineMessage>}
    {proposal?.type === "proposal" && <View style={layout.divider}>
      <Text style={layout.sectionTitle}>Review proposal</Text><Label muted>{proposal.explanation}</Label>
      {changes.map((change) => <View style={layout.inset} key={change.label}>
        <Label>{change.label}</Label><Label muted>Before · {change.before || "Empty"}</Label><Label>After · {change.after || "Empty"}</Label>
      </View>)}
      {!changes.length && <Label muted>The proposed rules match your draft.</Label>}
      {model.stale && <InlineMessage error>The draft changed after this request. Generate a fresh proposal.</InlineMessage>}
      <View style={layout.between}>
        <Button onPress={() => model.setProposal(null)}>Dismiss</Button>
        <Button icon="checkmark" variant="primary" disabled={model.stale || !changes.length} onPress={model.apply}>Apply to draft</Button>
      </View>
    </View>}
  </Card>;
}

function Rules({ model, field, group }: { model: WorkspaceModel; field: RuleField; group: DraftGroup | null }) {
  const label = field === "entry" ? "Entry rules" : "Exit rules";
  const setGroup = (update: (previous: DraftGroup) => DraftGroup) => model.updateDraft((draft) =>
    draft[field] ? { ...draft, [field]: update(draft[field]) } : draft);
  return <View style={layout.divider}>
    <Text style={layout.sectionTitle}>{label}</Text>
    {!group ? <><Label muted>Hold open positions to settlement.</Label>
      <Button icon="add" onPress={() => model.updateDraft((draft) => ({
        ...draft, exit: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: "80" }] },
      }))}>Add exit rules</Button></> : <>
      <Choice label={`${label} match mode`} value={group.match} choices={[
        { value: "all", label: "All conditions" }, { value: "any", label: "Any condition" },
      ]} onChange={(match) => setGroup((previous) => ({ ...previous, match }))} />
      {group.conditions.map((condition, index) => {
        const update = (patch: Partial<DraftGroup["conditions"][number]>) =>
          setGroup((previous) => ({ ...previous, conditions: previous.conditions.map((item, position) => position === index ? { ...item, ...patch } : item) }));
        const error = model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path.join(".") === `${field}.conditions.${index}.value`)?.message;
        return <View key={index} style={layout.inset}>
          <Choice label={`Condition ${index + 1} signal`} value={condition.signal}
            choices={signals.map((value) => ({ value, label: signalInfo[value].label }))} onChange={(signal) => update({ signal })} />
          <View style={layout.between}>
            <View style={layout.flex}><Choice label="Operator" value={condition.operator}
              choices={operators.map((value) => ({ value, label: operatorLabels[value] }))} onChange={(operator) => update({ operator })} /></View>
            <View style={layout.flex}><Field label={`Threshold (${signalInfo[condition.signal].unit})`} keyboardType="numbers-and-punctuation"
              value={condition.value} onChangeText={(value) => update({ value })} /></View>
          </View>
          {error && <InlineMessage error>{error}</InlineMessage>}
          {group.conditions.length > 1 && <Button variant="text" icon="trash-outline"
            onPress={() => setGroup((previous) => ({ ...previous, conditions: previous.conditions.filter((_, position) => index !== position) }))}>Remove condition</Button>}
        </View>;
      })}
      <View style={layout.between}>
        <Button icon="add" variant="text" disabled={group.conditions.length >= maxConditions}
          onPress={() => setGroup((previous) => ({ ...previous, conditions: [...previous.conditions, { signal: "midpoint", operator: "gte", value: "50" }] }))}>Add condition</Button>
        {field === "exit" && <Button variant="text" onPress={() => model.updateDraft((draft) => ({ ...draft, exit: null }))}>Hold to settlement</Button>}
      </View>
    </>}
  </View>;
}

function RuleEditor({ model }: { model: WorkspaceModel }) {
  if (!model.bot) return null;
  const { draft, source } = model.bot;
  const error = (field: keyof typeof draft) => model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path[0] === field)?.message;
  return <Card title="Strategy rules" note={model.dirty ? "Draft" : `Version ${model.latest?.number}`} icon="options-outline">
    {source && <Label muted>Forked from {source.name} by @{source.creator}</Label>}
    <Field label="Strategy name" value={draft.name} maxLength={60} error={error("name")}
      onChangeText={(name) => model.updateDraft((current) => ({ ...current, name }))} />
    <Choice label="Contract side" value={draft.side} choices={[{ value: "yes", label: "YES" }, { value: "no", label: "NO" }, { value: "higher", label: "HIGHER" }]}
      onChange={(side) => model.updateDraft((current) => ({ ...current, side }))} />
    <Field label="Description" value={draft.description} maxLength={280}
      onChangeText={(description) => model.updateDraft((current) => ({ ...current, description }))} />
    <Rules field="entry" group={draft.entry} model={model} />
    <Rules field="exit" group={draft.exit} model={model} />
    {([
      ["contracts", "Contracts per entry"], ["maxEntryCostCents", "Maximum entry cost (¢)"], ["cooldownMinutes", "Re-entry cooldown (min)"],
    ] as const).map(([name, title]) => <Field key={name} label={title} keyboardType="number-pad" value={draft[name]} error={error(name)}
      onChangeText={(value) => model.updateDraft((current) => ({ ...current, [name]: value }))} />)}
    <Button icon="save-outline" disabled={!model.ready || !model.dirty || !model.validation.success} onPress={() => model.save()}>Save revision</Button>
  </Card>;
}

export default function BuilderScreen() {
  const { model } = useMobileWorkspace();
  const router = useRouter();
  const draft = model.bot?.draft;
  const market = markets.find((item) => item.id === model.bot?.suggestedMarketId) ?? markets[0];
  const sample = useMemo(() => model.validation.success ? runReplay(model.validation.data, market, defaultRange(market)) : undefined,
    [model.validation, market]);
  return <Page title="Strategy Builder" subtitle="Build and refine event market strategies"
    action={<Button variant="primary" icon="add" disabled={!model.ready} onPress={() => model.create()}>New bot</Button>}>
    <WorkspaceSync showSynced />
    {model.ready && !model.bot && <Label muted>No bots yet. Create one to start a strategy.</Label>}
    {model.ready && model.bot && draft && <>
    <Choice label="Active bot" value={model.bot.id}
      choices={model.state.bots.map((item) => ({ value: item.id, label: item.draft.name || "Untitled strategy" }))} onChange={model.select} />
    <Button icon="trash-outline" onPress={() => {
      const bot = model.bot;
      if (!bot) return;
      const name = bot.draft.name.trim() || "Untitled strategy";
      Alert.alert("Delete bot", `Delete ${name}? This removes it from your account.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => model.remove(bot.id) },
      ]);
    }}>Delete bot</Button>
    <Assistant model={model} />
    <RuleEditor model={model} />
    <Card title="Strategy preview" note={draft.name} icon="pulse">
      <Label>{draft.side.toUpperCase()} position · {draft.contracts || "—"} contracts per entry</Label>
      <View style={layout.inset}><Label>Entry · Match {draft.entry.match}</Label>
        {draft.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}</View>
      <View style={layout.inset}><Label>Exit {draft.exit ? `· Match ${draft.exit.match}` : ""}</Label>
        {draft.exit ? draft.exit.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>) : <Label muted>Hold to settlement</Label>}</View>
      <Label muted>{market.label} · Sample data</Label>
      {sample && <><NativeChart points={sample.equity} /><View style={layout.row}>
        <Metric name="Simulated P&L" value={formatMoney(sample.netPnl, true)} tint={sample.netPnl < 0 ? colors.error : colors.accent} />
        <Metric name="Max drawdown" value={formatMoney(sample.drawdown)} /><Metric name="Simulated fills" value={String(sample.fillCount)} />
      </View></>}
      <Button icon="play-outline" disabled={!model.ready || !model.validation.success} onPress={() => {
        if (model.save()) router.navigate({ pathname: "/replay", params: { opened: String(Date.now()) } });
      }}>{model.dirty ? "Save and open replay" : "Open in replay"}</Button>
    </Card>
    </>}
  </Page>;
}
