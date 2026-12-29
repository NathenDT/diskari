// @vitest-environment jsdom

import { betaRoundMs, betaStartingCash, csvTemplate, promptExamples, starterStrategy, type KalshiReplaySummary, type KalshiTarget } from "@diskari/core";
import { createClient } from "@supabase/supabase-js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountId, adminPlan, otherPost, publishedTarget, savedWorkspace, starterId, workspaceServer } from "../../../test/support/workspace-server";
import BotDetailPage, { metadata as botMetadata } from "../app/(workspace)/bots/[id]/page";
import NewBotPage, { metadata as newBotMetadata } from "../app/(workspace)/bots/new/page";
import BotsPage, { metadata as botsMetadata } from "../app/(workspace)/bots/page";
import FeedPage, { metadata as feedMetadata } from "../app/(workspace)/feed/page";
import WorkspaceLayout from "../app/(workspace)/layout";
import ReplayPage, { generateMetadata as replayMetadata } from "../app/(workspace)/replay/page";
import SettingsPage, { metadata as settingsMetadata } from "../app/(workspace)/settings/page";
import { useDiskariWorkspace } from "../app/diskari";

const router = vi.hoisted(() => ({
  pathname: "/feed", push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), requireWorkspaceSession: vi.fn(), requireWorkspaceAccount: vi.fn(),
  client: vi.fn(), readWebPlan: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => router.pathname,
  useSelectedLayoutSegment: () => router.pathname.split("/")[1],
}));
vi.mock("next/link", () => ({
  default: ({ href, onNavigate, ...props }: ComponentProps<"a"> & { onNavigate?: () => void }) =>
    <a {...props} href={href} onClick={(event) => { event.preventDefault(); onNavigate?.(); }} />,
}));
vi.mock("../utils/supabase/session", () => ({
  requireWorkspaceSession: router.requireWorkspaceSession, requireWorkspaceAccount: router.requireWorkspaceAccount,
}));
vi.mock("../utils/supabase/client", () => ({ createClient: router.client }));
vi.mock("../utils/supabase/account-plan", () => ({ readWebPlan: router.readWebPlan }));
vi.mock("../utils/trading-profile", async (importOriginal) => ({
  ...await importOriginal<typeof import("../utils/trading-profile")>(), tradingProfileMatchesDatabase: async () => true,
}));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (name: string | RegExp) => screen.getByLabelText(name);
const change = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

function connect(server: ReturnType<typeof workspaceServer>) {
  router.client.mockReturnValue(createClient("https://diskari.test", "test-token", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, storageKey: crypto.randomUUID() },
    db: { retry: false },
    global: { fetch: server.fetch },
  }));
}

async function openPage(path: string, page: ReactNode, strict = false) {
  router.pathname = path;
  const layout = await WorkspaceLayout({ children: page });
  return render(strict ? <StrictMode>{layout}</StrictMode> : layout);
}

async function followNewChat(view: Awaited<ReturnType<typeof openPage>>) {
  expect(router.replace).toHaveBeenCalledOnce();
  const [path] = router.replace.mock.calls[0] as [string];
  expect(path).toMatch(/^\/bots\/[a-z0-9]+$/);
  const id = path.split("/").at(-1)!;
  router.pathname = path;
  view.rerender(await WorkspaceLayout({ children: await BotDetailPage({ params: Promise.resolve({ id }) }) }));
  return id;
}

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  router.requireWorkspaceSession.mockResolvedValue(accountId);
  router.requireWorkspaceAccount.mockResolvedValue({ id: accountId, email: "tester@example.test" });
  router.readWebPlan.mockResolvedValue(adminPlan);
  connect(workspaceServer());
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(cleanup);

it("requires a plan for new accounts and keeps an expired account from restarting its trial", async () => {
  router.readWebPlan.mockResolvedValue({ ...adminPlan, role: "member" });
  const view = await openPage("/settings", await SettingsPage());
  expect(screen.getByRole("heading", { name: "Choose a plan" })).toBeTruthy();
  expect(button("Start free trial")).toHaveProperty("disabled", false);
  expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull();
  router.readWebPlan.mockResolvedValue({ ...adminPlan, role: "member", trialStartedAt: "2025-03-01T00:00:00Z",
    trialEndsAt: "2025-03-08T00:00:00Z", requestedPlan: "ten_bots" });
  view.rerender(await WorkspaceLayout({ children: await SettingsPage() }));
  expect(screen.getByRole("heading", { name: "Your free trial ended" })).toBeTruthy();
  expect(button("Trial ended")).toHaveProperty("disabled", true);
  expect(screen.getByRole("status").textContent).toContain("10-bot plan");
});

it("uses a short document title on each workspace page", () => {
  expect(feedMetadata.title).toBe("feed");
  expect(botsMetadata.title).toBe("bots");
  expect(newBotMetadata.title).toBe("new bot");
  expect(botMetadata.title).toBe("bot");
  expect(replayMetadata().title).toBe("replay");
  expect(settingsMetadata.title).toBe("settings");
});

