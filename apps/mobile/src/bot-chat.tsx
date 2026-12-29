import { agentAccess, betaMarket, betaMarketLabel, betaPromptExample, betaStrategyExample, examples, feedCommentBodyMax, kalshiChatExamples, sameKalshiTarget } from "@diskari/core";
import { feedSuggestionError, feedSuggestionMissing, feedSuggestionPrompt, feedSuggestionRevision, replayVersionLabel, useBotChatReplay, useFeedSuggestion, type FeedSuggestionLink } from "@diskari/workspace";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BotReplay } from "./bot-replay";
import { mobileAccessToken, paperTargetUrl, useMobileWorkspace } from "./context";
import { HistoricalReplay } from "./historical-replay";
import { ChatKalshiQuote } from "./kalshi-quotes";
import { RuleEditor, StrategyPreview } from "./strategy-editor";
import { supabase } from "./supabase";
import { Button, Card, colors, Field, fonts, Icon, IconButton, InlineMessage, Label, layout, Page } from "./ui";
import { appendTranscript, useVoiceInput } from "./voice-input";
import { WorkspaceSync } from "./workspace-sync";

function Composer({ label, placeholder, value, waiting, compact, enabledByFeedback, onChange, onSend }: {
  label: string; placeholder?: string; value: string; waiting: boolean; compact?: boolean; enabledByFeedback?: boolean;
  onChange: (value: string) => void; onSend: () => void;
}) {
  const latest = useRef(value);
  latest.current = value;
  const [focused, setFocused] = useState(false);
  const voice = useVoiceInput((transcript) => onChange(appendTranscript(latest.current, transcript)), waiting);
  const micLabel = voice.listening ? "Stop voice input" : voice.transcribing ? "Transcribing voice input" : voice.requesting ? "Waiting for microphone" : "Start voice input";
  return <View style={styles.composerBlock}>
    <View style={[styles.composer, focused && styles.composerFocused]}>
      {voice.listening ? <View style={styles.wave}>
        <IconButton label="Cancel voice input" icon="close" onPress={voice.cancel} />
        <View style={styles.waveBars} accessibilityRole="image" accessibilityLabel="Listening">
          {voice.levels.map((level, index) => <View key={index} style={[styles.waveBar, { height: Math.max(2, Math.round(level * 22)) }]} />)}
        </View>
      </View> : <TextInput accessibilityLabel={label} multiline maxLength={2000} value={value} editable={!waiting}
        placeholder={placeholder} placeholderTextColor={colors.dim} onChangeText={onChange}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={[styles.composerInput, compact && styles.compactInput]} />}
      <View style={styles.composerActions}>
        {voice.supported && <IconButton label={micLabel} icon={voice.listening ? "stop" : "mic"}
          disabled={waiting || voice.transcribing || voice.requesting} onPress={() => void voice.toggle()} />}
        <IconButton label={label === "Your answer" ? "Send answer" : "Send"} icon="arrow-up" primary
          disabled={waiting || (!value.trim() && !enabledByFeedback)} onPress={onSend} />
      </View>
    </View>
    {voice.requesting && <Label muted>Waiting for the microphone…</Label>}
    {voice.transcribing && <Label muted>Transcribing…</Label>}
    {!!voice.error && <InlineMessage error>{voice.error}</InlineMessage>}
  </View>;
}

