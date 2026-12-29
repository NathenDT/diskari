import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "../app/auth/callback/route";
import { signIn, signOut, signUp } from "../app/auth/actions";
import { proxy } from "../proxy";
import { createClient as createBrowserClient } from "../utils/supabase/client";
import { isSignedIn, requireWorkspaceAccount, requireWorkspaceSession } from "../utils/supabase/session";

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  exchange: vi.fn(),
  createServer: vi.fn(),
  createBrowser: vi.fn(),
  cookies: { get: vi.fn(), getAll: vi.fn(), set: vi.fn() },
  configured: true,
}));
vi.mock("../utils/supabase/config", () => ({
  get isSupabaseConfigured() { return mocks.configured; },
  supabaseUrl: "https://diskari.test",
  supabaseKey: "test-publishable-key",
}));
vi.mock("next/headers", () => ({ cookies: async () => mocks.cookies }));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServer, createBrowserClient: mocks.createBrowser }));

const auth = {
  getClaims: mocks.getClaims, signInWithPassword: mocks.signIn, signUp: mocks.signUp,
  signOut: mocks.signOut, exchangeCodeForSession: mocks.exchange,
};
const redirected = (destination: string) => ({
  digest: expect.stringContaining(";" + destination + ";"),
});
function credentials(email = "  tester@example.test  ", password = "test-password") {
  const data = new FormData();
  data.set("email", email);
  data.set("password", password);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.configured = true;
  mocks.createServer.mockReturnValue({ auth });
  mocks.getClaims.mockResolvedValue({ data: null });
  mocks.cookies.getAll.mockReturnValue([]);
  vi.stubEnv("AUTH_SITE_URL", undefined);
});

it("validates credentials before calling Supabase and handles missing configuration", async () => {
  expect(await signIn(null, credentials("bad"))).toEqual({ error: expect.stringMatching(/valid email address/) });
  expect(await signUp(null, credentials(undefined, "short"))).toEqual({ error: expect.stringMatching(/at least 8/) });
  mocks.configured = false;
  expect(await signUp(null, credentials())).toEqual({ error: expect.stringMatching(/is unavailable/) });
  expect(await signIn(null, credentials())).toEqual({ error: expect.stringMatching(/is unavailable/) });
  await expect(signOut()).rejects.toMatchObject(redirected("/"));
  expect(mocks.createServer).not.toHaveBeenCalled();
});

it.each([
  [{ status: 429 }, /Too many attempts/],
  [{ status: 500 }, /temporarily unavailable/],
  [{}, /temporarily unavailable/],
  [{ status: 401 }, /Check your email and password/],
])("handles sign-in error %j", async (error, message) => {
  mocks.signIn.mockResolvedValue({ error });
  expect(await signIn(null, credentials())).toEqual({ error: expect.stringMatching(message) });
});

it("passes trimmed credentials and redirects a successful sign-in and sign-out", async () => {
  mocks.signIn.mockResolvedValue({ error: null });
  await expect(signIn(null, credentials())).rejects.toMatchObject(redirected("/feed"));
  expect(mocks.signIn).toHaveBeenCalledWith({ email: "tester@example.test", password: "test-password" });
  mocks.signOut.mockResolvedValueOnce({ error: {} }).mockResolvedValueOnce({ error: null });
  expect(await signOut()).toMatch(/Couldn’t sign out/);
  await expect(signOut()).rejects.toMatchObject(redirected("/"));
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
});

it.each([
  [{ code: "user_already_exists" }, { confirmation: true }],
  [{ code: "email_exists" }, { confirmation: true }],
  [{ status: 429 }, { error: expect.stringMatching(/Too many attempts/) }],
  [{ code: "email_address_not_authorized" }, { error: expect.stringMatching(/can’t receive/) }],
  [{ code: "weak_password" }, { error: expect.stringMatching(/stronger password/) }],
  [{ status: 500 }, { error: expect.stringMatching(/Couldn’t create/) }],
])("handles sign-up error %j", async (error, expected) => {
  mocks.signUp.mockResolvedValue({ error });
  expect(await signUp(null, credentials())).toEqual(expected);
});

it("uses the configured confirmation URL and handles either sign-up session state", async () => {
  mocks.signUp.mockResolvedValueOnce({ data: { session: null }, error: null })
    .mockResolvedValueOnce({ data: { session: {} }, error: null });
  expect(await signUp(null, credentials())).toEqual({ confirmation: true });
  expect(mocks.signUp).toHaveBeenLastCalledWith(expect.objectContaining({
    options: { emailRedirectTo: "http://localhost:3000/auth/callback" },
  }));
  vi.stubEnv("AUTH_SITE_URL", "https://joined.test");
  await expect(signUp(null, credentials())).rejects.toMatchObject(redirected("/feed"));
  expect(mocks.signUp).toHaveBeenLastCalledWith(expect.objectContaining({
    options: { emailRedirectTo: "https://joined.test/auth/callback" },
  }));
});