it("runs a saved revision in beta and reloads the settlement and rule evidence from the account", async () => {
  vi.stubEnv("DISKARI_TRADING_PROFILE", "beta");
  const server = workspaceServer(savedWorkspace(), 1, true);
  connect(server);
  const path = `/bots/${starterId}`;
  const view = await openPage(path, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  await screen.findByRole("tab", { name: "Replay" });
  openTab("Replay");
  expect(await screen.findByText(/Synthetic event market · Settled round/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Kalshi lookup" })).toBeNull();
  click("Run replay");
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  openTab("Paper");
  fireEvent.click(await screen.findByRole("button", { name: "Run strategy" }));
  expect(screen.getByText(/Run version 1 in the .* on the synthetic event market/)).toBeTruthy();
  click("Confirm run");
  await waitFor(() => expect(server.betaPaper.runs).toHaveLength(1));
  await screen.findByRole("button", { name: "Hide paper activity" });
  expect(server.paperActions).toEqual([]);
  const run = server.betaPaper.runs[0];
  expect(run.revision_number).toBe(1);
  run.outcome = "yes";
  run.cash = betaStartingCash + 29_000;
  server.betaPaper.fills.set(run.id, [{
    tick: 10, cash_after: betaStartingCash - 21_000, trade: {
      time: run.round * betaRoundMs + 100_000, type: "entry", side: "yes", contracts: 5, fee: 1000, price: 4000,
      trigger: { time: run.round * betaRoundMs + 90_000, match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 35, observed: 38 }] },
    },
  }]);
  click("Hide paper activity");
  click("Paper activity");
  expect(await screen.findByText("Midpoint ≥ 35¢ · observed 38¢")).toBeTruthy();
  expect(screen.getByText(/Entry rule matched/)).toBeTruthy();
  view.unmount();
  await openPage("/replay", await ReplayPage());
  expect(await screen.findByText(/Settled YES · Final cash \$1,002.90/)).toBeTruthy();
  expect(await screen.findByText("Bought 5 YES at $0.40 per contract")).toBeTruthy();
  expect(screen.getByText("Midpoint ≥ 35¢ · observed 38¢")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Feed" })).toBeNull();
});

it("creates an account bot after checking rules and editing entry and exit groups", async () => {
  const server = workspaceServer();
  connect(server);
  await openPage("/bots/new", await NewBotPage());
  await screen.findByRole("heading", { name: "Strategy rules" });
  const editor = within(screen.getByRole("region", { name: "Strategy rules" }));
  change("Strategy name", " ");
  expect(editor.getByRole("button", { name: "Create bot" })).toHaveProperty("disabled", true);
  expect(screen.getByText(/Enter a name of 1 to 60 characters/)).toBeTruthy();
  change(/Strategy name/, "Afternoon strategy");
  change("Description", "Test a narrow spread.");
  click("NO");
  click("Use agent");
  change("What the agent should weigh", "Weigh the event, not the quote.");
  change(/Minimum edge/, "8");
  expect(screen.getByText("Paper trading follows the agent. This snapshot replays the price rules.")).toBeTruthy();
  expect(screen.queryByRole("group", { name: "Contract side" })).toBeNull();
  change("Contracts / entry", "5");
  change(/Max entry cost/, "250");
  change(/Re-entry cooldown/, "3");
  click("Add exit rules");
  click("Hold to settlement");
  const entry = within(screen.getByRole("group", { name: "Entry rules" }));
  fireEvent.click(entry.getByRole("button", { name: "Add condition" }));
  change("Entry rules match mode", "any");
  change("Entry rules condition 2 signal", "spread");
  change("Entry rules condition 2 operator", "lte");
  change("Entry rules condition 2 threshold", "2");
  expect(screen.getByText("Bid–ask spread ≤ 2¢")).toBeTruthy();
  click("Remove entry condition 1");
  fireEvent.click(editor.getByRole("button", { name: "Create bot" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0].strategy).toMatchObject({
    name: "Afternoon strategy", side: "higher", contracts: 5, maxEntryCostCents: 250, cooldownMinutes: 3,
    entry: { match: "any", conditions: [{ signal: "spread", operator: "lte", value: 2 }] }, exit: null,
    agent: { brief: "Weigh the event, not the quote.", minEdgeCents: 8 },
  }));
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/bots\/[a-z0-9]+$/));
});

it("shows the agent to an admin or the 10-bot plan", async () => {
  const trial = { ...adminPlan, role: "member" as const, trialStartedAt: adminPlan.checkedAt, trialEndsAt: "2025-03-26T19:00:00.000Z" };
  router.readWebPlan.mockResolvedValue(trial);
  const member = await openPage("/bots/new", await NewBotPage());
  expect(await screen.findByRole("heading", { name: "Strategy rules" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Use agent" })).toBeNull();
  member.unmount();
  router.readWebPlan.mockResolvedValue({ ...trial, activePlan: "five_bots" });
  const five = await openPage("/bots/new", await NewBotPage());
  expect(await screen.findByRole("heading", { name: "Strategy rules" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Use agent" })).toBeNull();
  five.unmount();
  router.readWebPlan.mockResolvedValue({ ...trial, activePlan: "ten_bots" });
  await openPage("/bots/new", await NewBotPage());
  expect(await screen.findByRole("button", { name: "Use agent" })).toBeTruthy();
});

it("creates and lists the new chat before the first assistant reply", async () => {
  const server = workspaceServer();
  connect(server);
  let finish!: (result: Response) => void;
  const response = new Promise<Response>((resolve) => { finish = resolve; });
  const request = vi.fn<typeof fetch>().mockReturnValue(response);
  vi.stubGlobal("fetch", request);
  const view = await openPage("/bots/new", await NewBotPage());
  expect(await screen.findByRole("heading", { name: "What should this bot do?" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Strategy rules" })).toBeTruthy();
  expect(server.writes).toHaveLength(0);
  const firstMessage = "Buy YES in daily NYC temperature markets";
  sendChat(firstMessage);
  const id = await followNewChat(view);
  expect(screen.getByRole("log").textContent).toContain(firstMessage);
  expect(screen.getByText("Drafting the strategy…")).toBeTruthy();
  expect(screen.getByRole("link", { name: firstMessage }).getAttribute("href")).toBe(`/bots/${id}`);
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)).toMatchObject({
    id, draft: { name: firstMessage }, revisions: [], messages: [{ role: "user", text: firstMessage }],
  }));
  expect(request).toHaveBeenCalledExactlyOnceWith("/api/strategy-proposals", expect.objectContaining({
    method: "POST",
    body: expect.stringContaining(firstMessage),
  }));
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    currentStrategy: null, kalshi: { currentTarget: null, nameChat: true },
  });

  router.pathname = `/bots/${starterId}`;
  view.rerender(await WorkspaceLayout({ children: await BotDetailPage({ params: Promise.resolve({ id: starterId }) }) }));
  await screen.findByRole("heading", { name: "How should this strategy change?" });
  await act(() => finish(Response.json({ type: "clarification", question: "Which city?", chatTitle: "Daily NYC Temperature" })));
  expect(screen.queryByText("Which city?")).toBeNull();
  router.pathname = `/bots/${id}`;
  view.rerender(await WorkspaceLayout({ children: await BotDetailPage({ params: Promise.resolve({ id }) }) }));
  expect(await screen.findByText("Which city?")).toBeTruthy();
  expect(screen.getByLabelText("Your answer")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Daily NYC Temperature" }).getAttribute("href")).toBe(`/bots/${id}`);
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.draft.name).toBe("Daily NYC Temperature"));

  router.pathname = "/bots";
  view.rerender(await WorkspaceLayout({ children: await BotsPage() }));
  expect(screen.getByRole("link", { name: /Daily NYC Temperature.*Draft/ }).getAttribute("href")).toBe(`/bots/${id}`);
});

it("continues a clarification in the same bot and saves version one explicitly", async () => {
  const server = workspaceServer();
  connect(server);
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ type: "clarification", question: "Which contract side?", options: ["YES", "NO"] }))
    .mockResolvedValueOnce(Response.json({
      type: "proposal",
      strategy: { ...starterStrategy, name: "Threshold Fade", side: "no" },
      explanation: "Named it Threshold Fade and used the NO side.",
    }));
  vi.stubGlobal("fetch", request);
  const view = await openPage("/bots/new", await NewBotPage());
  await screen.findByRole("heading", { name: "What should this bot do?" });
  const example = promptExamples[0];
  expect(screen.queryByText(example.text)).toBeNull();
  const card = button(/Price threshold/);
  expect(card.textContent).toContain(example.description);
  fireEvent.click(card);
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body)).prompt).toBe(`User: ${example.text}`);
  const id = await followNewChat(view);
  const chat = () => within(screen.getByRole("region", { name: "Strategy chat" }));
  expect(await screen.findByText("Which contract side?")).toBeTruthy();
  fireEvent.click(chat().getByRole("button", { name: "NO" }));
  expect(await screen.findByText("Named it Threshold Fade and used the NO side.")).toBeTruthy();
  openTab("Strategy");
  expect(field("Strategy name")).not.toHaveProperty("value", "Threshold Fade");
  openTab("Chat");
  fireEvent.click(chat().getByRole("button", { name: "Apply to draft" }));
  openTab("Strategy");
  expect(field("Strategy name")).toHaveProperty("value", "Threshold Fade");
  change("Description", "Manual adjustment to the proposal");
  click("Save revision");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0].strategy).toMatchObject({
    name: "Threshold Fade", side: "no", description: "Manual adjustment to the proposal",
  }));
  expect(server.writes.at(-1)?.bots.at(-1)?.messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ role: "user", text: "NO" }),
    expect.objectContaining({ role: "assistant", kind: "question", question: "Which contract side?" }),
  ]));
  expect(server.writes.at(-1)?.bots.filter((bot) => bot.id === id)).toHaveLength(1);
  expect(router.replace).toHaveBeenCalledOnce();
  const continuation = JSON.parse(String(request.mock.calls[1]?.[1]?.body));
  expect(continuation.currentStrategy).toBeNull();
  expect(continuation.prompt).toContain("Which contract side?");
  expect(continuation.prompt).toContain("User: NO");
});

