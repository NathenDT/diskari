// @vitest-environment jsdom

import { native, resetNative } from "./native";
import { betaRoundMs, betaStartingCash, csvTemplate, markets, starterStrategy, type KalshiReplaySummary, type KalshiTarget } from "@diskari/core";
import { AuthApiError, createClient, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountId, otherPost, publishedTarget, savedWorkspace, starterId, workspaceServer } from "../../../test/support/workspace-server";
import WorkspaceLayout from "../app/(workspace)/_layout";
import Bots from "../app/(workspace)/bots";
import NewBot from "../app/(workspace)/bots/new";
import BotDetail from "../app/(workspace)/bots/[id]";
import Feed from "../app/(workspace)/feed";
import Replay from "../app/(workspace)/replay";
import Settings from "../app/(workspace)/settings";
import RootLayout from "../app/_layout";
import AuthCallback from "../app/auth/callback";
import Landing from "../app/index";
import SignIn from "../app/sign-in";
import SignUp from "../app/sign-up";
import { useMobileWorkspace } from "../src/context";
import { ChatKalshiQuote } from "../src/kalshi-quotes";
import { SessionProvider } from "../src/session";
import { deferred } from "../../../test/support/deferred";

const session: Session = {
  access_token: "test-access-token", refresh_token: "test-refresh-token", expires_in: 3600, token_type: "bearer",
  user: { id: accountId, email: "tester@example.test", app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: "2025-03-19" },
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
// React Native Web updates Pressable handlers in an effect after the button renders.
async function click(target: string | RegExp | HTMLElement) {
  await act(async () => {
    fireEvent.click(target instanceof HTMLElement ? target : button(target));
  });
}
const change = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function connect(initialSession: Session | null, server = workspaceServer()) {
  const client = createClient("https://diskari.test", "test-token", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, storageKey: crypto.randomUUID() },
    db: { retry: false },
    global: { fetch: server.fetch },
  });
  let setSession: (event: AuthChangeEvent, next: Session | null) => void;
  const unsubscribe = vi.fn();
  vi.spyOn(client.auth, "onAuthStateChange").mockImplementation((callback) => {
    setSession = callback;
    queueMicrotask(() => void callback("INITIAL_SESSION", initialSession));
    return { data: { subscription: { id: "test-id", callback, unsubscribe } } };
  });
  const startRefresh = vi.spyOn(client.auth, "startAutoRefresh").mockResolvedValue();
  const stopRefresh = vi.spyOn(client.auth, "stopAutoRefresh").mockResolvedValue();
  const getSession = vi.spyOn(client.auth, "getSession");
  if (initialSession) getSession.mockResolvedValue({ data: { session: initialSession }, error: null });
  else getSession.mockResolvedValue({ data: { session: null }, error: null });
  native.client = client;
  return { client, server, unsubscribe, startRefresh, stopRefresh, authenticate: () => act(() => {
    getSession.mockResolvedValue({ data: { session }, error: null });
    setSession("SIGNED_IN", session);
  }) };
}

function TestWorkspace() {
  return <SessionProvider><WorkspaceLayout /></SessionProvider>;
}

async function workspace(body: React.ReactNode, pathname = "/feed") {
  native.routeBody = body;
  native.pathname = pathname;
  const view = render(<TestWorkspace />);
  await act(async () => {});

  return (route: string, screen: React.ReactNode, params: typeof native.params = {}) => {
    native.pathname = route;
    native.routeBody = screen;
    native.params = params;
    view.rerender(<TestWorkspace />);
  };
}

async function choose(label: string, option: string) {
  await click(label);
  const dialogs = await screen.findAllByRole("dialog");
  await click(within(dialogs.at(-1)!).getByRole("button", { name: option }));
}

vi.mock("../src/context", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/context")>(),
  apiOrigin: "https://proposal.test",
  proposalUrl: "https://proposal.test/api/strategy-proposals",
  paperTargetUrl: "https://proposal.test/api/kalshi/markets",
}));

beforeEach(resetNative);
afterEach(cleanup);

it("records a paid preference, starts a trial, and reloads the account deadline", async () => {
  const server = workspaceServer();
  server.accountPlan.role = "member";
  connect(session, server);
  await workspace(<Settings />, "/settings");
  await screen.findByRole("heading", { name: "Choose a plan" });
  await click("Request 10-bot plan");
  expect(await screen.findByText(/Interest saved for the 10-bot plan/)).toBeTruthy();
  expect(server.accountPlan.trialStartedAt).toBeNull();
  await click("Start free trial");
  expect(await screen.findByText(/Free trial · 7 days left/)).toBeTruthy();
  expect(server.accountPlan.trialEndsAt).toBe("2025-03-26T19:00:00.000Z");
  cleanup();
  await workspace(<Settings />, "/settings");
  expect(await screen.findByText(/Trial ends Mar 26, 2025/)).toBeTruthy();
});

