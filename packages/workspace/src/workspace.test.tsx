// @vitest-environment jsdom

import { examples, markets, starterStrategy, toDraft } from "@diskari/core";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultRange, executeRun, replayInput, useWorkspace } from "./index";
import { botId, btc15mBot, localId, sameDocument, starter, useBotPersistence, type BotWorkspace } from "./persistence";
import { deferred } from "../../../test/support/deferred";

afterEach(cleanup);

const accountId = "user-1";
const initial: BotWorkspace = { version: 1, bots: [starter, btc15mBot], activeId: starter.id };
function stores(remote: unknown = initial) {
  return {
    store: { read: vi.fn<() => Promise<unknown>>().mockResolvedValue(remote),
      write: vi.fn<(snapshot: BotWorkspace) => Promise<"saved" | "conflict">>().mockResolvedValue("saved") },
    history: { read: vi.fn<(key: string) => Promise<string | null>>().mockResolvedValue(null),
      write: vi.fn<(key: string, value: string) => Promise<void>>().mockResolvedValue(undefined) },
  };
}

function setupWorkspace(editingNew = false, url = "/api/strategy-proposals", remote: unknown = initial) {
  const { store, history } = stores(remote);
  return {
    ...renderHook(({ editingNew }) => useWorkspace(store, history, accountId, url, editingNew),
      { initialProps: { editingNew } }),
    store, history,
  };
}

function updateName(result: ReturnType<typeof setupWorkspace>["result"], name: string) {
  act(() => result.current.updateDraft((draft) => ({ ...draft, name })));
}

describe("workspace bots and revisions", () => {
  it("keeps an unsaved new bot private, then publishes a valid first revision", async () => {
    const { result, rerender, store } = setupWorkspace(true);
    expect(result.current.commitNew()).toBeNull();
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.subject?.id).not.toBe(starter.id);
    expect(result.current.state.bots).toEqual([starter, btc15mBot]);
    updateName(result, "");
    expect(result.current.commitNew()).toBeNull();
    expect(result.current.save()).toBeNull();
    updateName(result, "New replay bot");
    act(() => expect(result.current.commitNew()).toEqual(expect.any(String)));
    expect(result.current.latest).toMatchObject({ number: 1, strategy: { name: "New replay bot" } });
    expect(result.current.state.bots).toHaveLength(3);
    rerender({ editingNew: false });
    await waitFor(() => expect(store.write).toHaveBeenCalledWith(expect.objectContaining({
      activeId: result.current.bot.id,
    })));
    expect(result.current.save()).toEqual(result.current.latest);
  });

  it("creates, selects, revises, forks, and removes account bots", async () => {
    const { result } = setupWorkspace();
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.remove("missing")).toBe(false);
    act(() => result.current.select("missing"));
    expect(result.current.bot.id).toBe(starter.id);

    act(() => result.current.create());
    const created = result.current.bot.id;
    expect(result.current.latest).toBeUndefined();
    updateName(result, "Morning replay");
    act(() => expect(result.current.save()).toMatchObject({ number: 1, strategy: { name: "Morning replay" } }));
    updateName(result, "Afternoon replay");
    act(() => expect(result.current.save()).toMatchObject({ number: 2, strategy: { name: "Afternoon replay" } }));
    act(() => result.current.select(starter.id));
    expect(result.current.latest?.strategy.name).toBe(starterStrategy.name);

    act(() => result.current.fork(examples[0]));
    const fork = result.current.bot;
    expect(fork.source?.exampleId).toBe(examples[0].id);
    act(() => result.current.fork(examples[0], { author: "reader", text: "Reduce the entry window." }));
    expect(result.current.bot.id).toBe(fork.id);
    expect(result.current.feedback?.author).toBe("reader");
    act(() => result.current.remove(created));
    expect(result.current.bot.id).toBe(fork.id);
    act(() => result.current.remove(fork.id));
    expect(result.current.bot.id).toBe(starter.id);
    act(() => result.current.remove(starter.id));
    expect(result.current.bot.id).toBe(btc15mBot.id);
    act(() => result.current.remove(btc15mBot.id));
    expect(result.current.state.activeId).toBe("");
    expect(result.current.bot).toBeUndefined();
    await waitFor(() => expect(result.current.syncStatus).toBe("saved"));
  });

  it("keeps chat history on a new bot and on a saved revision", async () => {
    const { result } = setupWorkspace(true);
    await waitFor(() => expect(result.current.ready).toBe(true));
    const history = [{ id: "1", role: "user" as const, text: "Buy YES under 35¢." }];
    act(() => result.current.setChat(history));
    expect(result.current.subject?.messages).toEqual(history);
    expect(result.current.state.bots[0].messages).toBeUndefined();
    updateName(result, "Threshold");
    act(() => result.current.commitNew());
    expect(result.current.bot.messages).toEqual(history);
    act(() => result.current.setChat([
      ...history,
      { id: "2", role: "assistant", kind: "text", text: "Saved the first version." },
    ]));
    expect(result.current.bot.messages).toHaveLength(2);
  });

  it("stores at most 30 replay summaries on the device", async () => {
    const { result, history, store } = setupWorkspace();
    await waitFor(() => expect(result.current.ready).toBe(true));
    const market = markets[0];
    const run = executeRun(starter.id, starter.revisions[0], market, defaultRange(market));
    const summaries = Array.from({ length: 31 }, (_, index) => ({ ...run.primary, id: String(index) }));
    act(() => result.current.record(summaries));
    expect(result.current.state.runs.map(({ id }) => id)).toEqual(summaries.slice(0, 30).map(({ id }) => id));
    await waitFor(() => expect(history.write).toHaveBeenLastCalledWith(
      "diskari.replay-history.v1:user-1", JSON.stringify(summaries.slice(0, 30)),
    ));
    expect(store.write).not.toHaveBeenCalled();
    expect(replayInput("2025-01-01T00:00", "2025-01-01T01:00", "100", ".02")).toEqual({
      from: Date.parse("2025-01-01T00:00Z"), to: Date.parse("2025-01-01T01:00Z"), cash: 1_000_000, fee: 200,
    });
  });
});