it("keeps the first chat and its fallback name when the proposal service fails", async () => {
  const server = workspaceServer();
  connect(server);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "The AI service is unavailable." }, { status: 502 })));
  const view = await openPage("/bots/new", await NewBotPage());
  await screen.findByRole("heading", { name: "What should this bot do?" });
  sendChat("A Bitcoin strategy with a spread filter");
  const id = await followNewChat(view);
  expect(await screen.findByText("The AI service is unavailable.")).toBeTruthy();
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)).toMatchObject({
    id, draft: { name: "A Bitcoin strategy with a spread filter" }, revisions: [],
    messages: [
      { role: "user", text: "A Bitcoin strategy with a spread filter" },
      { role: "assistant", text: "The AI service is unavailable." },
    ],
  }));
});

it("shows the saved conversation when a bot is opened again", async () => {
  const workspace = savedWorkspace();
  workspace.bots[0].messages = [
    { id: "user-1", role: "user", text: "Use a tighter spread." },
    {
      id: "assistant-1", role: "assistant", kind: "proposal", explanation: "Tightened the spread.",
      changes: [{ label: "Entry rules", before: "Old", after: "New" }], status: "applied",
    },
  ];
  connect(workspaceServer(workspace));
  await openPage("/bots/" + starterId, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  expect(await screen.findByText("Use a tighter spread.")).toBeTruthy();
  expect(screen.getByText("Tightened the spread.")).toBeTruthy();
  expect(screen.getByText("Added to the draft.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Price threshold/ })).toBeNull();
});

it("revises a saved bot from the chat, then saves and opens replay", async () => {
  const server = workspaceServer();
  connect(server);
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ type: "clarification", question: "Which side?", options: ["YES", "NO"] }))
    .mockResolvedValueOnce(Response.json({
      type: "proposal", strategy: { ...starterStrategy, side: "no" }, explanation: "Switched the contract side.",
    }));
  vi.stubGlobal("fetch", request);
  await openPage("/bots/" + starterId, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  expect(await screen.findByRole("heading", { name: "How should this strategy change?" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1, name: "Closing Bell" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "AI Strategy Assistant" })).toBeNull();
  const chat = () => within(screen.getByRole("region", { name: "Strategy chat" }));
  fireEvent.click(chat().getByRole("button", { name: /Price threshold/ }));
  expect(await screen.findByText("Which side?")).toBeTruthy();
  fireEvent.click(chat().getByRole("button", { name: "NO" }));
  expect(await screen.findByText("Switched the contract side.")).toBeTruthy();
  openTab("Strategy");
  expect(button("NO").getAttribute("aria-pressed")).toBe("false");
  openTab("Chat");
  fireEvent.click(chat().getByRole("button", { name: "Apply to draft" }));
  expect(chat().getByText("Added to the draft.")).toBeTruthy();
  openTab("Strategy");
  expect(button("NO").getAttribute("aria-pressed")).toBe("true");
  click("Save revision");
  await waitFor(() => expect(server.writes.at(-1)?.bots[0].revisions.at(-1)?.strategy.side).toBe("no"));
  click("Open replay");
  expect(screen.getByRole("tab", { name: "Replay", selected: true })).toBeTruthy();
  expect(field("Strategy revision")).toHaveProperty("value", "2");
});

it("sends edited feed feedback separately and reviews it without saving or replaying", async () => {
  const workspace = savedWorkspace(true);
  workspace.bots[0].draft.contracts = "6";
  workspace.bots[0].kalshiTarget = publishedTarget;
  const server = workspaceServer(workspace);
  connect({ ...server, fetch: (input, init) => String(input).endsWith("/rpc/feed_suggestion")
    ? Promise.resolve(Response.json([{ bot_id: starterId, revision_number: 1, author_name: "reader", body: "Change the entry size." }]))
    : server.fetch(input, init) });
  const request = vi.fn().mockResolvedValue(Response.json({
    type: "proposal", strategy: { ...starterStrategy, contracts: 7 }, explanation: "Use seven contracts.",
  }));
  vi.stubGlobal("fetch", request);
  await openPage(`/bots/${starterId}`, await BotDetailPage({
    params: Promise.resolve({ id: starterId }), searchParams: Promise.resolve({ postId: otherPost, replyId: accountId }),
  }));

  expect(await screen.findByText("Feedback from @reader")).toBeTruthy();
  expect(screen.getByText("Published as Version 1. The proposal will use your unsaved draft based on Version 2.")).toBeTruthy();
  expect(field("Suggestion context")).toHaveProperty("value", "Change the entry size.");
  expect(request).not.toHaveBeenCalled();
  change("Suggestion context", "Use seven contracts.");
  click("Send");
  await screen.findByRole("button", { name: "Apply to draft" });
  expect(JSON.parse(String(request.mock.calls[0][1].body))).toMatchObject({
    prompt: "User: Propose a change based on this feedback.", feedback: "Use seven contracts.", currentStrategy: { contracts: 6 },
  });
  openTab("Strategy");
  expect(field("Contracts / entry")).toHaveProperty("value", "6");
  openTab("Chat");
  click("Apply to draft");
  expect(screen.getByText("Added to the draft.")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(server.writes.at(-1)?.bots[0].draft.contracts).toBe("7"));
  expect(server.writes.at(-1)?.bots[0].revisions).toHaveLength(2);
  click("Remove suggestion");
  expect(screen.queryByLabelText("Suggestion context")).toBeNull();
  expect(button("Send")).toHaveProperty("disabled", true);
});

it("requires explicit deletion confirmation and displays a missing bot", async () => {
  const server = workspaceServer();
  connect(server);
  const screenView = await openPage("/bots", await BotsPage());
  await screen.findByRole("heading", { name: "Saved bots" });
  click("Delete Closing Bell");
  click("Cancel");
  expect(server.writes).toEqual([]);
  click("Delete Closing Bell");
  click("Delete");
  expect((await screen.findAllByText("BTC 15m favorite")).length).toBeGreaterThan(0);
  click("Delete BTC 15m favorite");
  click("Delete");
  expect(await screen.findByText(/No bots yet. Create one/)).toBeTruthy();
  await waitFor(() => expect(server.writes.at(-1)?.bots).toEqual([]));

  screenView.unmount();
  await openPage("/bots/missing", await BotDetailPage({ params: Promise.resolve({ id: "missing" }) }));
  expect(await screen.findByRole("heading", { name: "This bot is not in your account." })).toBeTruthy();
});

it("retries workspace loading and offers reload on a revision conflict", async () => {
  const server = workspaceServer();
  server.fail.read = true;
  connect(server);
  await openPage("/bots/" + starterId, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  expect(await screen.findByText(/couldn’t load your bots/)).toBeTruthy();
  server.fail.read = false;
  click("Retry loading");
  await screen.findByRole("tab", { name: "Strategy" });
  openTab("Strategy");
  server.fail.conflict = true;
  change("Description", "Unsynced edit");
  expect(await screen.findByText(/workspace changed in another session/)).toBeTruthy();
  click("Discard unsynced edits and reload");
  await screen.findByRole("tab", { name: "Strategy" });
  openTab("Strategy");
  await waitFor(() => expect(field("Description")).toHaveProperty("value", starterStrategy.description));
});

it("imports quote history, reports invalid replay input, and compares two saved revisions", async () => {
  connect(workspaceServer(savedWorkspace(true)));
  await openPage("/replay", await ReplayPage());
  await screen.findByRole("heading", { name: "Configure replay" });
  click("Import CSV");
  click("Import quotes");
  expect(screen.getByText("Choose a quote CSV.")).toBeTruthy();
  change("Market label", "Imported rate decision");
  change("Market close (UTC)", "2025-03-19T19:04");
  change("Settlement time (optional, UTC)", "2025-03-19T19:05");
  change("Settlement outcome", "no");
  const quote = new File([csvTemplate], "quotes.csv", { type: "text/csv" });
  await userEvent.upload(field("Quote file"), quote);
  click("Import quotes");
  expect(await screen.findByRole("option", { name: "Imported rate decision (CSV)" })).toBeTruthy();

  click("Advanced settings");
  change("Starting cash (USD)", "bad");
  click("Run replay");
  expect(screen.getByRole("alert").textContent).toMatch(/starting cash/);
  change("Starting cash (USD)", "100");
  change(/Simulated fee per contract/, "0.01");
  change("Historical market", "rate-decision");
  change("From (UTC)", "2025-03-19T18:05");
  change("To (UTC)", "2025-03-19T20:03");
  change("Strategy revision", "1");
  change("Compare with", "2");
  click("Compare revisions");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Version 1 result" }));
  expect(screen.getByRole("heading", { name: "Version 2 result" })).toBeTruthy();
  expect(screen.getAllByRole("img", { name: /Simulated P&L over time/ })).toHaveLength(2);
  expect(screen.queryByText(/Showing the previous replay/)).toBeNull();
  click("Advanced settings");
  change("Starting cash (USD)", "bad");
  click("Compare revisions");
  expect(screen.getByText(/Showing the previous replay/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Recent replays" })).toBeTruthy();
  await waitFor(() => expect(JSON.parse(localStorage.getItem("diskari.replay-history.v1:" + accountId) ?? "[]")).toHaveLength(2));
});

it("opens a ready-made bot with its quote history and keeps draft edits and replay selection", async () => {
  const server = workspaceServer();
  connect(server);
  const view = await openPage("/bots/new", await NewBotPage());
  fireEvent.click(await screen.findByRole("button", { name: "Use the Cooling Trend example" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0].strategy.name).toBe("Cooling Trend"));
  const id = server.writes.at(-1)!.bots.at(-1)!.id;
  const detail = await BotDetailPage({ params: Promise.resolve({ id }) });
  router.pathname = `/bots/${id}`;
  view.rerender(await WorkspaceLayout({ children: detail }));
  expect(await screen.findByRole("tab", { name: "Strategy", selected: true })).toBeTruthy();
  expect(field("Strategy name")).toHaveProperty("value", "Cooling Trend");
  change("Description", "Saved second revision");
  click("Save revision");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions).toHaveLength(2));
  change("Description", "Pending rule edit");

  click("Open replay");
  expect(field("Historical market")).toHaveProperty("value", "nyc-high");
  change("Strategy revision", "1");
  click("Run replay");
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Trade log (UTC)" })).toBeTruthy();
  openTab("Strategy");
  expect(field("Description")).toHaveProperty("value", "Pending rule edit");
  openTab("Replay");
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  click("Edit setup");
  expect(field("Strategy revision")).toHaveProperty("value", "1");
  change("Strategy revision", "0");
  click("Run replay");
  expect(screen.getByRole("heading", { name: "Draft result" })).toBeTruthy();
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.draft.description).toBe("Pending rule edit"));
  expect(server.writes.at(-1)?.bots.at(-1)?.revisions).toHaveLength(2);
});