it("confirms a beta paper round and reopens the shared account result", async () => {
  vi.stubEnv("EXPO_PUBLIC_DISKARI_TRADING_PROFILE", "beta");
  const server = workspaceServer(savedWorkspace(), 1, true);
  connect(session, server);
  native.params = { id: starterId };
  await workspace(<BotDetail />, `/bots/${starterId}`);
  await click(await screen.findByRole("tab", { name: "Replay" }));
  expect(await screen.findByText(/Synthetic event market · Settled round/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Kalshi lookup" })).toBeNull();
  await click("Run replay");
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  await click(screen.getByRole("tab", { name: "Paper" }));
  await click(await screen.findByRole("button", { name: "Run strategy" }));
  expect(screen.getByText(/Run version 1 in the .* on the synthetic event market/)).toBeTruthy();
  await click("Confirm run");
  await waitFor(() => expect(server.betaPaper.runs).toHaveLength(1));
  expect(server.paperActions).toEqual([]);
  const [run] = server.betaPaper.runs;
  run.outcome = "no";
  server.betaPaper.time = run.round * betaRoundMs + 870_000;
  cleanup();
  await workspace(<Replay />, "/replay");
  expect(await screen.findByText(/Settled NO · Final cash \$1,000.00/)).toBeTruthy();
  expect(await screen.findByText("No trades filled in this round.")).toBeTruthy();
  expect(run.cash).toBe(betaStartingCash);
  server.betaPaper.fills.set(run.id, [{
    tick: 10, cash_after: betaStartingCash - 21_000, trade: {
      time: run.round * betaRoundMs + 100_000, type: "entry", side: "yes", contracts: 5, fee: 1000, price: 4000,
      trigger: { time: run.round * betaRoundMs + 90_000, match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 35, observed: 38 }] },
    },
  }]);
  cleanup();
  native.params = { id: starterId };
  await workspace(<BotDetail />, `/bots/${starterId}`);
  await click(await screen.findByRole("tab", { name: "Paper" }));
  await click("Paper activity");
  expect(await screen.findByText("Midpoint ≥ 35¢ · observed 38¢")).toBeTruthy();
  expect(screen.getByText(/Entry rule matched/)).toBeTruthy();
});

it("guards the landing and workspace routes and follows the app's session", async () => {
  const { authenticate } = connect(null);
  const landing = render(<SessionProvider><Landing /></SessionProvider>);
  expect(screen.getByLabelText("Loading Diskari")).toBeTruthy();
  await screen.findByRole("heading", { name: "Build and replay event trading strategies" });
  await click("Sign up");
  expect(native.push).toHaveBeenCalledWith("/sign-up");
  landing.unmount();
  render(<RootLayout />);
  await waitFor(() => expect(screen.queryByText("(workspace)")).toBeNull());
  expect(screen.getByText("sign-in")).toBeTruthy();
  authenticate();
  expect(screen.getByText("(workspace)")).toBeTruthy();
  expect(screen.queryByText("sign-in")).toBeNull();
});

it("refreshes a native session only while active and disposes listeners", async () => {
  native.platform = "ios";
  const { startRefresh, stopRefresh, unsubscribe } = connect(null);
  const view = render(<SessionProvider><Landing /></SessionProvider>);
  await screen.findByRole("heading", { name: "Build and replay event trading strategies" });
  expect(startRefresh).toHaveBeenCalledOnce();
  const onChange = native.onAppStateChange.mock.calls[0][1];
  onChange("background");
  expect(stopRefresh).toHaveBeenCalledOnce();
  onChange("active");
  expect(startRefresh).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(native.removeAppStateListener).toHaveBeenCalledOnce();
  expect(stopRefresh).toHaveBeenCalledTimes(2);
});

it("displays the failed confirmation notice and maps sign-in failures", async () => {
  const { client } = connect(null);
  native.params.confirmation = "failed";
  const signIn = vi.spyOn(client.auth, "signInWithPassword")
    .mockResolvedValueOnce({ data: { user: null, session: null }, error: new AuthApiError("Confirm your email", 400, "email_not_confirmed") })
    .mockRejectedValueOnce(new Error("Offline"));
  render(<SessionProvider><SignIn /></SessionProvider>);
  expect(await screen.findByText(/confirmation link couldn’t sign you in/)).toBeTruthy();
  await click("Sign in");
  expect(screen.getByText(/Enter a valid email address and password/)).toBeTruthy();
  change("Email address", " tester@example.test ");
  change("Password", "password");
  await click("Sign in");
  expect(await screen.findByText(/confirm your address before signing in/)).toBeTruthy();
  expect(signIn).toHaveBeenCalledWith({ email: "tester@example.test", password: "password" });
  await click("Sign in");
  expect(await screen.findByText(/Couldn’t reach Diskari/)).toBeTruthy();
  await click("Create an account");
  expect(native.replace).toHaveBeenCalledWith("/sign-up");
  await click("Back to home");
  expect(native.dismissTo).toHaveBeenCalledWith("/");
});

it.each([
  ["web", "https://diskari.test/auth/callback"],
  ["android", "diskari://auth/callback"],
])("signs up on %s and uses its confirmation link", async (platform, emailRedirectTo) => {
  native.platform = platform;
  const { client } = connect(null);
  const signUp = vi.spyOn(client.auth, "signUp").mockResolvedValue({ data: { user: null, session: null }, error: null });
  render(<SessionProvider><SignUp /></SessionProvider>);
  await screen.findByRole("heading", { name: "Create an account" });
  await click("Create account");
  expect(screen.getByText(/Enter a valid email address and a password of at least 8 characters/)).toBeTruthy();
  change("Email address", "tester@example.test");
  change("Password", "test-password");
  await click("Create account");
  expect(await screen.findByText(/Check your email. Open the confirmation link/)).toBeTruthy();
  expect(signUp).toHaveBeenCalledWith({ email: "tester@example.test", password: "test-password", options: { emailRedirectTo } });
  await click("Sign in");
  expect(native.replace).toHaveBeenCalledWith("/sign-in");
});

it("handles absent configuration and an invalid confirmation URL", async () => {
  const view = render(<SessionProvider><SignIn /></SessionProvider>);
  expect(screen.getByText(/Account access is unavailable/)).toBeTruthy();
  view.unmount();

  const { client } = connect(null);
  const exchange = vi.spyOn(client.auth, "exchangeCodeForSession");
  native.params.code = ["multiple", "codes"];
  render(<SessionProvider><AuthCallback /></SessionProvider>);
  await waitFor(() => expect(native.redirect).toHaveBeenCalledWith("/sign-in?confirmation=failed"));
  expect(exchange).not.toHaveBeenCalled();
});

