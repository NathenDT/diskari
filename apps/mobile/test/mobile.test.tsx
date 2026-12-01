// @vitest-environment jsdom

import { native, resetNative } from "./native";
import { csvTemplate, starterStrategy } from "@diskari/core";
import { useWorkspace } from "@diskari/workspace";
import { AuthApiError, createClient, type AuthChangeEvent, type Session } from "@supabase/supabase-js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountId, savedWorkspace, starterId, workspaceServer } from "../../../test/support/workspace-server";
import WorkspaceLayout from "../app/(workspace)/_layout";
import Bots from "../app/(workspace)/bots";
import Feed from "../app/(workspace)/feed";
import Replay from "../app/(workspace)/replay";
import RootLayout from "../app/_layout";
import AuthCallback from "../app/auth/callback";
import Landing from "../app/index";
import SignIn from "../app/sign-in";
import SignUp from "../app/sign-up";
import { replayStorage, useMobileWorkspace, WorkspaceContext } from "../src/context";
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
  native.client = client;
  return { client, server, unsubscribe, startRefresh, stopRefresh, authenticate: () => act(() => setSession("SIGNED_IN", session)) };
}

async function workspace(body: React.ReactNode) {
  native.routeBody = body;
  await act(async () => {
    render(<SessionProvider><WorkspaceLayout /></SessionProvider>);
  });
}

async function choose(label: string, option: string) {
  await click(label);
  const dialog = await screen.findByRole("dialog");
  await click(within(dialog).getByRole("button", { name: option }));
}

beforeEach(resetNative);
afterEach(cleanup);

it("guards the landing and workspace routes and follows the app's session", async () => {
  const { authenticate } = connect(null);
  const landing = render(<SessionProvider><Landing /></SessionProvider>);
  expect(screen.getByLabelText("Loading Diskari")).toBeTruthy();
  await screen.findByRole("heading", { name: "Build trading bots together" });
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
  await screen.findByRole("heading", { name: "Build trading bots together" });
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

it("returns to sign-in when a confirmation exchange fails", async () => {
  const { client } = connect(null);
  vi.spyOn(client.auth, "exchangeCodeForSession").mockRejectedValue(new Error("Invalid code"));
  native.params.code = "bad-code";
  render(<SessionProvider><AuthCallback /></SessionProvider>);
  await waitFor(() => expect(native.redirect).toHaveBeenCalledWith("/sign-in?confirmation=failed"));
});

it("creates and edits a bot, changes its rules, saves a revision, and opens replay", async () => {
  const { server } = connect(session);
  await workspace(<Bots />);
  expect(screen.getByText("Synced to your account")).toBeTruthy();
  await click("New bot");
  expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Untitled strategy");
  change("Strategy name", " ");
  expect(screen.getByText(/Enter a name of 1 to 60 characters/)).toBeTruthy();
  change("Strategy name", "Mobile strategy");
  change("Description", "My sample quote history.");
  await choose("Contract side", "NO");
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
  await click("Save and open replay");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.revisions[0]?.strategy).toMatchObject({
    name: "Mobile strategy", side: "no", contracts: 4, exit: null, entry: { match: "any" },
  }));
  expect(native.navigate).toHaveBeenCalledWith({ pathname: "/replay", params: { opened: expect.any(String) } });
  await choose("Active bot", "Closing Bell");
  expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Closing Bell");
  await click("Delete bot");
  const buttons = native.alert.mock.calls[0][2];
  expect(buttons.map(({ text }: { text: string }) => text)).toEqual(["Cancel", "Delete"]);
  act(() => buttons[1].onPress());
  await waitFor(() => expect(server.writes.at(-1)?.bots.map(({ id }) => id)).not.toContain(starterId));
}, 20_000);