it("exchanges a confirmation code and sends incomplete confirmations to sign-in", async () => {
  const base = "https://diskari.test/auth/callback";
  const request = new NextRequest(base + "?code=test-code");
  mocks.exchange.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: {} });
  await expect(GET(request)).rejects.toMatchObject(redirected("/feed"));
  expect(mocks.exchange).toHaveBeenCalledWith("test-code");
  await expect(GET(request)).rejects.toMatchObject(redirected("/sign-in?confirmation=failed"));
  await expect(GET(new NextRequest(base))).rejects.toMatchObject(redirected("/sign-in?confirmation=failed"));
  mocks.configured = false;
  await expect(GET(request)).rejects.toMatchObject(redirected("/sign-in?confirmation=failed"));
  expect(mocks.exchange).toHaveBeenCalledTimes(2);
});

it("returns to the same shared post after sign-in or email confirmation", async () => {
  const sharedPost = "f2900000-0000-4000-8000-000000000001";
  const form = credentials();
  form.set("sharedPost", sharedPost);
  mocks.signIn.mockResolvedValue({ error: null });
  await expect(signIn(null, form)).rejects.toMatchObject(redirected(`/share/${sharedPost}`));

  mocks.signUp.mockResolvedValue({ data: { session: null }, error: null });
  expect(await signUp(null, form)).toEqual({ confirmation: true });
  expect(mocks.signUp).toHaveBeenCalledWith(expect.objectContaining({
    options: { emailRedirectTo: "http://localhost:3000/auth/callback" },
  }));
  expect(mocks.cookies.set).toHaveBeenCalledWith("diskari-shared-post", sharedPost, expect.objectContaining({ httpOnly: true }));

  mocks.cookies.get.mockReturnValue({ value: sharedPost });
  const callback = new NextRequest("https://diskari.test/auth/callback?code=test");
  mocks.exchange.mockResolvedValueOnce({ error: {} }).mockResolvedValueOnce({ error: null });
  await expect(GET(callback)).rejects.toMatchObject(redirected(`/sign-in?confirmation=failed&sharedPost=${sharedPost}`));
  await expect(GET(callback)).rejects.toMatchObject(redirected(`/share/${sharedPost}`));
  expect(mocks.cookies.set).toHaveBeenLastCalledWith("diskari-shared-post", "", { path: "/auth/callback", maxAge: 0 });

  form.set("sharedPost", "//example.com");
  await expect(signIn(null, form)).rejects.toMatchObject(redirected("/feed"));
});

it("requires account claims on protected workspace requests", async () => {
  mocks.configured = false;
  expect(await isSignedIn()).toBe(false);
  mocks.configured = true;
  await expect(requireWorkspaceSession()).rejects.toMatchObject(redirected("/"));
  await expect(requireWorkspaceAccount()).rejects.toMatchObject(redirected("/"));
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "account" } } });
  expect(await isSignedIn()).toBe(true);
  expect(await requireWorkspaceSession()).toBe("account");
  expect(await requireWorkspaceAccount()).toEqual({ id: "account", email: "" });
  mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "account", email: "tester@example.test" } } });
  expect(await requireWorkspaceAccount()).toEqual({ id: "account", email: "tester@example.test" });
});

it("propagates refreshed headers and cookies through the proxy", async () => {
  const request = new NextRequest("https://diskari.test/feed", { headers: { Cookie: "session=old" } });
  mocks.getClaims.mockImplementation(async () => {
    const adapter = mocks.createServer.mock.calls[0][2].cookies;
    expect(adapter.getAll()).toContainEqual({ name: "session", value: "old" });
    adapter.setAll([{ name: "prior", value: "preserved", options: { path: "/" } }], { "cache-control": "no-store" });
    adapter.setAll([{ name: "session", value: "new", options: { httpOnly: true } }], { "x-auth": "checked" });
    return { data: null };
  });
  const response = await proxy(request);
  expect(request.cookies.get("session")?.value).toBe("new");
  expect(response.cookies.get("session")).toMatchObject({ value: "new", httpOnly: true });
  expect(response.cookies.get("prior")?.value).toBe("preserved");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-auth")).toBe("checked");
  mocks.configured = false;
  expect((await proxy(request)).cookies.getAll()).toEqual([]);
});

it("uses the browser client and tolerates a read-only server cookie store", async () => {
  createBrowserClient();
  expect(mocks.createBrowser).toHaveBeenCalledWith("https://diskari.test", "test-publishable-key");
  mocks.getClaims.mockImplementation(async () => {
    const adapter = mocks.createServer.mock.calls[0][2].cookies;
    expect(adapter.getAll()).toEqual([]);
    const values = [{ name: "session", value: "new", options: { httpOnly: true } }];
    adapter.setAll(values);
    expect(mocks.cookies.set).toHaveBeenCalledWith("session", "new", { httpOnly: true });
    mocks.cookies.set.mockImplementation(() => { throw new Error("Read-only cookies"); });
    expect(() => adapter.setAll(values)).not.toThrow();
    return { data: null };
  });
  expect(await isSignedIn()).toBe(false);
});