it("exchanges a deep-link code once and switches to the feed on sign-in", async () => {
  const { client, authenticate } = connect(null);
  const pending = deferred<Awaited<ReturnType<typeof client.auth.exchangeCodeForSession>>>();
  const exchange = vi.spyOn(client.auth, "exchangeCodeForSession").mockReturnValueOnce(pending.promise);
  native.params.code = "confirmation-code";
  const view = render(<SessionProvider><AuthCallback /></SessionProvider>);
  await waitFor(() => expect(exchange).toHaveBeenCalledWith("confirmation-code"));
  view.rerender(<SessionProvider><AuthCallback /></SessionProvider>);
  expect(exchange).toHaveBeenCalledOnce();
  await act(async () => pending.resolve({ data: { user: session.user, session }, error: null }));
  authenticate();
  expect(native.redirect).toHaveBeenLastCalledWith("/feed");
});

it("resumes the shared snapshot after confirming an account", async () => {
  const postId = "f2900000-0000-4000-8000-000000000001";
  const { client, authenticate } = connect(null);
  native.readStorage.mockResolvedValue(postId);
  native.params.code = "confirmation-code";
  const exchange = vi.spyOn(client.auth, "exchangeCodeForSession")
    .mockResolvedValue({ data: { user: session.user, session }, error: null });
  render(<SessionProvider><AuthCallback /></SessionProvider>);
  await waitFor(() => expect(exchange).toHaveBeenCalledWith("confirmation-code"));
  authenticate();
  await waitFor(() => expect(native.redirect).toHaveBeenLastCalledWith({ pathname: "/share/[id]", params: { id: postId } }));
  expect(native.removeStorage).toHaveBeenCalledWith("diskari-shared-post");
});

it("returns to sign-in when a confirmation exchange fails", async () => {
  const { client } = connect(null);
  vi.spyOn(client.auth, "exchangeCodeForSession").mockRejectedValue(new Error("Invalid code"));
  native.params.code = "bad-code";
  render(<SessionProvider><AuthCallback /></SessionProvider>);
  await waitFor(() => expect(native.redirect).toHaveBeenCalledWith("/sign-in?confirmation=failed"));
});

it("opens the bot list, creates a bot with the rule editor, and hands it off to replay", async () => {
  const { server } = connect(session);
  const route = await workspace(<Bots />, "/bots");
  expect(screen.getByText("Synced to your account")).toBeTruthy();
  expect(screen.getByText("2 strategies")).toBeTruthy();
  await click("New bot");
  expect(native.push).toHaveBeenCalledWith("/bots/new");
  route("/bots/new", <NewBot />);
  expect(screen.getByRole("heading", { name: "What should this bot do?" })).toBeTruthy();
  expect(server.writes).toHaveLength(0);
  await click("Strategy");
  expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Untitled strategy");
  change("Strategy name", " ");
  expect(screen.getByText(/Enter a name of 1 to 60 characters/)).toBeTruthy();
  change("Strategy name", "Mobile strategy");
  change("Description", "My sample quote history.");
  await choose("Contract side", "NO");
  await choose("Decision", "Use agent");
  change("What the agent should weigh", "Weigh the event.");
  change("Minimum edge (¢)", "8");
  expect(screen.getByText("Paper trading follows the agent. This snapshot replays the price rules.")).toBeTruthy();
  expect(screen.queryByLabelText("Contract side")).toBeNull();
  await click("Add exit rules");
  await click(screen.getAllByRole("button", { name: "Add condition" })[0]);
  await choose("Entry rules match mode", "Any condition");
  await choose("Condition 2 signal", "Bid–ask spread");
  const threshold = screen.getAllByLabelText("Threshold (¢)")[1];
  fireEvent.change(threshold, { target: { value: "2" } });
  await click(screen.getAllByRole("button", { name: "Remove condition" })[0]);
  await click("Hold to settlement");
  change("Contracts per entry", "4");
  change(/Maximum entry cost/, "200");
  change(/Re-entry cooldown/, "3");
  await click("Create bot");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0]?.strategy).toMatchObject({
    name: "Mobile strategy", side: "higher", contracts: 4, exit: null, entry: { match: "any" },
    agent: { brief: "Weigh the event.", minEdgeCents: 8 },
  }));
  const id = server.writes.at(-1)!.bots.at(-1)!.id;
  expect(native.replace).toHaveBeenCalledWith({ pathname: "/bots/[id]", params: { id } });
  route(`/bots/${id}`, <BotDetail />, { id });
  await click(screen.getByRole("tab", { name: "Replay" }));
  expect(button("Strategy revision").textContent).toBe("Version 1");
  expect(screen.getByRole("heading", { name: "Mobile strategy" })).toBeTruthy();

  route("/bots", <Bots />);
  await click("Closing Bell");
  expect(native.push).toHaveBeenCalledWith({ pathname: "/bots/[id]", params: { id: starterId } });
  route(`/bots/${starterId}`, <BotDetail />, { id: starterId });
  await click("Delete bot");
  const dialog = screen.getByRole("dialog");
  await click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await click("Delete bot");
  await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
  expect(native.dismissTo).toHaveBeenCalledWith("/bots");
  await waitFor(() => expect(server.writes.at(-1)?.bots.map(({ id }) => id)).not.toContain(starterId));
}, 20_000);

