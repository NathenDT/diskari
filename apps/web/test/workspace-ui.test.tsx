// @vitest-environment jsdom

import { csvTemplate, starterStrategy } from "@diskari/core";
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountId, savedWorkspace, starterId, workspaceServer } from "../../../test/support/workspace-server";
import BotDetailPage, { metadata as botMetadata } from "../app/(workspace)/bots/[id]/page";
import NewBotPage, { metadata as newBotMetadata } from "../app/(workspace)/bots/new/page";
import BotsPage, { metadata as botsMetadata } from "../app/(workspace)/bots/page";
import FeedPage, { metadata as feedMetadata } from "../app/(workspace)/feed/page";
import WorkspaceLayout from "../app/(workspace)/layout";
import ReplayPage, { metadata as replayMetadata } from "../app/(workspace)/replay/page";
import SettingsPage, { metadata as settingsMetadata } from "../app/(workspace)/settings/page";
import { useDiskariWorkspace } from "../app/diskari";

const router = vi.hoisted(() => ({
  pathname: "/feed", push: vi.fn(), requireWorkspaceSession: vi.fn(), requireWorkspaceAccount: vi.fn(), client: vi.fn(),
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

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (name: string | RegExp) => screen.getByLabelText(name);
const change = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(button(name));

function connect(server: ReturnType<typeof workspaceServer>) {
  router.client.mockReturnValue(createClient("https://diskari.test", "test-token", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, storageKey: crypto.randomUUID() },
    db: { retry: false },
    global: { fetch: server.fetch },
  }));
}

async function openPage(path: string, page: ReactNode) {
  router.pathname = path;
  return render(await WorkspaceLayout({ children: page }));
}

beforeEach(() => {
  vi.resetAllMocks();
  router.requireWorkspaceSession.mockResolvedValue(accountId);
  router.requireWorkspaceAccount.mockResolvedValue({ id: accountId, email: "tester@example.test" });
  connect(workspaceServer());
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(cleanup);

it("uses a short document title on each workspace page", () => {
  expect(feedMetadata.title).toBe("feed");
  expect(botsMetadata.title).toBe("bots");
  expect(newBotMetadata.title).toBe("new bot");
  expect(botMetadata.title).toBe("bot");
  expect(replayMetadata.title).toBe("replay");
  expect(settingsMetadata.title).toBe("settings");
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
    name: "Afternoon strategy", side: "no", contracts: 5, maxEntryCostCents: 250, cooldownMinutes: 3,
    entry: { match: "any", conditions: [{ signal: "spread", operator: "lte", value: 2 }] }, exit: null,
  }));
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/bots\/[a-z0-9]+$/));
});

it("opens a new bot as a chat and keeps the strategy beside it", async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValue(Response.json({ type: "clarification", question: "Which market?" }));
  vi.stubGlobal("fetch", request);
  await openPage("/bots/new", await NewBotPage());
  expect(await screen.findByRole("heading", { name: "What should this bot do?" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "New bot" })).toBeNull();
  expect(screen.getByRole("region", { name: "Strategy rules" })).toBeTruthy();
  click(/Price threshold/);
  expect(await screen.findByText(/Buy five YES contracts when the YES midpoint/)).toBeTruthy();
  expect(await screen.findByText("Which market?")).toBeTruthy();
  expect(screen.getByLabelText("Your answer")).toBeTruthy();
  expect(request).toHaveBeenCalledWith("/api/strategy-proposals", expect.objectContaining({
    method: "POST",
    body: expect.stringContaining("Buy five YES contracts"),
  }));
});