it("uses the strategy assistant, reviews a proposal, and keeps edits in the draft", async () => {
  const { server } = connect(session);
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://proposal.test");
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({
    type: "proposal", strategy: { ...starterStrategy, name: "Mobile proposal" }, explanation: "Renamed the strategy.",
  }));
  vi.stubGlobal("fetch", fetch);
  const write = vi.fn().mockResolvedValue("saved");
  const store = { read: async () => savedWorkspace(), write };
  function Harness() {
    const model = useWorkspace(store, replayStorage, accountId, "https://proposal.test/api/strategy-proposals");
    return <WorkspaceContext.Provider value={{ model, imports: [], addImport: () => {} }}><Bots /></WorkspaceContext.Provider>;
  }
  render(<Harness />);
  await screen.findByText("Synced to your account");
  await click("Price threshold");
  change("Describe your strategy", "Rename the strategy");
  await click("Generate strategy");
  expect(await screen.findByText("Renamed the strategy.")).toBeTruthy();
  await click("Apply to draft");
  expect(screen.getByLabelText("Strategy name")).toHaveProperty("value", "Mobile proposal");
  expect(screen.getByText("Draft")).toBeTruthy();
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
    bots: [
      expect.objectContaining({
        draft: expect.objectContaining({ name: "Mobile proposal" }),
        revisions: [expect.objectContaining({ strategy: starterStrategy })],
      }),
      expect.objectContaining({ id: "btc-15m-favorite" }),
    ],
  })));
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
  expect(screen.getByText("Recent replays")).toBeTruthy();
  await waitFor(() => expect(native.writeStorage).toHaveBeenLastCalledWith(
    "diskari.replay-history.v1:" + accountId, expect.stringContaining("March rate decision"),
  ));
});

it("publishes, replies, and forks from the mobile feed", async () => {
  const { server, client } = connect(session);
  server.fail.feed = true;
  const signOut = vi.spyOn(client.auth, "signOut").mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce({ error: null });
  await workspace(<Feed />);
  expect(await screen.findByText(/couldn’t load the feed/)).toBeTruthy();
  server.fail.feed = false;
  await click("Retry");
  expect(await screen.findByText("Try a smaller position in the final hour.")).toBeTruthy();
  await click("Sign out");
  expect(await screen.findByText(/Couldn’t sign out/)).toBeTruthy();
  await click("Sign out");
  await waitFor(() => expect(screen.queryByText(/Couldn’t sign out/)).toBeNull());
  expect(signOut).toHaveBeenLastCalledWith({ scope: "local" });
  await click(screen.getByText("Like", { exact: true }));
  expect(await screen.findByText("1 like")).toBeTruthy();
  await click("Repost");
  expect(await screen.findByText("tester reposted")).toBeTruthy();
  await click(screen.getAllByRole("button", { name: "Reply" }).at(-1)!);
  change("Write a reply", "I used this on the demo quotes.");
  await click("Reply");
  expect(await screen.findByText("I used this on the demo quotes.", { selector: "div" })).toBeTruthy();
  await click("Delete reply");
  await waitFor(() => expect(screen.queryByText("I used this on the demo quotes.")).toBeNull());
  await click("Back");

  await choose("Bot to show", "Closing Bell");
  change("Post text", "My saved strategy.");
  await click("Post");
  expect(await screen.findByText("My saved strategy.", { selector: "div" })).toBeTruthy();
  await click("Delete");
  await waitFor(() => expect(screen.queryByText("My saved strategy.")).toBeNull());
  await click(screen.getAllByRole("button", { name: "Use this bot" }).at(-1)!);
  expect(native.navigate).toHaveBeenCalledWith("/bots");
  await waitFor(() => expect(server.writes.at(-1)?.bots.at(-1)?.source?.creator).toBe("fellow.reader"));
});

it("requires the mobile workspace provider", () => {
  expect(() => render(<MissingWorkspace />)).toThrow("Workspace provider is missing.");
});

function MissingWorkspace() {
  useMobileWorkspace();
  return null;
}