it("shows the agent to an admin or the 10-bot plan", async () => {
  const server = workspaceServer();
  server.accountPlan.role = "member";
  server.accountPlan.trialStartedAt = server.accountPlan.checkedAt;
  server.accountPlan.trialEndsAt = "2025-03-26T19:00:00.000Z";
  connect(session, server);
  await workspace(<NewBot />, "/bots/new");
  await click("Strategy");
  expect(screen.queryByLabelText("Decision")).toBeNull();
  cleanup();
  server.accountPlan.activePlan = "five_bots";
  connect(session, server);
  await workspace(<NewBot />, "/bots/new");
  await click("Strategy");
  expect(screen.queryByLabelText("Decision")).toBeNull();
  cleanup();
  server.accountPlan.activePlan = "ten_bots";
  connect(session, server);
  await workspace(<NewBot />, "/bots/new");
  await click("Strategy");
  expect(screen.getByLabelText("Decision")).toBeTruthy();
});

it("opens a ready-made bot and keeps its replay revision and draft edits", async () => {
  const { server } = connect(session);
  const route = await workspace(<NewBot />, "/bots/new");
  await click(await screen.findByRole("button", { name: "Use the Cooling Trend example" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0].strategy.name).toBe("Cooling Trend"));
  const id = server.writes.at(-1)!.bots.at(-1)!.id;
  route(`/bots/${id}`, <BotDetail />, { id });
  expect(screen.getByRole("tab", { name: "Strategy", selected: true })).toBeTruthy();
  expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Cooling Trend");
  change("Description", "Saved second revision");
  await click("Save revision");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions).toHaveLength(2));
  change("Description", "Pending rule edit");

  await click("Open replay");
  expect(button("Historical market").textContent).toContain("New York daily high");
  await choose("Strategy revision", "Version 1");
  await click("Run replay");
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  expect(screen.getByText("Trade log (UTC)")).toBeTruthy();
  await click(screen.getByRole("tab", { name: "Strategy" }));
  expect(screen.getByLabelText("Description")).toHaveProperty("value", "Pending rule edit");
  await click(screen.getByRole("tab", { name: "Replay" }));
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  await click("Edit setup");
  expect(button("Strategy revision").textContent).toBe("Version 1");
  await choose("Strategy revision", "Draft");
  await click("Run replay");
  expect(screen.getByRole("heading", { name: "Draft result" })).toBeTruthy();
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.draft.description).toBe("Pending rule edit"));
  expect(server.writes.at(-1)?.bots.at(-1)?.revisions).toHaveLength(2);
});

const chatSeries: KalshiTarget = { kind: "series", ticker: "KXBTC15M", title: "Bitcoin 15-minute" };
const chatMarket: KalshiTarget = { kind: "market", ticker: "KXBTC15M-SETTLED", title: "Bitcoin settled contract" };
const chatSummary: KalshiReplaySummary = {
  target: chatSeries, cash: 100_000, fee: 1_000,
  markets: [{
    ticker: chatMarket.ticker, title: chatMarket.title, from: 1_740_000_000_000, to: 1_740_000_900_000,
    outcome: "yes", netPnl: 12_000, drawdown: 500, fills: 1,
    trades: [{ type: "entry", time: 1_740_000_000_000, side: "yes", contracts: 1, price: 5800, fee: 1000 }],
  }],
  skipped: [{ ticker: "KXBTC15M-GAP", reason: "No usable candles." }],
};

it("creates a bot, resolves a market choice, and reopens its locally saved chat replay", async () => {
  const { server } = connect(session);
  const pending = deferred<Response>();
  const strategy = { ...starterStrategy, name: "Mobile proposal" };
  const proposals = vi.fn<typeof globalThis.fetch>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json({
    type: "proposal", strategy, explanation: "Use the YES contract.", kalshiTarget: chatSeries,
  }));
  const run = vi.fn().mockResolvedValueOnce(Response.json(chatSummary));
  const request = vi.fn<typeof globalThis.fetch>((path, options) => {
    if (String(path).endsWith("/api/strategy-proposals")) return proposals(path, options);
    if (String(path).endsWith("/api/kalshi/replay")) return run(JSON.parse(String(options?.body)));
    return Promise.resolve(Response.json({
      configured: true, series: chatSeries.ticker, recent: [],
      current: { ticker: "KXBTC15M-OPEN", title: "Bitcoin now", minutesToClose: 1.5, yesBid: 5800, yesAsk: 6000 },
    }));
  });
  vi.stubGlobal("fetch", request);
  const route = await workspace(<NewBot />, "/bots/new");
  change("Describe your strategy", "Buy when the price reaches 60¢ in a Bitcoin market.");
  await click("Send");
  await waitFor(() => expect(proposals).toHaveBeenCalledOnce());
  expect(proposals.mock.calls[0][1]?.headers).toMatchObject({ Authorization: `Bearer ${session.access_token}` });
  expect(JSON.parse(String(proposals.mock.calls[0][1]?.body))).toMatchObject({
    currentStrategy: null, kalshi: { currentTarget: null, nameChat: true },
  });
  const { params: { id } } = native.replace.mock.calls[0][0];
  route(`/bots/${id}`, <BotDetail />, { id });
  expect(screen.getByText("Drafting the strategy…")).toBeTruthy();
  await act(async () => pending.resolve(Response.json({
    type: "clarification", question: "Which Kalshi series?", options: ["Bitcoin 15-minute (KXBTC15M)", "Bitcoin hourly (KXBTC)"],
  })));
  expect(await screen.findByText("Which Kalshi series?")).toBeTruthy();
  await click("Bitcoin 15-minute (KXBTC15M)");
  expect(await screen.findByText("Use the YES contract.")).toBeTruthy();
  expect(JSON.parse(String(proposals.mock.calls[1][1]?.body)).prompt).toContain("Assistant: Which Kalshi series?");
  expect(run).not.toHaveBeenCalled();
  await click("Apply to draft");
  expect(screen.getByText("Added to the draft.")).toBeTruthy();
  expect(await screen.findByText(/1 market replayed/)).toBeTruthy();
  expect(run).toHaveBeenCalledExactlyOnceWith({ target: chatSeries, strategy });
  expect(screen.getByRole("button", { name: "1 market skipped" })).toBeTruthy();
  expect(await screen.findByText(/Bitcoin now · 1m 30s to close/)).toBeTruthy();
  expect(screen.getByText("58¢ / 60¢")).toBeTruthy();
  expect(screen.getByText("40¢ / 42¢")).toBeTruthy();
  await click(screen.getByRole("tab", { name: "Replay" }));
  await click(/KXBTC15M-SETTLED ·/);
  expect(screen.getByText("Trade log (UTC)")).toBeTruthy();
  expect(screen.getByText(/entry · 1 YES at \$0.58/)).toBeTruthy();
  await click(screen.getByRole("tab", { name: "Strategy" }));
  expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Mobile proposal");
  await click(screen.getByRole("tab", { name: "Chat" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)).toMatchObject({
    id, draft: { name: "Mobile proposal" }, revisions: [],
    messages: expect.arrayContaining([expect.objectContaining({ kind: "proposal", status: "applied" })]),
  }));
  await click("Save revision");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0]).toMatchObject({ strategy, kalshiTarget: chatSeries }));
  const cacheKey = "diskari.chat-replays.v1:" + accountId;
  const stored = native.writeStorage.mock.calls.find(([key]) => key === cacheKey)?.[1];
  expect(stored).toContain("netPnl");
  expect(stored).not.toContain('"trades"');
  expect(JSON.stringify(server.writes.at(-1))).not.toContain("netPnl");
  cleanup();
  native.readStorage.mockImplementation(async (key) => key === cacheKey ? stored : null);
  await workspace(<BotDetail />, `/bots/${id}`);
  expect(await screen.findByText(/1 market replayed/)).toBeTruthy();
  expect(run).toHaveBeenCalledOnce();
});