it("publishes a saved bot and uses discussion, like, repost, and fork actions", async () => {
  const server = workspaceServer(savedWorkspace(true));
  server.fail.feed = true;
  connect(server);
  const view = await openPage("/feed", await FeedPage());
  await screen.findByText(/couldn’t load the feed/);
  server.fail.feed = false;
  click("Retry");
  const original = (await screen.findByText("Try a smaller position in the final hour.")).closest("article")!;
  const post = within(original);
  fireEvent.click(post.getByRole("button", { name: "Like" }));
  await post.findByRole("button", { name: "1 like", pressed: true });
  fireEvent.click(post.getByRole("button", { name: "Repost" }));
  await post.findByRole("button", { name: "1 repost", pressed: true });
  fireEvent.click(screen.getByRole("tab", { name: "Latest" }));
  expect(await screen.findByText("tester reposted")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Recommended" }));
  const recommendedOriginal = (await screen.findByText("Try a smaller position in the final hour.")).closest("article")!;
  fireEvent.click(within(recommendedOriginal).getByRole("button", { name: "Reply" }));
  expect(await screen.findByRole("heading", { name: "Replies" })).toBeTruthy();
  change("Write a reply", "I tried a spread limit.");
  const replyForm = screen.getByLabelText("Write a reply").closest("form")!;
  fireEvent.click(within(replyForm).getByRole("button", { name: "Reply" }));
  expect(await screen.findByText("I tried a spread limit.")).toBeTruthy();
  click("Delete reply");
  await waitFor(() => expect(screen.queryByText("I tried a spread limit.")).toBeNull());
  click("Back to discussions");

  expect(screen.queryByRole("heading", { name: "Community feed" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Share a bot" })).toBeNull();
  click("Share a bot");
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Share a bot" }));
  change("Bot", starterId);
  change("Share a bot", "Comparing the latest revision.");
  click("Post");
  const mine = (await within(screen.getByRole("region", { name: "Discussions" }))
    .findByText("Comparing the latest revision.")).closest("article")!;
  expect(screen.queryByRole("textbox", { name: "Share a bot" })).toBeNull();
  fireEvent.click(within(mine).getByRole("button", { name: "Delete post" }));
  await waitFor(() => expect(screen.queryByText("Comparing the latest revision.")).toBeNull());
  const repost = screen.getByText("tester reposted").closest("article")!;
  fireEvent.click(within(repost).getByRole("button", { name: "Use this bot" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)).toMatchObject({
    source: { exampleId: otherPost, creator: "fellow.reader" },
    kalshiTarget: publishedTarget,
    revisions: [{ number: 1, strategy: { ...starterStrategy, side: "no" }, kalshiTarget: publishedTarget }],
  }));
  const id = server.writes.at(-1)!.bots.at(-1)!.id;
  expect(router.push).toHaveBeenCalledWith(`/bots/${id}`);
  router.pathname = `/bots/${id}`;
  view.rerender(await WorkspaceLayout({ children: await BotDetailPage({ params: Promise.resolve({ id }) }) }));
  expect(await screen.findByRole("tab", { name: "Strategy", selected: true })).toBeTruthy();
  expect(button("NO").getAttribute("aria-pressed")).toBe("true");
  openTab("Replay");
  expect(screen.getByText(`Version 1 · ${publishedTarget.title} · ${publishedTarget.ticker}`)).toBeTruthy();
  expect(field("Strategy revision")).toHaveProperty("value", "1");
  expect(field("Historical market")).toHaveProperty("value", "rate-decision");

  openTab("Strategy");
  change("Contracts / entry", "5");
  click("Save revision");
  openTab("Replay");
  change("Strategy revision", "0");
  click("Compare with original");
  expect(field("Strategy revision")).toHaveProperty("value", "2");
  expect(screen.getByRole("heading", { name: "Version 2 vs original" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Original result" })).toBeTruthy();
  expect(screen.getByText("Original · 10")).toBeTruthy();
  expect(screen.getByText("Version 2 · 5")).toBeTruthy();
  for (const metric of ["Simulated net P&L", "Max drawdown", "Simulated fills"]) {
    expect(screen.getAllByText(metric)).toHaveLength(2);
  }
  expect(screen.getByText("2025-03-19 18:00:00 – 2025-03-19 20:03:00 UTC")).toBeTruthy();

  openTab("Strategy");
  change("Contracts / entry", "3");
  click("Save revision");
  openTab("Replay");
  expect(screen.getByText(/This comparison is out of date/)).toBeTruthy();
  click("Compare with original");
  expect(screen.getByText("Version 2 · 5")).toBeTruthy();
  expect(screen.queryByText(/This comparison is out of date/)).toBeNull();

  click("Advanced settings");
  change("From (UTC)", "2025-03-20T18:00");
  change("To (UTC)", "2025-03-20T20:03");
  click("Compare with original");
  expect(screen.getByRole("alert").textContent).toBe("The selected range has no quotes.");
  expect(screen.getByText(/This comparison is out of date/)).toBeTruthy();
  change("Historical market", "nyc-high");
  click("Compare with original");
  expect(screen.getByText("2025-06-11 19:00:00 – 2025-06-11 21:03:00 UTC")).toBeTruthy();
  expect(screen.queryByText(/This comparison is out of date/)).toBeNull();
});

it("prompts for a target when opening a legacy copy on web", async () => {
  const initial = savedWorkspace();
  initial.bots[0].source = { exampleId: otherPost, creator: "fellow.reader", name: starterStrategy.name };
  connect(workspaceServer(initial));
  await openPage(`/bots/${starterId}`, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  expect(await screen.findByText("Choose a Kalshi market or series for linked replays and paper trading.")).toBeTruthy();
  openTab("Replay");
  click("Link Kalshi market");
  expect(screen.getByLabelText("Kalshi market or series ticker")).toBeTruthy();
});

it("opens the account menu, closes it with Escape and navigation, and shows the signed-in account", async () => {
  await openPage("/settings", await SettingsPage());
  expect(screen.getByText("Signed in as tester@example.test")).toBeTruthy();
  click("tester");
  expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  click("tester");
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
  click("tester");
  fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
  expect(screen.queryByRole("menu")).toBeNull();
  await waitFor(() => expect(button("Sign out")).toHaveProperty("disabled", false));
});

it("loads a market window into replay", async () => {
  const market = {
    id: "KXBTC15M-OLD", label: "Bitcoin earlier", context: "Kalshi", source: "kalshi" as const,
    closeTime: Date.parse("2025-03-19T19:15:00Z"),
    settlement: { time: Date.parse("2025-03-19T19:15:00Z"), outcome: "yes" as const },
    quotes: [
      { time: Date.parse("2025-03-19T19:13:00Z"), yesBid: 4000, yesAsk: 4200, volume: 1 },
      { time: Date.parse("2025-03-19T19:14:00Z"), yesBid: 9600, yesAsk: 9800, volume: 1 },
    ],
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/kalshi/markets?ticker=")) return Response.json({ market });
    if (url.includes("/api/kalshi/markets?series=")) {
      const series = new URL(url, "http://localhost").searchParams.get("series");
      return Response.json({
        configured: true, series,
        current: { ticker: `${series}-LIVE`, title: series === "KXHIGHNY" ? "NYC high" : "Open contract", closeTime: Date.now() + 120_000, minutesToClose: 2, yesBid: 3000, yesAsk: 3400 },
        recent: [{ ticker: "KXBTC15M-OLD", title: "Bitcoin earlier", closeTime: market.closeTime, result: "yes" }],
      });
    }
    if (url.includes("/api/kalshi/markets")) return Response.json({ configured: true, series: null, current: null, recent: [] });
    return Response.json({ configured: false });
  }));
  await openPage("/replay", await ReplayPage());
  await screen.findByRole("heading", { name: "Configure replay" });
  click("Kalshi lookup");
  expect(await screen.findByLabelText("Series ticker")).toBeTruthy();
  change("Series ticker", "KXHIGHNY");
  click("Load series");
  expect(await screen.findByText("NYC high · 2m 00s to close")).toBeTruthy();
  change("Market window", "KXBTC15M-OLD");
  click("Load into replay");
  expect(await screen.findByRole("option", { name: "Bitcoin earlier (Kalshi)" })).toBeTruthy();
});

it("requires the workspace provider for consumers", () => {
  expect(() => render(<MissingWorkspace />)).toThrow("Workspace provider is missing.");
});

function MissingWorkspace() {
  useDiskariWorkspace();
  return null;
}

const btcTarget: KalshiTarget = { kind: "series", ticker: "KXBTC15M", title: "Bitcoin 15-minute" };
const candleStart = Date.parse("2025-03-19T19:13:00Z");
const btcReplay: KalshiReplaySummary = {
  target: btcTarget, cash: 10_000_000, fee: 200,
  markets: [
    {
      ticker: "KXBTC15M-A", title: "Bitcoin earlier", from: candleStart, to: candleStart + 120_000, outcome: "yes", netPnl: 2500, drawdown: 400, fills: 2,
      trades: [{ type: "entry", time: candleStart, side: "yes", contracts: 1, price: 5800, fee: 200 }],
    },
    { ticker: "KXBTC15M-B", title: "Bitcoin before that", from: candleStart - 900_000, to: candleStart - 780_000, outcome: "no", netPnl: 0, drawdown: 0, fills: 0 },
  ],
  skipped: [{ ticker: "KXBTC15M-C", reason: "Fewer than two usable quotes." }],
};
function quoteSnapshot() {
  return Response.json({
    configured: true, series: btcTarget.ticker, recent: [],
    current: { ticker: "KXBTC15M-LIVE", title: "Bitcoin now", minutesToClose: 5, yesBid: 5800, yesAsk: 6000 },
  });
}
function sendChat(text: string) {
  change("Describe your strategy", text);
  click("Send");
}

it("resolves a chat market choice and automatically replays the explicitly applied new bot", async () => {
  const server = workspaceServer();
  connect(server);
  const strategy = { ...starterStrategy, name: "Bitcoin favorite", side: "higher" as const, exit: null };
  const proposal = vi.fn()
    .mockImplementationOnce(() => Response.json({ type: "clarification", question: "Which Kalshi series?", options: ["Bitcoin 15-minute (KXBTC15M)", "Bitcoin hourly (KXBTC)"] }))
    .mockImplementationOnce(() => Response.json({ type: "proposal", strategy, explanation: "Buy the higher side.", kalshiTarget: btcTarget }));
  const replay = vi.fn((_input: unknown) => Response.json(btcReplay));
  vi.stubGlobal("fetch", vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/api/strategy-proposals") return proposal(JSON.parse(String(options?.body)));
    if (path === "/api/kalshi/replay") return replay(JSON.parse(String(options?.body)));
    return quoteSnapshot();
  }));
  const view = await openPage("/bots/new", await NewBotPage());
  await screen.findByRole("heading", { name: "What should this bot do?" });
  sendChat("Buy the higher side in Bitcoin markets at 95 cents in the last few minutes.");
  const id = await followNewChat(view);
  fireEvent.click(await screen.findByRole("button", { name: "Bitcoin 15-minute (KXBTC15M)" }));
  await screen.findByText("Buy the higher side.");
  const chat = within(screen.getByRole("region", { name: "Strategy chat" }));
  expect(chat.getByText("Hold to settlement")).toBeTruthy();
  expect(chat.getByText("Bitcoin 15-minute")).toBeTruthy();
  expect(proposal).toHaveBeenLastCalledWith(expect.objectContaining({
    kalshi: { currentTarget: null }, prompt: expect.stringContaining("User: Bitcoin 15-minute (KXBTC15M)"),
  }));
  expect(replay).not.toHaveBeenCalled();
  expect(chat.queryByRole("button", { name: "Create bot" })).toBeNull();
  click("Apply to draft");
  expect(await chat.findByText("2 markets replayed", { exact: false })).toBeTruthy();
  expect(replay).toHaveBeenCalledExactlyOnceWith({ target: btcTarget, strategy });
  expect(chat.getByText(/1 market skipped/)).toBeTruthy();
  expect(within(chat.getByRole("region", { name: "Kalshi quote snapshot" })).getAllByText(/58¢/)).toHaveLength(1);
  expect(server.writes.at(-1)?.bots.at(-1)?.revisions).toEqual([]);
  fireEvent.click(chat.getByRole("button", { name: "Save revision" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0].kalshiTarget).toEqual(btcTarget));
  const created = server.writes.at(-1)!.bots.at(-1)!;
  expect(created.id).toBe(id);
  expect(created.kalshiTarget).toEqual(btcTarget);
  expect(JSON.stringify(created)).not.toContain("netPnl");
  view.unmount();
  await openPage(`/bots/${created.id}`, await BotDetailPage({ params: Promise.resolve({ id: created.id }) }));
  expect(await screen.findByText("Buy the higher side.")).toBeTruthy();
  expect(await screen.findByRole("region", { name: "Kalshi replay results" })).toBeTruthy();
});

it("applies target-only revisions and retries replay with the original rules after edits", async () => {
  const server = workspaceServer();
  connect(server);
  const target = { kind: "market", ticker: "KXBTC15M-A", title: "Bitcoin at noon" } as const;
  const replay = vi.fn()
    .mockImplementationOnce(() => Response.json({ error: "Kalshi history is temporarily unavailable." }, { status: 502 }))
    .mockImplementationOnce(() => Response.json({ ...btcReplay, target, markets: [{ ...btcReplay.markets[1], ticker: target.ticker, title: target.title }], skipped: [] }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/api/strategy-proposals") return Response.json({
      type: "proposal", strategy: starterStrategy, explanation: "Changed the replay target.", kalshiTarget: target,
    });
    return replay(JSON.parse(String(options?.body)));
  }));
  await openPage(`/bots/${starterId}`, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  await screen.findByRole("heading", { name: "How should this strategy change?" });
  sendChat("Use KXBTC15M-A instead.");
  await screen.findByText("Changed the replay target.");
  expect(button("Apply to draft")).toHaveProperty("disabled", false);
  click("Apply to draft");
  expect((await screen.findByRole("alert")).textContent).toBe("Kalshi history is temporarily unavailable.");
  expect(server.writes.at(-1)?.bots[0].revisions).toHaveLength(1);
  fireEvent.click(within(screen.getByRole("region", { name: "Strategy chat" })).getByRole("button", { name: "Save revision" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots[0].revisions[1].kalshiTarget).toEqual(target));
  openTab("Strategy");
  change("Contracts / entry", "17");
  openTab("Chat");
  click("Retry replay");
  expect(await screen.findByText("1 market replayed", { exact: false })).toBeTruthy();
  expect(replay.mock.calls.map(([body]) => body)).toEqual(Array(2).fill({ target, strategy: starterStrategy }));
  expect(within(screen.getByRole("region", { name: "Kalshi replay results" })).getByText("0", { exact: true })).toBeTruthy();
});

it("replays an unlinked saved strategy by verifying a ticker directly", async () => {
  const server = workspaceServer();
  connect(server);
  const lookup = vi.fn()
    .mockImplementationOnce(() => Response.json({ error: "Kalshi could not find that market or series ticker." }, { status: 404 }))
    .mockImplementationOnce(() => Response.json({ target: btcTarget }));
  const replay = vi.fn((_input: unknown) => Response.json(btcReplay));
  const request = vi.fn(async (path: string, options?: RequestInit) => {
    if (path.includes("?target=")) return lookup(path);
    if (path === "/api/kalshi/replay") return replay(JSON.parse(String(options?.body)));
    return quoteSnapshot();
  });
  vi.stubGlobal("fetch", request);
  await openPage(`/bots/${starterId}`, await BotDetailPage({ params: Promise.resolve({ id: starterId }) }));
  await screen.findByRole("tab", { name: "Replay" });
  openTab("Replay");
  click("Link Kalshi market");
  change("Kalshi market or series ticker", "KXUNKNOWN");
  click("Link and replay");
  await screen.findByText("Kalshi could not find that market or series ticker.");
  expect(replay).not.toHaveBeenCalled();
  change("Kalshi market or series ticker", "kxbtc15m");
  click("Link and replay");
  const result = await screen.findByRole("region", { name: "Kalshi replay results" });
  const market = within(result).getByText("KXBTC15M-A").closest("details")!;
  market.open = true;
  expect(within(market).getByRole("heading", { name: "Trade log (UTC)" })).toBeTruthy();
  expect(within(market).getByText(/entry · 1 YES at \$0.58/)).toBeTruthy();
  expect(lookup).toHaveBeenLastCalledWith("/api/kalshi/markets?target=kxbtc15m");
  expect(replay).toHaveBeenCalledExactlyOnceWith({ strategy: starterStrategy, target: btcTarget });
  expect(request.mock.calls.some(([path]) => path === "/api/strategy-proposals")).toBe(false);
  await waitFor(() => expect(server.writes.at(-1)?.bots[0].kalshiTarget).toEqual(btcTarget));
  expect(server.writes.at(-1)?.bots[0].revisions).toHaveLength(1);
});

it("keeps a late replay on the original bot when the user switches chat", async () => {
  const workspace = savedWorkspace();
  workspace.bots[0].kalshiTarget = btcTarget;
  connect(workspaceServer(workspace));
  let finish!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { finish = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (path: string) => path === "/api/kalshi/replay" ? response : quoteSnapshot()));
  const botPage = (id: string) => BotDetailPage({ params: Promise.resolve({ id }) });
  const view = await openPage(`/bots/${starterId}`, await botPage(starterId));
  fireEvent.click(await screen.findByRole("button", { name: "Run replay" }));
  await screen.findByText("Replaying settled Kalshi markets…");
  const otherId = workspace.bots[1].id;
  router.pathname = `/bots/${otherId}`;
  view.rerender(await WorkspaceLayout({ children: await botPage(otherId) }));
  await screen.findByRole("heading", { name: "How should this strategy change?" });
  await act(() => finish(Response.json(btcReplay)));
  expect(screen.queryByRole("region", { name: "Kalshi replay results" })).toBeNull();
  router.pathname = `/bots/${starterId}`;
  view.rerender(await WorkspaceLayout({ children: await botPage(starterId) }));
  expect(await screen.findByRole("region", { name: "Kalshi replay results" })).toBeTruthy();
});

it("offers paper deployment after the first save and leaves the bot inactive when declined", async () => {
  const server = workspaceServer();
  connect(server);
  const view = await openPage("/bots/new", await NewBotPage());
  await screen.findByRole("heading", { name: "Strategy rules" });
  change("Strategy name", "Manual paper bot");
  fireEvent.click(within(screen.getByRole("region", { name: "Strategy rules" })).getByRole("button", { name: "Create bot" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.paperPromptPending).toBe(true));
  const id = server.writes.at(-1)!.bots.at(-1)!.id;
  router.pathname = `/bots/${id}`;
  view.rerender(await WorkspaceLayout({ children: await BotDetailPage({ params: Promise.resolve({ id }) }) }));
  openTab("Paper");
  expect(await screen.findByText("Deploy this bot for paper trading?")).toBeTruthy();
  click("Not now");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.paperPromptPending).toBeUndefined());
  expect(server.paperActions).toEqual([]);
  expect(button("Deploy for paper trading")).toBeTruthy();
});

it("deploys a saved revision, pages paper activity, and preserves it when stopped", async () => {
  const workspace = savedWorkspace();
  const bot = workspace.bots[0];
  bot.paperPromptPending = true;
  bot.kalshiTarget = btcTarget;
  bot.revisions[0].kalshiTarget = btcTarget;
  const server = workspaceServer(workspace, 24);
  connect(server);
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => quoteSnapshot()));
  const detail = await BotDetailPage({ params: Promise.resolve({ id: bot.id }) });
  const view = await openPage(`/bots/${bot.id}`, detail);
  const sidebar = () => within(view.container.querySelector("aside.sidebar")!);
  const header = () => within(view.container.querySelector<HTMLElement>(".bot-workspace-header")!);
  await screen.findByRole("region", { name: "Strategy chat" });
  expect(await header().findByText("Not hosted")).toBeTruthy();
  openTab("Paper");
  expect(await screen.findByText(/Saved version 1 · Bitcoin 15-minute/)).toBeTruthy();
  expect(await screen.findByText("Deploy version 1 for paper trading on Bitcoin 15-minute?")).toBeTruthy();
  click("Deploy for paper trading");
  expect(await screen.findByText("Paper trading · Version 1 · KXBTC15M-CURRENT")).toBeTruthy();
  expect(await header().findByText("Hosted")).toBeTruthy();
  expect(sidebar().getByRole("link", { name: bot.draft.name, description: "Hosted" })).toBeTruthy();

  router.pathname = "/bots";
  view.rerender(await WorkspaceLayout({ children: await BotsPage() }));
  const index = within(screen.getByRole("region", { name: "2 strategies" }));
  expect(index.getByRole("link", { name: new RegExp(`${bot.draft.name}.*Deployed`) })).toBeTruthy();
  expect(index.getByRole("link", { name: /BTC.*Not deployed/i })).toBeTruthy();
  expect(index.getByRole("img", { name: "Simulated paper return +0.25%, version 1" })).toBeTruthy();
  expect(within(index.getByRole("link", { name: /BTC.*Not deployed/i })).getByText("No returns yet")).toBeTruthy();
  click(`Share ${bot.draft.name}`);
  expect(screen.getByRole("link", { name: "Post to Feed" }).getAttribute("href")).toBe(`/feed?bot=${bot.id}`);
  click("Close share");

  router.pathname = `/bots/${bot.id}`;
  view.rerender(await WorkspaceLayout({ children: detail }));
  openTab("Paper");
  expect(await screen.findByText("62.50%")).toBeTruthy();

  const panel = screen.getByRole("region", { name: "Paper trading" });
  const history = panel.querySelector("details")!;
  history.open = true;
  const chart = within(history).getByRole("img", { name: "Paper return over time, latest +0.25%" });
  const pointCount = () => chart.querySelector("polyline")?.getAttribute("points")?.split(" ").length;
  const log = history.querySelector("details")!;
  expect(pointCount()).toBe(20);
  expect(log.open).toBe(false);
  fireEvent.click(within(history).getByRole("button", { name: "Load earlier activity" }));
  await waitFor(() => expect(pointCount()).toBe(24));
  log.open = true;
  expect(within(log).getAllByRole("listitem")).toHaveLength(24);
  click("Undeploy");
  click("Cancel");
  expect(server.paperActions).toEqual([{ action: "deploy", botId: bot.id }]);
  click("Undeploy");
  server.fail.stop = true;
  click("Undeploy bot");
  expect(await screen.findByText("Stop unavailable")).toBeTruthy();
  server.fail.stop = false;
  click("Undeploy bot");
  expect(await screen.findByText("Not deployed · Version 1 · KXBTC15M-CURRENT")).toBeTruthy();
  expect(await header().findByText("Not hosted")).toBeTruthy();
  expect(sidebar().getByRole("link", { name: bot.draft.name, description: "Not hosted" })).toBeTruthy();
  expect(within(history).getByText("KXBTC15M-CURRENT · Bought 2 YES")).toBeTruthy();
  expect(server.paperActions).toEqual([{ action: "deploy", botId: bot.id }, { action: "stop", botId: bot.id }]);
});