describe("workspace proposal handling", () => {
  it("does not send incomplete requests and explains missing configuration", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { result } = setupWorkspace(false, "");
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(() => result.current.generate());
    expect(result.current.aiError).toMatch(/Describe a strategy/);
    act(() => result.current.setPrompt("Change side"));
    updateName(result, "");
    await act(() => result.current.generate());
    expect(result.current.aiError).toMatch(/Fix the highlighted/);
    updateName(result, "Valid name");
    await act(() => result.current.generate());
    expect(result.current.aiError).toMatch(/EXPO_PUBLIC_API_URL/);
    act(() => result.current.remove(starter.id));
    act(() => result.current.remove(btc15mBot.id));
    await act(() => result.current.generate());
    expect(result.current.aiError).toMatch(/Create a bot/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renders clarifications, rejects stale proposals, and applies a fresh draft", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { result } = setupWorkspace();
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.setPrompt("Change side"));
    fetch.mockResolvedValueOnce(Response.json({ type: "clarification", question: "Which side?" }));
    await act(() => result.current.generate());
    expect(result.current.proposal?.result).toEqual({ type: "clarification", question: "Which side?" });
    act(() => result.current.apply());
    expect(result.current.subject?.draft.side).toBe("yes");

    const proposed = { ...starterStrategy, side: "no" };
    fetch.mockImplementation(async () => Response.json({ type: "proposal", strategy: proposed, explanation: "Change side" }));
    await act(() => result.current.generate());
    updateName(result, "A newer edit");
    expect(result.current.stale).toBe(true);
    act(() => result.current.apply());
    expect(result.current.subject?.draft.name).toBe("A newer edit");
    await act(() => result.current.generate());
    expect(result.current.stale).toBe(false);
    act(() => result.current.apply());
    expect(result.current.subject?.draft.side).toBe("no");
    expect(result.current.latest?.strategy.side).toBe("yes");
    expect(result.current.proposal).toBeNull();
    await waitFor(() => expect(result.current.syncStatus).toBe("saved"));
  });

  it.each([
    [() => Response.json({ error: "Model is offline" }, { status: 503 }), /Model is offline/],
    [() => Response.json({ type: "unknown" }), /could not read/],
    [() => Response.json({ type: "proposal", strategy: { ...starterStrategy, contracts: -1 } }), /invalid rules/],
    [() => { throw new TypeError("network"); }, /could not reach/],
    [() => { throw "unexpected failure"; }, /could not generate/],
  ] as const)("shows the proposal request error %#", async (respond, message) => {
    vi.stubGlobal("fetch", vi.fn(async () => respond()));
    const { result } = setupWorkspace();
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.setPrompt("Change side"));
    await act(() => result.current.generate());
    expect(result.current.aiError).toMatch(message);
    expect(result.current.busy).toBe(false);
  });

  it("ignores a response after changing bots and aborts its signal", async () => {
    const pending = deferred<Response>();
    const fetch = vi.fn<(_url: string, options: RequestInit) => Promise<Response>>(() => pending.promise);
    vi.stubGlobal("fetch", fetch);
    const { result } = setupWorkspace();
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.setFeedback({ author: "tester", text: "Set a maximum spread." }));
    act(() => { void result.current.generate(); });
    expect(result.current.busy).toBe(true);
    await act(() => result.current.generate());
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toMatchObject({ feedback: "Set a maximum spread." });
    act(() => result.current.create());
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => pending.resolve(Response.json({ type: "clarification", question: "What spread?" })));
    expect(result.current.proposal).toBeNull();
    expect(result.current.busy).toBe(false);
  });
});