it("verifies a manual ticker and retries the original replay after editing the draft", async () => {
  connect(session);
  native.params = { id: starterId };
  const inputs: unknown[] = [];
  const request = vi.fn<typeof globalThis.fetch>(async (path, options) => {
    if (String(path).includes("target=")) return Response.json({ target: chatMarket });
    inputs.push(JSON.parse(String(options?.body)));
    return inputs.length === 1 ? Response.json({ error: "History temporarily unavailable." }, { status: 502 })
      : Response.json({ ...chatSummary, target: chatMarket, skipped: [] });
  });
  vi.stubGlobal("fetch", request);
  await workspace(<BotDetail />, `/bots/${starterId}`);
  await click("Run replay");
  change("Kalshi market or series ticker", chatMarket.ticker);
  await click("Link and replay");
  expect(await screen.findByText("History temporarily unavailable.")).toBeTruthy();
  expect(request).toHaveBeenCalledWith(expect.stringContaining(`?target=${chatMarket.ticker}`),
    expect.objectContaining({ headers: { Authorization: `Bearer ${session.access_token}` } }));
  await click(screen.getByRole("tab", { name: "Strategy" }));
  change("Contracts per entry", "7");
  await click(screen.getByRole("tab", { name: "Chat" }));
  await click("Retry replay");
  expect(await screen.findByText(/1 market replayed/)).toBeTruthy();
  expect(inputs).toEqual(Array.from({ length: 2 }, () => ({ target: chatMarket, strategy: starterStrategy })));
});

it("puts a spoken strategy in the chat box without sending it", async () => {
  const { client } = connect(session);
  vi.spyOn(client.auth, "getSession").mockResolvedValue({ data: { session }, error: null });
  native.stopRecording.mockImplementation(async () => { native.voiceUri = "file:///recording.m4a"; });
  const request = vi.fn<typeof fetch>(async (input) => {
    const path = String(input);
    if (path === "file:///recording.m4a") {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mp4" } });
    }
    if (path === "https://proposal.test/api/strategy-transcriptions") {
      return Response.json({ text: "Buy the higher side near the close." });
    }
    if (path === "https://proposal.test/api/strategy-proposals") {
      return Response.json({ type: "clarification", question: "Which side?", options: ["YES", "NO"] });
    }
    return new Response("missing", { status: 404 });
  });
  vi.stubGlobal("fetch", request);
  await workspace(<NewBot />, "/bots/new");
  change("Describe your strategy", "Hold");
  await click("Start voice input");
  expect(await screen.findByRole("img", { name: "Listening" })).toBeTruthy();
  expect(native.startRecording).toHaveBeenCalledWith({ forDuration: 60 });
  vi.stubEnv("EXPO_PUBLIC_DISKARI_TRADING_PROFILE", "beta");
  await click("Stop voice input");
  await waitFor(() => expect(screen.getByLabelText("Describe your strategy")).toHaveProperty("value", "Hold Buy the higher side near the close."));
  const transcription = request.mock.calls.find(([path]) => String(path) === "https://proposal.test/api/strategy-transcriptions");
  expect(new Headers(transcription?.[1]?.headers).get("Authorization")).toBe("Bearer test-access-token");
  expect(new Headers(transcription?.[1]?.headers).get("X-Diskari-Trading-Profile")).toBe("beta");
  expect((transcription?.[1]?.body as FormData).get("audio")).toBeInstanceOf(File);
  expect(request.mock.calls.some(([path]) => String(path) === "https://proposal.test/api/strategy-proposals")).toBe(false);
  await click("Send");
  await waitFor(() => expect(request.mock.calls.some(([path]) => String(path) === "https://proposal.test/api/strategy-proposals")).toBe(true));
  const proposal = request.mock.calls.find(([path]) => String(path) === "https://proposal.test/api/strategy-proposals");
  expect(JSON.parse(String(proposal?.[1]?.body)).prompt).toContain("Hold Buy the higher side near the close.");
});

