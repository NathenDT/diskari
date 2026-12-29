// @vitest-environment jsdom

import { Analytics } from "@vercel/analytics/next";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthPanel } from "../app/auth/auth-panel";
import Home, { metadata as homeMetadata } from "../app/page";
import RootLayout, { metadata as rootMetadata } from "../app/layout";
import SignInPage, { metadata as signInMetadata } from "../app/sign-in/page";
import SignUpPage, { metadata as signUpMetadata } from "../app/sign-up/page";
import { SignOutButton } from "../app/sign-out-button";
import { deferred } from "../../../test/support/deferred";

const mocks = vi.hoisted(() => ({ signIn: vi.fn(), signUp: vi.fn(), signOut: vi.fn(), signedIn: false, configured: true }));
vi.mock("../app/auth/actions", () => ({ signIn: mocks.signIn, signUp: mocks.signUp, signOut: mocks.signOut }));
vi.mock("../utils/supabase/session", () => ({ isSignedIn: async () => mocks.signedIn }));
vi.mock("../utils/supabase/config", () => ({ get isSupabaseConfigured() { return mocks.configured; } }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.configured = true;
  mocks.signedIn = false;
});
afterEach(cleanup);

it("uses a short document title on each public page", () => {
  expect(rootMetadata.title).toEqual({ default: "diskari", template: "%s" });
  expect(homeMetadata.title).toBe("diskari");
  expect(signInMetadata.title).toBe("sign in");
  expect(signUpMetadata.title).toBe("sign up");
});

it("advertises the app and forwards signed-in visitors to their feed", async () => {
  const home = await Home();
  const layout = RootLayout({ children: home });
  expect(layout.props.lang).toBe("en");
  expect(layout.props.children.props.children[1].type).toBe(Analytics);
  render(home);
  expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe("/sign-up");
  expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  expect(screen.getByRole("img", { name: "Equity curve with a simulated change of $1.99" }).querySelector("polyline")?.getAttribute("points")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Replay and compare revisions" })).toBeTruthy();
  mocks.signedIn = true;
  await expect(Home()).rejects.toMatchObject({ digest: expect.stringContaining(";/feed;") });
  await expect(AuthPanel({ title: "Sign in", children: null, accountPrompt: null })).rejects
    .toMatchObject({ digest: expect.stringContaining(";/feed;") });
});

it("renders a confirmation warning and preserves the entered email on sign-in failure", async () => {
  const pending = deferred<{ error: string }>();
  mocks.signIn.mockReturnValueOnce(pending.promise);
  const page = await SignInPage({ searchParams: Promise.resolve({ confirmation: "failed" }), params: Promise.resolve({}) });
  render(await AuthPanel(page.props));
  expect(screen.getByRole("alert").textContent).toMatch(/confirmation link/);
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "tester@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("button", { name: "Signing in…" })).toHaveProperty("disabled", true);
  pending.resolve({ error: "Check credentials." });
  expect(await screen.findByText("Check credentials.")).toBeTruthy();
  expect(screen.getByLabelText("Email address")).toHaveProperty("value", "tester@example.test");
});

it("displays confirmation after sign-up and reports when account access is unavailable", async () => {
  mocks.signUp.mockResolvedValue({ confirmation: true });
  const signup = await SignUpPage({ searchParams: Promise.resolve({}), params: Promise.resolve({}) });
  const view = render(await AuthPanel(signup.props));
  expect(screen.getByText("Use at least 8 characters.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "tester@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeTruthy();
  view.unmount();

  mocks.configured = false;
  const page = await SignInPage({ searchParams: Promise.resolve({}), params: Promise.resolve({}) });
  render(await AuthPanel(page.props));
  expect(screen.getByRole("alert").textContent).toMatch(/Account access is unavailable/);
});

it("shows a failed sign-out and disables submissions while pending", async () => {
  const pending = deferred<string>();
  mocks.signOut.mockReturnValue(pending.promise);
  render(<SignOutButton disabled={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(await screen.findByRole("button", { name: "Signing out…" })).toHaveProperty("disabled", true);
  pending.resolve("Couldn’t sign out. Try again.");
  expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn’t sign out/);
});