describe("workspace persistence", () => {
  it("initializes an empty cloud workspace and tolerates broken device history", async () => {
    const { store, history } = stores(null);
    history.read.mockResolvedValue("invalid JSON");
    const { result } = renderHook(() => useBotPersistence(store, history, accountId));
    await waitFor(() => expect(result.current.syncStatus).toBe("saved"));
    expect(store.write).toHaveBeenCalledWith(initial);
    const legacy = { version: 1 as const, bots: [starter], activeId: starter.id };
    store.read.mockResolvedValue(legacy);
    act(() => result.current.reloadWorkspace());
    await waitFor(() => expect(result.current.workspace.bots.map((bot) => bot.id)).toEqual([starter.id, btc15mBot.id]));
    await waitFor(() => expect(store.write).toHaveBeenLastCalledWith(expect.objectContaining({
      bots: [starter, btc15mBot],
    })));
    expect(result.current.runs).toEqual([]);
  });

  it("recovers from a malformed workspace through Retry loading", async () => {
    const { store, history } = stores({ version: 1, bots: [{ ...starter, draft: {} }] });
    store.read.mockResolvedValueOnce({ version: 1, bots: [{ ...starter, revisions: [{ number: 0.5 }] }] });
    const { result } = renderHook(() => useBotPersistence(store, history, accountId));
    await waitFor(() => expect(result.current.syncStatus).toBe("error"));
    act(() => result.current.retrySync());
    await waitFor(() => expect(store.read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.syncStatus).toBe("error"));
    store.read.mockResolvedValue({ ...initial, activeId: "missing" });
    act(() => result.current.retrySync());
    await waitFor(() => expect(result.current.syncStatus).toBe("saved"));
    expect(result.current.workspace.activeId).toBe(starter.id);
  });

  it("retries the unacknowledged write before sending newer edits", async () => {
    const { store, history } = stores();
    const first = deferred<"saved" | "conflict">();
    store.write.mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => useBotPersistence(store, history, accountId));
    await waitFor(() => expect(result.current.ready).toBe(true));
    const snapshot = (name: string) => ({ ...initial, bots: [{ ...starter, draft: { ...starter.draft, name } }] });
    act(() => result.current.setWorkspace(snapshot("First")));
    act(() => result.current.setWorkspace(snapshot("Second")));
    expect(store.write).toHaveBeenCalledTimes(1);
    await act(async () => first.reject(new Error("lost response")));
    expect(result.current.syncStatus).toBe("error");
    act(() => result.current.retrySync());
    await waitFor(() => expect(result.current.syncStatus).toBe("saved"));
    expect(store.write.mock.calls.map(([value]) => value.bots[0].draft.name)).toEqual(["First", "First", "Second"]);
  });

  it("pauses on conflict and reloads the newer cloud draft", async () => {
    const { result, store } = setupWorkspace();
    await waitFor(() => expect(result.current.ready).toBe(true));
    store.write.mockResolvedValueOnce("conflict");
    updateName(result, "Unsynced");
    await waitFor(() => expect(result.current.syncStatus).toBe("conflict"));
    updateName(result, "Still local");
    expect(store.write).toHaveBeenCalledTimes(1);
    store.read.mockResolvedValue({ ...initial, bots: [{ ...starter, draft: toDraft({ ...starterStrategy, name: "Cloud edit" }) }] });
    act(() => result.current.reloadWorkspace());
    await waitFor(() => expect(result.current.syncStatus).toBe("saved"));
    expect(result.current.bot.draft.name).toBe("Cloud edit");
  });

  it("keeps readable chat history and drops malformed messages", async () => {
    const { store, history } = stores({
      ...initial,
      bots: [{
        ...starter,
        messages: [
          { id: "1", role: "user", text: "Use NO." },
          { role: "user", text: "Missing id" },
          { id: "2", role: "assistant", kind: "question", question: "Which side?", options: ["YES", "NO", ""] },
        ],
      }],
    });
    const { result } = renderHook(() => useBotPersistence(store, history, accountId));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.workspace.bots[0].messages).toEqual([
      { id: "1", role: "user", text: "Use NO." },
      { id: "2", role: "assistant", kind: "question", question: "Which side?", options: ["YES", "NO"] },
    ]);
  });

  it("compares JSONB documents independent of object key order", () => {
    expect(sameDocument({ b: [1, null], a: { y: 2, x: 1 } }, { a: { x: 1, y: 2 }, b: [1, null] })).toBe(true);
    expect(sameDocument({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
  });

  it("avoids reserved and existing bot IDs and can fall back without crypto", () => {
    vi.stubGlobal("crypto", { randomUUID: vi.fn().mockReturnValueOnce("existing-1").mockReturnValueOnce("reserved-2") });
    expect(botId(["existing"])).toBe("reserved");
    vi.stubGlobal("crypto", undefined);
    expect(localId()).toMatch(/^[a-z0-9]+-[a-z0-9]+$/);
  });
});