it("creates a bot from a chat answer without leaving the transcript", async () => {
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
  await openPage("/bots/new", await NewBotPage());
  await screen.findByRole("heading", { name: "What should this bot do?" });
  click(/Price threshold/);
  const chat = () => within(screen.getByRole("region", { name: "Strategy chat" }));
  expect(await screen.findByText("Which contract side?")).toBeTruthy();
  fireEvent.click(chat().getByRole("button", { name: "NO" }));
  expect(await screen.findByText("Named it Threshold Fade and used the NO side.")).toBeTruthy();
  await waitFor(() => expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Threshold Fade"));
  fireEvent.click(chat().getByRole("button", { name: "Create bot" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0].strategy).toMatchObject({ name: "Threshold Fade", side: "no" }));
  expect(server.writes.at(-1)?.bots.at(-1)?.messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ role: "user", text: "NO" }),
    expect.objectContaining({ role: "assistant", kind: "question", question: "Which contract side?" }),
  ]));
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/bots\/[a-z0-9]+$/));
  expect(String(request.mock.calls[1]?.[1]?.body)).toContain("Which contract side?");
  expect(String(request.mock.calls[1]?.[1]?.body)).toContain("User: NO");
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
  expect(screen.queryByRole("heading", { level: 1, name: "Closing Bell" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "AI Strategy Assistant" })).toBeNull();
  const chat = () => within(screen.getByRole("region", { name: "Strategy chat" }));
  fireEvent.click(chat().getByRole("button", { name: /Price threshold/ }));
  expect(await screen.findByText("Which side?")).toBeTruthy();
  fireEvent.click(chat().getByRole("button", { name: "NO" }));
  expect(await screen.findByText("Switched the contract side.")).toBeTruthy();
  await waitFor(() => expect(button("NO").getAttribute("aria-pressed")).toBe("true"));
  expect(chat().getByText("Added to the draft.")).toBeTruthy();
  fireEvent.click(chat().getByRole("button", { name: "Save revision" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots[0].revisions.at(-1)?.strategy.side).toBe("no"));
  click("Open in replay");
  expect(router.push).toHaveBeenCalledWith("/replay");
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
  await screen.findByRole("heading", { name: "Strategy rules" });
  server.fail.conflict = true;
  change("Description", "Unsynced edit");
  expect(await screen.findByText(/workspace changed in another session/)).toBeTruthy();
  click("Discard unsynced edits and reload");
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
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Version 2 result" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Recent replays" })).toBeTruthy();
  await waitFor(() => expect(JSON.parse(localStorage.getItem("diskari.replay-history.v1:" + accountId) ?? "[]")).toHaveLength(2));
});

it("publishes a saved bot and uses discussion, like, repost, and fork actions", async () => {
  const server = workspaceServer(savedWorkspace(true));
  server.fail.feed = true;
  connect(server);
  await openPage("/feed", await FeedPage());
  await screen.findByText(/couldn’t load the feed/);
  server.fail.feed = false;
  click("Retry");
  const original = (await screen.findByText("Try a smaller position in the final hour.")).closest("article")!;
  const post = within(original);
  fireEvent.click(post.getByRole("button", { name: "Like" }));
  await post.findByRole("button", { name: "1 like", pressed: true });
  fireEvent.click(post.getByRole("button", { name: "Repost" }));
  expect(await screen.findByText("tester reposted")).toBeTruthy();
  fireEvent.click(post.getByRole("button", { name: "Reply" }));
  expect(await screen.findByRole("heading", { name: "Replies" })).toBeTruthy();
  change("Write a reply", "I tried a spread limit.");
  const replyForm = screen.getByLabelText("Write a reply").closest("form")!;
  fireEvent.click(within(replyForm).getByRole("button", { name: "Reply" }));
  expect(await screen.findByText("I tried a spread limit.")).toBeTruthy();
  click("Delete reply");
  await waitFor(() => expect(screen.queryByText("I tried a spread limit.")).toBeNull());
  click("Back to discussions");

  change("Bot", starterId);
  change("Share a bot", "Comparing the latest revision.");
  click("Post");
  const mine = (await within(screen.getByRole("region", { name: "Discussions" }))
    .findByText("Comparing the latest revision.")).closest("article")!;
  fireEvent.click(within(mine).getByRole("button", { name: "Delete post" }));
  await waitFor(() => expect(screen.queryByText("Comparing the latest revision.")).toBeNull());
  const originalAfterReply = screen.getAllByText("Try a smaller position in the final hour.").at(-1)!.closest("article")!;
  fireEvent.click(within(originalAfterReply).getByRole("button", { name: "Use this bot" }));
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/bots\//));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.source?.creator).toBe("fellow.reader"));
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

it("saves a Kalshi key and loads a BTC window into replay", async () => {
  const keyId = "a952bcbe-ec3b-4b5b-b8f9-11dae589608c";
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
    if (init?.method === "POST") {
      return Response.json({ user: { configured: true, keyId } });
    }
    return Response.json({ user: { configured: false, keyId: null } });
  }));
  const view = await openPage("/settings", await SettingsPage());
  change("Your Kalshi key ID", keyId);
  await userEvent.upload(field("Your Kalshi key file"), new File(["-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----"], "kalshi.txt", { type: "text/plain" }));
  await waitFor(() => expect(button("Save your Kalshi key")).toHaveProperty("disabled", false));
  click("Save your Kalshi key");
  expect(await screen.findByText("Saved · a952bcbe…608c")).toBeTruthy();
  view.unmount();
  await openPage("/replay", await ReplayPage());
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