it("leaves the strategy draft unchanged when voice input fails", async () => {
  connect(session);
  native.voiceGranted = false;
  await workspace(<NewBot />, "/bots/new");
  change("Describe your strategy", "Hold");
  await click("Start voice input");
  expect(await screen.findByText("Allow microphone access to speak a strategy.")).toBeTruthy();
  expect(screen.getByLabelText("Describe your strategy")).toHaveProperty("value", "Hold");
  expect(native.startRecording).not.toHaveBeenCalled();
  native.voiceGranted = true;
  native.stopRecording.mockImplementation(async () => { native.voiceUri = "file:///recording.m4a"; });
  const request = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "file:///recording.m4a") {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mp4" } });
    }
    return Response.json({
      error: "Diskari could not transcribe that recording. You can type the strategy instead.",
    }, { status: 502 });
  });
  vi.stubGlobal("fetch", request);
  await click("Start voice input");
  expect(await screen.findByRole("img", { name: "Listening" })).toBeTruthy();
  await click("Stop voice input");
  expect(await screen.findByText(/could not transcribe that recording/)).toBeTruthy();
  expect(screen.getByLabelText("Describe your strategy")).toHaveProperty("value", "Hold");
  expect(screen.queryByText("Drafting the strategy…")).toBeNull();
});