export function BotChat({ creating = false, onSave, toolbar, paper, hosting, suggestion }: {
  creating?: boolean; onSave: () => void; toolbar?: ReactNode; paper?: ReactNode; hosting?: ReactNode; suggestion?: FeedSuggestionLink;
}) {
  const { model, chat, chatReplays, beta, betaPaper, plan } = useMobileWorkspace();
  const router = useRouter();
  const { subject, target } = model;
  const botId = subject?.id;
  const { attachment, edit, remove } = useFeedSuggestion(supabase, botId, suggestion);
  const feedback = attachment.status === "ready" ? attachment.feedback : undefined;
  const feedbackText = feedback?.text.trim();
  const messages = subject?.messages ?? [];
  const turn = botId ? chat.turns[botId] : undefined;
  const { canRun, targetPicker, ticker, setTicker, targetError, checkingTarget, runCurrent, closePicker, connectAndReplay, review } =
    useBotChatReplay(model, chat, chatReplays, { beta, marketUrl: paperTargetUrl, accessToken: mobileAccessToken });
  const pending = Boolean(turn && !turn.proposal);
  const waiting = pending || checkingTarget || attachment.status === "loading";
  const stale = turn?.proposal ? model.isProposalStale(turn.proposal) : false;
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState("");
  const [strategyOpen, setStrategyOpen] = useState(false);
  const tabs = ["Chat", "Strategy", "Replay", "Paper"] as const;
  type Tab = typeof tabs[number];
  const [tab, setTab] = useState<Tab>(subject?.source && !suggestion ? "Strategy" : "Chat");
  const [replayOpened, setReplayOpened] = useState(false);
  const [paperOpened, setPaperOpened] = useState(false);
  const [sampleRound, setSampleRound] = useState<number>();
  const round = betaPaper.view?.round;
  useEffect(() => {
    if (beta && replayOpened && round !== undefined) setSampleRound((current) => current ?? round - 1);
  }, [beta, replayOpened, round]);
  const syntheticMarket = useMemo(() => sampleRound === undefined ? undefined : betaMarket(sampleRound), [sampleRound]);
  const tabbed = !creating;

  function openTab(next: Tab) {
    setTab(next);
    if (next === "Replay") setReplayOpened(true);
    if (next === "Paper") setPaperOpened(true);
  }
  const thread = useRef<ComponentRef<typeof ScrollView>>(null);
  const started = messages.length > 0;
  const openQuestion = messages.findLastIndex((message, index) => message.role === "assistant" && message.kind === "question"
    && !messages.slice(index + 1).some((later) => later.role === "user"));
  const canSave = model.ready && model.dirty && model.validation.success && !waiting;
  const currentVersion = replayVersionLabel(model.dirty ? 0 : model.latest?.number ?? 0);
  const lastReplay = messages.findLast((message) => message.role === "assistant" &&
    (message.kind === "replay" || (message.kind === "proposal" && message.replay)));
  const example = beta ? betaStrategyExample : examples[1];

  function send(text: string) {
    if (!text.trim() || waiting) return;
    setDraft("");
    setAnswer("");
    void chat.send(text, creating, feedbackText);
  }

  const composer = <Composer label="Describe your strategy" waiting={waiting} value={draft} onChange={setDraft}
    placeholder={feedbackText ? feedSuggestionPrompt : beta ? "Describe when to buy and sell in the synthetic market." : creating
      ? "Describe the event and how the bot should trade." : "Describe the change. Diskari will match the Kalshi market."}
    onSend={() => send(draft.trim() ? draft : feedbackText ? feedSuggestionPrompt : "")}
    enabledByFeedback={Boolean(feedbackText)} compact={started} />;

  const targetForm = targetPicker && !target && <View style={layout.inset}>
    <Field label="Kalshi market or series ticker" value={ticker} onChangeText={setTicker}
      placeholder="e.g. KXBTC15M" maxLength={80} autoCapitalize="characters" editable={!checkingTarget} />
    {targetError !== "" && <InlineMessage error>{targetError}</InlineMessage>}
    <View style={layout.row}>
      <Button disabled={checkingTarget} onPress={closePicker}>Cancel</Button>
      <Button variant="primary" disabled={!ticker.trim() || !canRun} onPress={() => void connectAndReplay()}>
        {checkingTarget ? "Verifying ticker…" : "Link and replay"}
      </Button>
    </View>
  </View>;

  return <SafeAreaView edges={["top", "left", "right"]} style={layout.page}>
    <KeyboardAvoidingView style={layout.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.screen}>
        <View style={styles.toolbar}>
          <View style={layout.row}>
            <IconButton label="Back to bots" icon="arrow-back" onPress={() => router.dismissTo("/bots")} />
            <Text accessibilityRole="header" style={[layout.flex, styles.name]}>{creating ? "New bot" : subject?.draft.name.trim() || "Untitled strategy"}</Text>
            {hosting}
            {toolbar}
          </View>
          {tab === "Chat" && <View style={layout.row}>
            {!beta && <Button icon="play-outline" disabled={!canRun || (targetPicker && !target)}
              expanded={target ? undefined : targetPicker} onPress={runCurrent}>Run replay</Button>}
            {tabbed && <Label muted>Current rules · {currentVersion}</Label>}
            {!tabbed && <Button icon="options-outline" onPress={() => setStrategyOpen(true)}>Strategy</Button>}
          </View>}
          {tabbed && <View accessibilityRole="tablist" accessibilityLabel="Bot workspace" style={styles.tabs}>
            {tabs.map((item) => <Pressable key={item}
              accessibilityRole="tab" aria-selected={tab === item} onPress={() => openTab(item)}
              style={[styles.tab, tab === item && styles.selectedTab]}>
              <Text style={[styles.tabLabel, tab === item && styles.selectedTabLabel]}>{item}</Text>
            </Pressable>)}
          </View>}
          {!beta && !target && subject?.source && !targetPicker && (tab === "Chat" || tab === "Strategy") &&
            <Label muted>Choose a Kalshi market or series for linked replays and paper trading.</Label>}
        </View>
        <WorkspaceSync showSynced />
        {tabbed && paperOpened && <ScrollView style={[layout.flex, tab !== "Paper" && styles.hidden]}
          keyboardShouldPersistTaps="handled" contentContainerStyle={styles.thread}>
          {paper}
        </ScrollView>}
        {tabbed && replayOpened && <ScrollView style={[layout.flex, tab !== "Replay" && styles.hidden]}
          keyboardShouldPersistTaps="handled" contentContainerStyle={styles.thread}>
          {!beta && <Card title="Linked Kalshi market" note={`${currentVersion} · ${target
            ? `${target.title} · ${target.ticker}` : "Choose a market or use the quote history below."}`}>
            <Button disabled={!canRun || (targetPicker && !target)} onPress={runCurrent}>
              {target ? "Replay linked market" : "Link Kalshi market"}
            </Button>
            {tab === "Replay" && targetForm}
            {botId && lastReplay?.role === "assistant" && <BotReplay
              version={lastReplay.kind === "replay" ? lastReplay.revision : 0}
              state={chatReplays.result(botId, lastReplay.id)}
              retry={(input) => { void chatReplays.run(botId, lastReplay.id, input); }} />}
          </Card>}
          {(!beta || syntheticMarket) ? <HistoricalReplay scoped syntheticMarket={syntheticMarket} editBot={() => openTab("Strategy")} />
            : <Card title="Replay">
              <InlineMessage error={!!betaPaper.error}>{betaPaper.error || "Syncing the market clock…"}</InlineMessage>
              {betaPaper.error && <Button onPress={betaPaper.refreshNow}>Retry market clock</Button>}
            </Card>}
        </ScrollView>}
        {tabbed && tab === "Strategy" && <ScrollView style={layout.flex} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.thread}>
          <RuleEditor model={model} creating={false} beta={beta} agentAllowed={agentAccess(plan)} onSave={onSave} />
          {!beta && <StrategyPreview model={model} onReplay={() => openTab("Replay")} />}
        </ScrollView>}
        {(!tabbed || tab === "Chat") && <>
          {beta && creating && <Label muted>Paper trading · {betaMarketLabel}</Label>}
          <ScrollView ref={thread} style={layout.flex} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.thread}
            onContentSizeChange={started || targetPicker ? () => thread.current?.scrollToEnd({ animated: false }) : undefined}>
            {!beta && target?.kind === "series" && !strategyOpen && <ChatKalshiQuote key={target.ticker} series={target.ticker} />}
            {!beta && target?.kind === "market" && <Label muted>{target.title} · {target.ticker}</Label>}
            {!started && <>
              <Text accessibilityRole="header" style={styles.heading}>{creating ? "What should this bot do?" : "How should this strategy change?"}</Text>
              {!tabbed && composer}
              {creating && <Button onPress={() => {
                const bot = model.fork(example);
                router.replace({ pathname: "/bots/[id]", params: { id: bot.id } });
              }}>{`Use the ${example.strategy.name} example`}</Button>}
              {!feedback && <View style={styles.examples}>
                {(beta ? [betaPromptExample] : kalshiChatExamples(Boolean(target))).map(({ label, description, text }) =>
                  <Pressable key={label} accessibilityRole="button" onPress={() => send(text)} disabled={waiting}
                    style={({ pressed }) => [styles.example, pressed && styles.examplePressed]}>
                    <View style={styles.exampleTitle}><Text style={styles.exampleLabel}>{label}</Text>
                      <Icon name="arrow-forward" size={16} color={colors.dim} /></View>
                    <Label muted>{description}</Label>
                  </Pressable>)}
              </View>}
            </>}
            {messages.map((message, index) => {
              if (message.role === "user") return <View key={message.id} style={styles.user}><Label>{message.text}</Label></View>;
              if (message.kind === "text") return message.tone === "error"
                ? <InlineMessage key={message.id} error>{message.text}</InlineMessage>
                : <Label key={message.id}>{message.text}</Label>;
              const replay = !beta && botId && (message.kind === "replay" || (message.kind === "proposal" && message.replay)) && <BotReplay
                version={message.kind === "replay" ? message.revision : 0}
                onOpenReplay={creating ? undefined : () => openTab("Replay")}
                state={chatReplays.result(botId, message.id)} retry={(input) => { void chatReplays.run(botId, message.id, input); }} />;
              if (message.kind === "replay") return replay && <View key={message.id}>{replay}</View>;
              if (message.kind === "question") {
                const options = message.options.filter((value) => value.trim()).slice(0, 4);
                return <View key={message.id} style={layout.stack}>
                  <Label>{message.question}</Label>
                  {index === openQuestion && (options.length >= 2
                    ? <View style={layout.row}>{options.map((option) =>
                      <Button key={option} disabled={waiting} onPress={() => send(option)}>{option}</Button>)}</View>
                    : <Composer label="Your answer" waiting={waiting} value={answer} onChange={setAnswer} onSend={() => send(answer)} />)}
                </View>;
              }
              const live = turn?.turnId === message.id && Boolean(turn.proposal);
              const canApply = message.changes.length > 0 || !sameKalshiTarget(message.target, turn?.proposal?.baseTarget);
              return <View key={message.id} style={layout.stack}>
                <Label>{message.explanation}</Label>
                {!beta && message.target && <Label muted>{message.target.title} · {message.target.ticker}</Label>}
                {!beta && message.kalshiIssue && <Label muted>{message.kalshiIssue}</Label>}
                {message.changes.length > 0 ? <View style={styles.changes}>
                  {message.changes.map((change) => <View key={change.label} style={styles.change}>
                    <Label muted>{change.label}</Label>
                    {!message.full && <Text style={styles.previous}>{change.before || "Empty"}</Text>}
                    <Label>{change.after || "—"}</Label>
                  </View>)}
                </View> : <Label muted>The proposed rules match your draft.</Label>}
                {live && <>
                  {stale && <InlineMessage error>The draft changed after this request. Generate a fresh proposal to apply it.</InlineMessage>}
                  <View style={layout.row}>
                    <Button disabled={checkingTarget} onPress={() => review(message.id, "dismissed")}>Dismiss</Button>
                    <Button icon="checkmark" variant="primary" disabled={stale || !canApply || checkingTarget} onPress={() => review(message.id, "applied")}>Apply to draft</Button>
                  </View>
                </>}
                {!live && message.status === "open" && <Label muted>Not applied.</Label>}
                {message.status === "applied" && <Label muted>Added to the draft.</Label>}
                {replay}
              </View>;
            })}
            {targetForm}
            {pending && <Label muted>Drafting the strategy…</Label>}
          </ScrollView>
          {!creating && canSave && <View style={styles.save}><Button variant="primary" onPress={onSave}>Save revision</Button></View>}
          {attachment.status === "loading" && <Label muted>Loading the feed reply…</Label>}
          {attachment.status === "missing" && <InlineMessage>{feedSuggestionMissing}</InlineMessage>}
          {attachment.status === "error" && <InlineMessage error>{feedSuggestionError}</InlineMessage>}
          {feedback && <View style={layout.inset}>
            <View style={layout.row}>
              <View style={layout.flex}><Label>Feedback from @{feedback.author}</Label></View>
              <IconButton label="Remove suggestion" icon="close" disabled={waiting} onPress={remove} />
            </View>
            <TextInput accessibilityLabel="Suggestion context" multiline maxLength={feedCommentBodyMax}
              value={feedback.text} editable={!waiting} onChangeText={edit} style={styles.suggestionInput} />
            <Label muted>{feedSuggestionRevision(feedback.revision, model.latest?.number, model.dirty)}</Label>
          </View>}
          {(tabbed || started) && (openQuestion < 0 || feedback) && composer}
        </>}
      </View>
    </KeyboardAvoidingView>
    {strategyOpen && <Modal visible animationType="slide" presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      allowSwipeDismissal onRequestClose={() => setStrategyOpen(false)}>
      <Page standalone>
        <Button icon="arrow-back" variant="text" style={styles.back} onPress={() => setStrategyOpen(false)}>Back to chat</Button>
        <RuleEditor model={model} creating={creating} beta={beta} agentAllowed={agentAccess(plan)} onSave={() => { onSave(); if (creating) setStrategyOpen(false); }} />
        {!beta && <StrategyPreview model={model} />}
      </Page>
    </Modal>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: "100%", maxWidth: 680, alignSelf: "center", padding: 16, gap: 12 },
  toolbar: { gap: 8, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  hidden: { display: "none" },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.line },
  tab: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderBottomWidth: 2, borderBottomColor: "transparent" },
  selectedTab: { borderBottomColor: colors.accent },
  tabLabel: { fontFamily: fonts.medium, color: colors.muted, fontSize: 15 },
  selectedTabLabel: { color: colors.ink },
  name: { color: colors.ink, fontFamily: fonts.heading, fontSize: 20, lineHeight: 25 },
  heading: { color: colors.ink, fontFamily: fonts.heading, fontSize: 28, lineHeight: 32, marginTop: 8 },
  thread: { paddingBottom: 8, gap: 16 },
  composerBlock: { gap: 8 },
  suggestionInput: { minHeight: 52, maxHeight: 96, padding: 8, borderWidth: 1, borderColor: colors.control, borderRadius: 8, fontFamily: fonts.body, fontSize: 16, color: colors.ink, textAlignVertical: "top" },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, padding: 8, borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.inset },
  composerActions: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  wave: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  waveBars: { flex: 1, minWidth: 0, height: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between", overflow: "hidden" },
  waveBar: { width: 3, borderRadius: 999, backgroundColor: colors.muted },
  composerFocused: { borderColor: colors.accent },
  composerInput: { flex: 1, minWidth: 0, minHeight: 72, maxHeight: 144, padding: 8, fontFamily: fonts.body, fontSize: 16, lineHeight: 24, textAlignVertical: "top", color: colors.ink },
  compactInput: { minHeight: 44 },
  examples: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  example: { flexGrow: 1, flexBasis: "47%", borderWidth: 1, borderColor: colors.line, borderRadius: 10, backgroundColor: colors.panel, padding: 12, gap: 5 },
  examplePressed: { backgroundColor: colors.raised },
  exampleTitle: { flexDirection: "row", alignItems: "center", gap: 5 },
  exampleLabel: { color: colors.ink, fontFamily: fonts.medium, fontSize: 13, flex: 1 },
  user: { alignSelf: "flex-end", maxWidth: "88%", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, backgroundColor: colors.raised },
  changes: { backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  change: { paddingVertical: 5, gap: 2 },
  previous: { textDecorationLine: "line-through", color: colors.dim, fontFamily: fonts.body, fontSize: 13 },
  save: { alignSelf: "flex-end" },
  back: { alignSelf: "flex-start" },
});
