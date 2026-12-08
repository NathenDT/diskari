import { useMemo } from "react";
import { Text, View } from "react-native";
import {
  conditionLabel, formatMoney, markets, maxConditions, operatorLabels, operators, runReplay,
  signalInfo, signals, type DraftGroup, type RuleField,
} from "@diskari/core";
import { defaultRange, type WorkspaceModel } from "@diskari/workspace";
import { Button, Card, Choice, colors, Field, InlineMessage, Label, layout, Metric, NativeChart, SideTag } from "./ui";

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

export function RuleEditor({ model, creating, onSave, beta = false, agentAllowed = false }: {
  model: WorkspaceModel; creating: boolean; onSave: () => void; beta?: boolean; agentAllowed?: boolean;
}) {
  if (!model.subject) return null;
  const { draft, source } = model.subject;
  const error = (field: keyof typeof draft) => model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path[0] === field)?.message;
  return <Card title="Strategy rules" note={model.dirty ? "Draft" : `Version ${model.latest?.number}`} icon="options-outline">
    {source && <Label muted>Forked from {source.name} by @{source.creator}</Label>}
    <Field label="Strategy name" value={draft.name} maxLength={60} error={error("name")}
      onChangeText={(name) => model.updateDraft((current) => ({ ...current, name }))} />
    {!draft.agent && <Choice label="Contract side" value={draft.side} choices={[{ value: "yes", label: "YES" }, { value: "no", label: "NO" }, { value: "higher", label: "HIGHER" }]}
      onChange={(side) => model.updateDraft((current) => ({ ...current, side }))} />}
    <Field label="Description" value={draft.description} maxLength={280}
      onChangeText={(description) => model.updateDraft((current) => ({ ...current, description }))} />
    {!beta && agentAllowed && <>
      <Choice label="Decision" value={draft.agent ? "agent" : "rules"} choices={[
        { value: "rules", label: "Price rules" }, { value: "agent", label: "Use agent" },
      ]} onChange={(decision) => model.updateDraft((current) => decision === "rules"
        ? current.agent ? { ...current, agent: null } : current
        : current.agent ? current : { ...current, side: "higher", agent: { brief: current.description.trim().slice(0, 400), minEdgeCents: "8" } })} />
      {draft.agent && <>
        <Field label="What the agent should weigh" multiline value={draft.agent.brief} maxLength={400}
          error={model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path.join(".") === "agent.brief")?.message}
          onChangeText={(brief) => model.updateDraft((current) => current.agent ? { ...current, agent: { ...current.agent, brief } } : current)} />
        <Field label="Minimum edge (¢)" keyboardType="number-pad" value={draft.agent.minEdgeCents}
          error={model.validation.success ? undefined : model.validation.error.issues.find((issue) => issue.path.join(".") === "agent.minEdgeCents")?.message}
          onChangeText={(minEdgeCents) => model.updateDraft((current) => current.agent ? { ...current, agent: { ...current.agent, minEdgeCents } } : current)} />
        <Label muted>The agent reads the contract title, the market rules, and this brief, then estimates the chance of YES. It chooses YES or NO and buys when that estimate is at least this many cents away from the quote. It does not search the web. Replay still uses the price rules.</Label>
      </>}
    </>}
    {!beta && !agentAllowed && draft.agent && <>
      <Label muted>The agent is included with the 10-bot plan. This account uses price rules.</Label>
      <Button onPress={() => model.updateDraft((current) => ({ ...current, agent: null }))}>Use price rules</Button>
    </>}
    <Rules field="entry" group={draft.entry} model={model} />
    <Rules field="exit" group={draft.exit} model={model} />
    {([
      ["contracts", "Contracts per entry"], ["maxEntryCostCents", "Maximum entry cost (¢)"], ["cooldownMinutes", "Re-entry cooldown (min)"],
    ] as const).map(([name, title]) => <Field key={name} label={title} keyboardType="number-pad" value={draft[name]} error={error(name)}
      onChangeText={(value) => model.updateDraft((current) => ({ ...current, [name]: value }))} />)}
    <Button icon={creating ? "add" : "save-outline"} disabled={!model.ready || !model.dirty || !model.validation.success} onPress={onSave}>
      {creating ? "Create bot" : "Save revision"}
    </Button>
  </Card>;
}

export function StrategyPreview({ model, creating, onReplay }: {
  model: WorkspaceModel; creating: boolean; onReplay: () => void;
}) {
  const draft = model.subject?.draft;
  const market = markets.find((item) => item.id === model.subject?.suggestedMarketId) ?? markets[0];
  const sample = useMemo(() => model.validation.success ? runReplay(model.validation.data, market, defaultRange(market)) : undefined,
    [model.validation, market]);
  if (!draft) return null;

  return <Card title="Strategy preview" note={draft.name.trim() || "Untitled strategy"} icon="pulse">
    {Boolean(draft.description) && <Label muted>{draft.description}</Label>}
    <View style={layout.row}><SideTag side={draft.side} /><Label muted>{draft.contracts || "—"} contracts / entry</Label></View>
    {draft.agent && <Label muted>Paper trading follows the agent. This snapshot replays the price rules.</Label>}
    <View style={layout.inset}>
      <Label>Entry · Match {draft.entry.match}</Label>
      {draft.entry.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>)}
    </View>
    <View style={layout.inset}>
      <Label>Exit {draft.exit ? `· Match ${draft.exit.match}` : ""}</Label>
      {draft.exit ? draft.exit.conditions.map((condition, index) => <Label muted key={index}>{conditionLabel(condition)}</Label>) : <Label muted>Hold to settlement</Label>}
    </View>
    <View style={layout.divider}>
      <Text accessibilityRole="header" style={layout.sectionTitle}>Replay snapshot</Text>
      <Label muted>{market.label} · Sample data</Label>
      {sample ? <>
        <View style={layout.metrics}>
          <Metric name="Simulated P&L" value={formatMoney(sample.netPnl, true)} tint={sample.netPnl < 0 ? colors.error : colors.accent} />
          <Metric name="Max drawdown" value={formatMoney(sample.drawdown)} /><Metric name="Simulated fills" value={String(sample.fillCount)} />
        </View>
        <NativeChart points={sample.equity} />
      </> : <Label muted>Finish the strategy fields to preview a sample replay.</Label>}
    </View>
    {!creating && <Button icon="play-outline" disabled={!model.ready || !model.validation.success} onPress={onReplay}>
      {model.dirty ? "Save and open replay" : "Open in replay"}
    </Button>}
  </Card>;
}