it("imports native quote history, compares revisions, and saves device history", async () => {
  native.platform = "android";
  connect(session, workspaceServer(savedWorkspace(true)));
  await workspace(<Replay />);
  expect(screen.getByRole("heading", { name: "Configure replay" })).toBeTruthy();
  await click("Import CSV");
  await click("Import quotes");
  expect(screen.getByText("Choose a quote CSV.")).toBeTruthy();
  const firstPick = deferred<{ canceled: true }>();
  native.pick.mockReturnValueOnce(firstPick.promise).mockResolvedValueOnce({
    canceled: false, assets: [{ name: "quotes.csv", uri: "file:///cache/quotes.csv" }],
  });
  native.readFile.mockResolvedValue(csvTemplate);
  await click("Choose quote CSV");
  expect(button("Reading quotes…").getAttribute("aria-disabled")).toBe("true");
  await act(async () => firstPick.resolve({ canceled: true }));
  await click("Choose quote CSV");
  expect(await screen.findByText("quotes.csv")).toBeTruthy();
  expect(native.deleteFile).toHaveBeenCalledOnce();
  change("Market label", "Mobile import");
  change("Market close (UTC)", "2025-03-19T19:04");
  change("Settlement time (optional, UTC)", "2025-03-19T19:05");
  await choose("Settlement outcome", "NO");
  native.sharingAvailable.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click("CSV template");
  expect(await screen.findByText(/File sharing is unavailable/)).toBeTruthy();
  await click("CSV template");
  await waitFor(() => expect(native.share).toHaveBeenCalledWith(
    "file:///cache/diskari-quotes-template.csv", expect.objectContaining({ mimeType: "text/csv" }),
  ));
  expect(native.writeFile).toHaveBeenCalledWith(csvTemplate);
  await click("Import quotes");
  expect(await screen.findByText("Mobile import (CSV)")).toBeTruthy();

  await click("Advanced settings");
  change("Starting cash (USD)", "0");
  await click("Run replay");
  expect(screen.getByText(/Enter starting cash/)).toBeTruthy();
  change("Starting cash (USD)", "100");
  change("Simulated fee per contract (USD)", "0.01");
  await choose("Historical market", "March rate decision (sample)");
  change("From (UTC)", "2025-03-19T18:05");
  change("To (UTC)", "2025-03-19T20:03");
  await choose("Strategy revision", "Version 1");
  await choose("Compare with", "Version 2");
  await click("Compare revisions");
  expect(screen.getByText("Version 1 result")).toBeTruthy();
  expect(screen.getByText("Version 2 result")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Compare revisions" })).toBeNull();
  await click("Edit setup");
  await click("Advanced settings");
  expect(screen.getByLabelText("Starting cash (USD)")).toHaveProperty("value", "100");
  change("Starting cash (USD)", "0");
  await click("Compare revisions");
  expect(screen.getByText(/Showing the previous replay/)).toBeTruthy();
  expect(screen.getByText("Recent replays")).toBeTruthy();
  await waitFor(() => expect(native.writeStorage).toHaveBeenLastCalledWith(
    "diskari.replay-history.v1:" + accountId, expect.stringContaining("March rate decision"),
  ));
});

it("loads a Kalshi window into the replay setup with the mobile session", async () => {
  native.platform = "ios";
  const { client } = connect(session);
  vi.spyOn(client.auth, "getSession").mockResolvedValue({ data: { session }, error: null });
  const market = { ...markets[0], id: "kalshi-rate-preview", label: "Kalshi rate preview", source: "kalshi" };
  const abandoned = deferred<Response>();
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(abandoned.promise)
    .mockResolvedValueOnce(Response.json({
      configured: true, series: "KXRATE",
      current: { ticker: "KXRATE-LIVE", title: "Rate decision now", minutesToClose: 2, yesBid: 6500, yesAsk: 6700 },
      recent: [{ ticker: "KXRATE-MARCH", title: "March contract", closeTime: market.closeTime, result: "yes" }],
    }))
    .mockResolvedValueOnce(Response.json({ market }));
  vi.stubGlobal("fetch", request);
  await workspace(<Replay />, "/replay");
  expect(screen.queryByRole("button", { name: "Compare with" })).toBeNull();
  await click("Kalshi lookup");
  change("Series ticker", "KXOLD");
  await click("Load series");
  await click("Kalshi lookup");
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await click("Kalshi lookup");
  change("Series ticker", "kxrate");
  await click("Load series");
  expect(await screen.findByText(/Rate decision now · 2m 00s to close/)).toBeTruthy();
  expect(screen.getByText("65¢ / 67¢")).toBeTruthy();
  await act(async () => abandoned.resolve(Response.json({ configured: false })));
  expect(screen.queryByText(/Live Kalshi markets are not configured/)).toBeNull();
  await choose("Market window", "March contract");
  await click("Load into replay");
  expect(await screen.findByText("Kalshi rate preview (Kalshi)")).toBeTruthy();
  expect(screen.queryByText("Recent replays")).toBeNull();
  expect(request).toHaveBeenLastCalledWith("https://proposal.test/api/kalshi/markets?ticker=KXRATE-MARCH",
    expect.objectContaining({ headers: { Authorization: `Bearer ${session.access_token}` }, credentials: "omit" }));
  await click("Run replay");
  expect(screen.getByRole("heading", { name: "Version 1 result" })).toBeTruthy();
  expect(screen.getAllByText("Kalshi rate preview · Kalshi")[0]).toBeTruthy();
});

it("refreshes the compact quote only while the bot screen is focused and foregrounded", async () => {
  native.platform = "ios";
  connect(session);
  const request = vi.fn<typeof fetch>(async () => Response.json({
    configured: true, series: chatSeries.ticker, current: null, recent: [],
  }));
  vi.stubGlobal("fetch", request);
  vi.useFakeTimers();
  const view = render(<ChatKalshiQuote series={chatSeries.ticker} />);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(expect.stringContaining("snapshot=quote"), expect.anything());
    const appStateChange = native.onAppStateChange.mock.calls[0][1];
    act(() => appStateChange("background"));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => appStateChange("active"));
    expect(request).toHaveBeenCalledTimes(3);
    native.focused = false;
    view.rerender(<ChatKalshiQuote series={chatSeries.ticker} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("shows the iOS workspace tabs and signs out from Settings", async () => {
  native.platform = "ios";
  const { client } = connect(session);
  const signOut = vi.spyOn(client.auth, "signOut").mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce({ error: null });
  await workspace(<Settings />, "/settings");
  for (const label of ["Feed", "My bots", "Replay", "Settings"]) expect(screen.getByText(label, { selector: "span" })).toBeTruthy();
  expect(screen.getByText("Signed in as tester@example.test")).toBeTruthy();
  await click("Sign out");
  expect(await screen.findByText(/Couldn’t sign out/)).toBeTruthy();
  await click("Sign out");
  await waitFor(() => expect(screen.queryByText(/Couldn’t sign out/)).toBeNull());
  expect(signOut).toHaveBeenLastCalledWith({ scope: "local" });
});

it("replies and opens a private fork from the mobile feed", async () => {
  const { server } = connect(session);
  server.fail.feed = true;
  const go = await workspace(<Feed />);
  expect(await screen.findByText(/couldn’t load the feed/)).toBeTruthy();
  server.fail.feed = false;
  await click("Retry");
  expect(await screen.findByText("Try a smaller position in the final hour.")).toBeTruthy();
  await click(screen.getByText("Like", { exact: true }));
  expect(await screen.findByText("1 like")).toBeTruthy();
  await click("Repost");
  expect(await screen.findByText("1 repost")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("tab", { name: "Latest" })); });
  expect(await screen.findByText("tester reposted")).toBeTruthy();
  await click(screen.getAllByRole("button", { name: "Reply" }).at(-1)!);
  change("Write a reply", "I used this on the demo quotes.");
  await click("Reply");
  expect(await screen.findByText("I used this on the demo quotes.", { selector: "div" })).toBeTruthy();
  await click("Delete reply");
  await waitFor(() => expect(screen.queryByText("I used this on the demo quotes.")).toBeNull());
  await click("Back to discussions");
  const repost = screen.getByText("tester reposted").parentElement!;
  await click(within(repost).getByRole("button", { name: "Use this bot" }));
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)).toMatchObject({
    source: { exampleId: otherPost, creator: "fellow.reader" },
    kalshiTarget: publishedTarget,
    revisions: [{ number: 1, strategy: { ...starterStrategy, side: "no" }, kalshiTarget: publishedTarget }],
  }));
  const id = server.writes.at(-1)!.bots.at(-1)!.id;
  expect(native.push).toHaveBeenCalledWith({ pathname: "/bots/[id]", params: { id } });
  go(`/bots/${id}`, <BotDetail />, { id });
  expect(screen.getByRole("tab", { name: "Strategy", selected: true })).toBeTruthy();
  expect(button("Contract side").textContent).toBe("NO");
  await click(screen.getByRole("tab", { name: "Replay" }));
  expect(screen.getByText(`Version 1 · ${publishedTarget.title} · ${publishedTarget.ticker}`)).toBeTruthy();
  expect(button("Strategy revision").textContent).toBe("Version 1");
  expect(button("Historical market").textContent).toContain("March rate decision");

  await click(screen.getByRole("tab", { name: "Strategy" }));
  change("Contracts per entry", "5");
  await click("Save revision");
  await click(screen.getByRole("tab", { name: "Replay" }));
  await click("Compare with original");
  expect(screen.getByRole("heading", { name: "Version 2 vs original" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Original result" })).toBeTruthy();
  expect(screen.getByText("Original · 10")).toBeTruthy();
  expect(screen.getByText("Version 2 · 5")).toBeTruthy();
  expect(screen.getAllByText("Max drawdown")).toHaveLength(2);
  expect(screen.getAllByText("Simulated fills")).toHaveLength(2);

  await click("Edit setup");
  await click("Advanced settings");
  change("Starting cash (USD)", "75");
  expect(screen.getByText(/This comparison is out of date/)).toBeTruthy();
  await click("Compare with original");
  expect(screen.getByText(/\$75.00 starting cash/)).toBeTruthy();
  expect(screen.queryByText(/This comparison is out of date/)).toBeNull();
}, 20_000);

it("prompts for a target when opening a legacy copy on mobile", async () => {
  const initial = savedWorkspace();
  initial.bots[0].source = { exampleId: otherPost, creator: "fellow.reader", name: starterStrategy.name };
  connect(session, workspaceServer(initial));
  native.params = { id: starterId };
  await workspace(<BotDetail />, `/bots/${starterId}`);
  expect(await screen.findByText("Choose a Kalshi market or series for linked replays and paper trading.")).toBeTruthy();
  await click(screen.getByRole("tab", { name: "Replay" }));
  await click("Link Kalshi market");
  expect(screen.getByLabelText("Kalshi market or series ticker")).toBeTruthy();
});

it("keeps a mobile post draft on cancel and returns to the feed after posting", async () => {
  connect(session);
  await workspace(<Feed />);
  expect(screen.queryByRole("textbox", { name: "Post text" })).toBeNull();
  await click("Share a bot");
  await choose("Bot to show", "Closing Bell");
  change("Post text", "My saved strategy.");
  await click("Cancel");
  expect(screen.queryByRole("textbox", { name: "Post text" })).toBeNull();
  await click("Share a bot");
  expect(screen.getByRole("textbox", { name: "Post text" })).toHaveProperty("value", "My saved strategy.");
  await click("Post");
  expect(await screen.findByText("My saved strategy.", { selector: "div" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  await click("Delete");
  await waitFor(() => expect(screen.queryByText("My saved strategy.")).toBeNull());
});

it("requires the mobile workspace provider", () => {
  expect(() => render(<MissingWorkspace />)).toThrow("Workspace provider is missing.");
});

function MissingWorkspace() {
  useMobileWorkspace();
  return null;
}

it("deploys, undeploys, and shares the retained paper returns", async () => {
  const initial = savedWorkspace();
  initial.bots[0].paperPromptPending = true;
  const server = workspaceServer(initial);
  const { client } = connect(session, server);
  vi.spyOn(client.auth, "getSession").mockResolvedValue({ data: { session }, error: null });
  const request = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    expect(String(input)).toBe("https://proposal.test/api/kalshi/markets?target=kxbtc15m");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-access-token");
    return Response.json({ target: { kind: "series", ticker: "KXBTC15M", title: "BTC 15 minutes" } });
  });
  vi.stubGlobal("fetch", request);
  native.params.id = starterId;
  const go = await workspace(<BotDetail />, `/bots/${starterId}`);
  expect(await screen.findByText("Not hosted")).toBeTruthy();
  await click(screen.getByRole("tab", { name: "Paper" }));
  expect(await screen.findByText("Deploy this bot for paper trading?")).toBeTruthy();
  await click("Deploy for paper trading");
  change("Kalshi market or series ticker", "kxbtc15m");
  await click("Save market");
  expect(await screen.findByText("Deploy version 2 for paper trading on BTC 15 minutes?")).toBeTruthy();
  await waitFor(() => expect(button("Deploy for paper trading").getAttribute("aria-disabled")).not.toBe("true"));
  expect(server.paperActions).toEqual([]);
  await click("Deploy for paper trading");
  expect(await screen.findByText("Paper trading · Version 2 · KXBTC15M-CURRENT")).toBeTruthy();
  expect(await screen.findByText("Hosted")).toBeTruthy();
  go("/bots", <Bots />);
  expect(within(button(initial.bots[0].draft.name)).getByText("Deployed")).toBeTruthy();
  expect(screen.getByLabelText("Simulated paper return +0.25%, version 2")).toBeTruthy();

  go(`/bots/${starterId}`, <BotDetail />, { id: starterId });
  await click(screen.getByRole("tab", { name: "Paper" }));
  expect(await screen.findByText("Bot return +0.25%")).toBeTruthy();
  await click("Undeploy");
  await click("Cancel");
  expect(server.paperActions).toEqual([{ action: "deploy", botId: starterId }]);
  await click("Undeploy");
  await click("Undeploy bot");
  expect(await screen.findByText("Not deployed · Version 2 · KXBTC15M-CURRENT")).toBeTruthy();
  expect(await screen.findByText("Not hosted")).toBeTruthy();
  await click("Paper activity");
  expect(await screen.findByLabelText("Paper return over time, latest +0.25%")).toBeTruthy();
  expect(screen.queryByText("KXBTC15M-CURRENT · Bought 2 YES")).toBeNull();
  await click("Show activity log");
  expect(await screen.findByText("KXBTC15M-CURRENT · Bought 2 YES")).toBeTruthy();
  expect(server.paperActions).toEqual([{ action: "deploy", botId: starterId }, { action: "stop", botId: starterId }]);

  const run = server.paperRuns[0];
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const imageFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: { "Content-Type": "image/png" } }));
  vi.stubGlobal("fetch", imageFetch);
  native.platform = "ios";
  native.sharingAvailable.mockResolvedValue(true);
  go("/bots", <Bots />);
  await click(`Share ${initial.bots[0].draft.name}`);
  await click("Share returns image");
  await waitFor(() => expect(imageFetch).toHaveBeenCalledWith(
    `https://proposal.test/api/paper-returns/image?bot=${starterId}&run=${run.id}&through=1`,
    expect.objectContaining({ headers: { Authorization: "Bearer test-access-token" } }),
  ));
  await screen.findByRole("button", { name: /^Share$/ });
  await click("Share");
  expect(native.writeFile).toHaveBeenCalledWith(bytes);
  expect(native.share).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/\/cache\/diskari-paper-returns-.+\.png$/),
    { mimeType: "image/png", UTI: "public.png" });
});
