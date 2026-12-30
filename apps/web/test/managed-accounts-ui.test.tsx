// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ManagedAccounts } from "../app/managed-accounts";

afterEach(cleanup);

const account = { id: "aaaa0000-0000-4000-8000-000000000001", email: "market-lab@example.test", grantedAt: null };
const token = "diskari_" + "a".repeat(64);
const grantedAt = "2026-12-30T00:00:00Z";
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("creates a managed sign-in and handles one-time Codex tokens and revocation", async () => {
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(Response.json(account))
    .mockResolvedValueOnce(Response.json({ token, grantedAt }))
    .mockResolvedValueOnce(Response.json({ token: "diskari_" + "b".repeat(64), grantedAt }))
    .mockResolvedValueOnce(Response.json({ token: null, grantedAt: null }));
  vi.stubGlobal("fetch", send);
  render(<ManagedAccounts />);
  await waitFor(() => expect(button("Create managed account")).toHaveProperty("disabled", false));
  fireEvent.change(screen.getByLabelText("Account email"), { target: { value: account.email } });
  fireEvent.change(screen.getByLabelText("Account password"), { target: { value: "short" } });
  fireEvent.click(button("Create managed account"));
  expect((await screen.findByRole("alert")).textContent).toContain("Enter a valid account email");
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Account password"), { target: { value: "test-password-only" } });
  fireEvent.click(button("Create managed account"));
  fireEvent.click(await screen.findByRole("button", { name: /Grant Codex access/ }));
  const value = await screen.findByLabelText("Codex token");
  expect(value).toHaveProperty("value", token);
  fireEvent.focus(value);
  fireEvent.click(button("Hide token"));
  expect(screen.queryByLabelText("Codex token")).toBeNull();
  fireEvent.click(button(/Replace Codex token/));
  expect(await screen.findByLabelText("Codex token")).toHaveProperty("value", "diskari_" + "b".repeat(64));
  fireEvent.click(button(/Revoke Codex access/));
  expect(await screen.findByText("Codex access off")).toBeTruthy();
  expect(screen.queryByLabelText("Codex token")).toBeNull();
  expect(send.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body))).toEqual([
    { action: "create", email: account.email, password: "test-password-only" },
    { action: "grant", accountId: account.id },
    { action: "grant", accountId: account.id },
    { action: "revoke", accountId: account.id },
  ]);
});

it("allows the admin to reload after an uncertain account operation", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json([account]))
    .mockResolvedValueOnce(Response.json({ error: "Couldn’t update Codex access." }, { status: 503 }))
    .mockResolvedValueOnce(Response.json([{ ...account, grantedAt }])));
  render(<ManagedAccounts />);
  fireEvent.click(await screen.findByRole("button", { name: /Grant Codex access/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t update Codex access");
  fireEvent.click(button("Refresh accounts"));
  expect(await screen.findByText("Codex access active")).toBeTruthy();
  expect(screen.queryByLabelText("Codex token")).toBeNull();
});