function installRecorder() {
  class FakeRecorder {
    state = "inactive";
    mimeType: string;
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    static isTypeSupported(type: string) { return type.startsWith("audio/webm"); }
    constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
      this.mimeType = options?.mimeType?.split(";")[0] ?? "audio/webm";
    }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["voice"], { type: this.mimeType }) } as BlobEvent);
      this.onstop?.();
    }
  }
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }));
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  return getUserMedia;
}

it("puts a spoken strategy in the chat box without sending it", async () => {
  installRecorder();
  connect(workspaceServer());
  const request = vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/api/strategy-transcriptions") {
      expect((options?.body as FormData).get("audio")).toBeInstanceOf(File);
      return Response.json({ text: "Buy the higher side near the close." });
    }
    if (path === "/api/strategy-proposals") return Response.json({
      type: "clarification", question: "Which price?", options: [],
    });
    return new Response("missing", { status: 404 });
  });
  vi.stubGlobal("fetch", request);
  await openPage("/bots/new", await NewBotPage(), true);
  await screen.findByRole("heading", { name: "What should this bot do?" });
  change("Describe your strategy", "Hold");
  click("Start voice input");
  expect(await screen.findByRole("img", { name: "Listening" })).toBeTruthy();
  click("Stop voice input");
  await waitFor(() => expect(field("Describe your strategy")).toHaveProperty("value", "Hold Buy the higher side near the close."));
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toBe("/api/strategy-transcriptions");
  click("Send");
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[1][1]?.body)).prompt).toContain("Hold Buy the higher side near the close.");
});

it("leaves the strategy draft unchanged when voice input fails", async () => {
  const getUserMedia = installRecorder();
  connect(workspaceServer());
  const request = vi.fn(async () => Response.json({
    error: "Diskari could not transcribe that recording. You can type the strategy instead.",
  }, { status: 502 }));
  vi.stubGlobal("fetch", request);
  await openPage("/bots/new", await NewBotPage(), true);
  await screen.findByRole("heading", { name: "What should this bot do?" });
  change("Describe your strategy", "Hold");
  getUserMedia.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
  click("Start voice input");
  expect((await screen.findByRole("alert")).textContent).toContain("Allow microphone access to speak a strategy.");
  expect(field("Describe your strategy")).toHaveProperty("value", "Hold");
  expect(request).not.toHaveBeenCalled();
  click("Start voice input");
  expect(await screen.findByRole("img", { name: "Listening" })).toBeTruthy();
  click("Stop voice input");
  expect((await screen.findByRole("alert")).textContent).toContain("could not transcribe that recording");
  expect(field("Describe your strategy")).toHaveProperty("value", "Hold");
  expect(screen.queryByText("Drafting the strategy…")).toBeNull();
});
