import { useEffect, useRef, useState } from "react";
import type { KalshiTarget, StrategySpec } from "@diskari/core";
import type { WorkspaceModel } from "./index";
import type { useBotChatSession } from "./bot-chat-session";
import type { useChatReplays } from "./chat-replay";
import { requestKalshiTarget } from "./kalshi-history";
import { localId } from "./persistence";

export function useBotChatReplay(
  model: WorkspaceModel, chat: ReturnType<typeof useBotChatSession>, replays: ReturnType<typeof useChatReplays>,
  { beta, marketUrl, accessToken }: { beta: boolean; marketUrl: string; accessToken?: () => Promise<string> },
) {
  const botId = model.subject?.id;
  const turn = botId ? chat.turns[botId] : undefined;
  const [targetPicker, setTargetPicker] = useState(false);
  const [ticker, setTicker] = useState("");
  const [targetError, setTargetError] = useState("");
  const [checkingTarget, setCheckingTarget] = useState(false);
  const lookup = useRef<AbortController | null>(null);
  useEffect(() => () => {
    lookup.current?.abort();
    lookup.current = null;
  }, []);
  const canRun = !beta && Boolean(botId && model.ready && model.validation.success && !checkingTarget && (!turn || turn.proposal));

  function replaySnapshot(id: string, target: KalshiTarget, strategy: StrategySpec, revision: number) {
    const turnId = localId();
    model.setChat((current) => [...current, { id: turnId, role: "assistant", kind: "replay", target, revision }], id);
    void replays.run(id, turnId, { target, strategy });
  }

  function runCurrent() {
    if (!canRun || lookup.current || !botId || !model.validation.success) return;
    if (model.target) replaySnapshot(botId, model.target, model.validation.data, model.dirty ? 0 : model.latest?.number ?? 0);
    else setTargetPicker(true);
  }

  function closePicker() {
    setTargetPicker(false);
    setTargetError("");
  }

  async function connectAndReplay() {
    if (!canRun || lookup.current || !botId || !model.validation.success || !ticker.trim()) return;
    const strategy = model.validation.data;
    const controller = new AbortController();
    lookup.current = controller;
    setCheckingTarget(true);
    setTargetError("");
    const timeout = globalThis.setTimeout(() => controller.abort(), 30_000);
    try {
      if (!marketUrl) throw new Error("Set EXPO_PUBLIC_API_URL to connect to the Diskari API.");
      const token = await accessToken?.();
      controller.signal.throwIfAborted();
      const target = await requestKalshiTarget(marketUrl, ticker, controller.signal, token);
      controller.signal.throwIfAborted();
      if (lookup.current !== controller) return;
      model.setKalshiTarget(target);
      closePicker();
      replaySnapshot(botId, target, strategy, 0);
    } catch (error) {
      if (lookup.current !== controller) return;
      setTargetError(controller.signal.aborted ? "Kalshi market lookup timed out. Try again."
        : error instanceof TypeError ? "Diskari could not reach the Kalshi market service."
        : error instanceof Error ? error.message : "Kalshi could not verify that ticker.");
    } finally {
      globalThis.clearTimeout(timeout);
      if (lookup.current === controller) {
        lookup.current = null;
        setCheckingTarget(false);
      }
    }
  }

  function review(id: string, status: "applied" | "dismissed") {
    if (lookup.current || !botId || !turn?.proposal || turn.turnId !== id) return;
    const applied = status === "applied" ? model.applyProposal(turn.proposal) : undefined;
    if (status === "applied" && !applied) return;
    const replayTarget = beta || turn.fromFeed ? undefined : applied?.target;
    chat.clearTurn(botId);
    model.setChat((current) => current.map((message) => message.id === id && message.role === "assistant" && message.kind === "proposal"
      ? { ...message, status, ...(applied ? { replay: Boolean(replayTarget) } : {}) } : message), botId);
    if (applied && replayTarget) {
      closePicker();
      void replays.run(botId, id, { target: replayTarget, strategy: applied.strategy });
    }
  }

  return { canRun, targetPicker, ticker, setTicker, targetError, checkingTarget, runCurrent, closePicker, connectAndReplay, review };
}
