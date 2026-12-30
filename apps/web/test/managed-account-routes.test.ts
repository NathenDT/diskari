import { beforeEach, expect, it, vi } from "vitest";
import { adminPlan } from "../../../test/support/workspace-server";
import { GET, OPTIONS, POST } from "../app/api/managed-accounts/route";
import { POST as mcp } from "../app/api/mcp/route";

const mocks = vi.hoisted(() => ({
  claims: vi.fn(),
  rpc: vi.fn(),
  serviceRpc: vi.fn(),
  createUser: vi.fn(),
  sessionClient: vi.fn(),
  serviceClient: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({}) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.sessionClient }));
vi.mock("../utils/supabase/server", () => ({ createClient: mocks.sessionClient }));
vi.mock("../utils/supabase/service", () => ({ createServiceClient: mocks.serviceClient }));
vi.mock("../utils/supabase/config", () => ({
  isSupabaseConfigured: true,
  supabaseUrl: "https://supabase.test",
  supabaseKey: "test-publishable-key",
}));

const accountId = "aaaa0000-0000-4000-8000-000000000001";
const adminId = "aaaa0000-0000-4000-8000-000000000002";
const fixtureToken = "diskari_" + "a".repeat(64);
const credentials = { action: "create", email: " Market-Lab@example.test ", password: "test-password-only" };
const managedAccount = { id: accountId, email: "market-lab@example.test", grantedAt: null };
const grant = { accountId, action: "grant" };

function settingsRequest(command?: object, extraHeaders: HeadersInit = {}) {
  return new Request("https://diskari.test/api/managed-accounts", {
    method: command ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: command ? JSON.stringify(command) : undefined,
  });
}

function mcpRequest(method: string, params?: object, extraHeaders: HeadersInit = {}) {
  return new Request("https://diskari.test/api/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${fixtureToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.claims.mockResolvedValue({ data: { claims: { sub: adminId } } });
  mocks.sessionClient.mockReturnValue({ auth: { getClaims: mocks.claims }, rpc: mocks.rpc });
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === "account_plan") return { data: adminPlan };
    if (name === "managed_accounts") return { data: [managedAccount] };
    return { data: { token: fixtureToken, grantedAt: "2026-12-30T00:00:00Z" } };
  });
  mocks.createUser.mockResolvedValue({ data: { user: { id: accountId } } });
  mocks.serviceClient.mockReturnValue({ auth: { admin: { createUser: mocks.createUser } }, rpc: mocks.serviceRpc });
  mocks.serviceRpc.mockImplementation(async (name, { p_action }) => {
    if (name === "managed_codex_action" && p_action === "account") {
      return { data: { accountId, authorName: "market-lab", profile: "public" } };
    }
    return { data: { accountId } };
  });
});

it("lists accounts for an admin using either a web session or a mobile bearer", async () => {
  expect(OPTIONS().status).toBe(204);
  const list = await GET(settingsRequest());
  expect(await list.json()).toEqual([managedAccount]);
  expect(list.headers.get("cache-control")).toBe("no-store");
  const mobile = await GET(settingsRequest(undefined, {
    Authorization: "Bearer mobile-session", Origin: "https://expo.test",
  }));
  expect(mobile.status).toBe(200);
  expect(mocks.claims).toHaveBeenLastCalledWith("mobile-session");
});

it("rejects cross-origin cookie requests, malformed credentials, and regular members before using the service key", async () => {
  expect((await POST(settingsRequest(credentials, { Origin: "https://elsewhere.test" }))).status).toBe(403);
  expect((await GET(settingsRequest(undefined, { Authorization: "Basic invalid" }))).status).toBe(401);
  mocks.claims.mockResolvedValueOnce({ data: null });
  expect((await GET(settingsRequest())).status).toBe(401);
  mocks.rpc.mockResolvedValueOnce({ data: { ...adminPlan, role: "member" } });
  expect((await POST(settingsRequest(credentials))).status).toBe(403);
  expect((await POST(settingsRequest({ ...credentials, password: "short" }))).status).toBe(400);
  expect(mocks.createUser).not.toHaveBeenCalled();
  expect(mocks.serviceClient).not.toHaveBeenCalled();
});

it("provisions a sign-in with trusted Auth metadata and handles an existing email", async () => {
  const created = await POST(settingsRequest(credentials));
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual(managedAccount);
  expect(mocks.createUser).toHaveBeenCalledWith({
    email: managedAccount.email, password: credentials.password, email_confirm: true,
    app_metadata: { diskari_managed_by: adminId },
  });

  mocks.createUser.mockResolvedValueOnce({ error: { code: "email_exists" } });
  expect((await POST(settingsRequest(credentials))).status).toBe(409);
  mocks.createUser.mockResolvedValueOnce({ error: { code: "weak_password" } });
  expect((await POST(settingsRequest(credentials))).status).toBe(400);
  mocks.createUser.mockResolvedValueOnce({ error: { code: "unavailable" } });
  expect((await POST(settingsRequest(credentials))).status).toBe(503);
});

it("grants or revokes only the account named by the admin and leaves revocation available without a service key", async () => {
  expect((await POST(settingsRequest(grant))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("set_managed_codex_grant", { p_user_id: accountId, p_enabled: true });
  mocks.serviceClient.mockReturnValue(null);
  expect((await POST(settingsRequest(grant))).status).toBe(503);
  expect((await POST(settingsRequest({ action: "revoke", accountId }))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenLastCalledWith("set_managed_codex_grant", { p_user_id: accountId, p_enabled: false });
});

it("returns database permission and availability errors without leaking details", async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null });
  expect((await GET(settingsRequest())).status).toBe(503);

  for (const code of ["42501", "XX000"]) {
    mocks.rpc.mockResolvedValueOnce({ data: adminPlan }).mockResolvedValueOnce({ error: { code } });
    expect((await GET(settingsRequest())).status).toBe(code === "42501" ? 403 : 503);
  }

  for (const [code, status] of [["42501", 403], ["22023", 404], ["XX000", 503]] as const) {
    mocks.rpc.mockResolvedValueOnce({ data: adminPlan }).mockResolvedValueOnce({ error: { code } });
    expect((await POST(settingsRequest(grant))).status).toBe(status);
  }
});

it("checks origin and grant before exposing MCP tools", async () => {
  expect((await mcp(mcpRequest("tools/list", undefined, { Origin: "https://elsewhere.test" }))).status).toBe(403);
  expect((await mcp(mcpRequest("tools/list", undefined, { Authorization: "Bearer invalid" }))).status).toBe(401);
  mocks.serviceRpc.mockResolvedValueOnce({ error: { code: "28000" } });
  const revoked = await mcp(mcpRequest("tools/list"));
  expect(revoked.status).toBe(401);
  expect(revoked.headers.get("www-authenticate")).toContain("Bearer");
  mocks.serviceRpc.mockResolvedValueOnce({ data: null });
  expect((await mcp(mcpRequest("tools/list"))).status).toBe(503);
  mocks.serviceClient.mockReturnValueOnce(null);
  expect((await mcp(mcpRequest("tools/list"))).status).toBe(503);
});

it("passes only validated bot identifiers and action arguments through the account-scoped MCP connection", async () => {
  const list = await mcp(mcpRequest("tools/list"));
  expect(list.headers.get("cache-control")).toBe("no-store");
  expect((await list.json()).result.tools.map(({ name }: { name: string }) => name)).toEqual([
    "list_bots", "publish_bot_revision", "start_paper_bot", "stop_paper_bot",
  ]);
  const revision = { botId: "market-bot", revisionNumber: 1 };
  const publication = { ...revision, body: "Test update", requestId: accountId };
  const stop = { botId: revision.botId, runId: accountId };
  for (const [name, action, args] of [
    ["list_bots", "list_bots", {}],
    ["publish_bot_revision", "publish", publication],
    ["start_paper_bot", "deploy", revision],
    ["stop_paper_bot", "stop", stop],
  ] as const) {
    const response = await mcp(mcpRequest("tools/call", { name, arguments: args }));
    expect((await response.json()).result.isError).toBeUndefined();
    expect(mocks.serviceRpc).toHaveBeenLastCalledWith("managed_codex_action", {
      p_token: fixtureToken, p_action: action, p_input: args,
    });
  }
  await mcp(mcpRequest("tools/call", { name: "publish_bot_revision", arguments: { ...publication, body: " " } }));
  expect(mocks.serviceRpc).toHaveBeenLastCalledWith("managed_codex_action", {
    p_token: fixtureToken, p_action: "account", p_input: {},
  });
});

it("returns safe MCP action errors and offers the round action on beta", async () => {
  const args = { botId: "market-bot", revisionNumber: 1, round: 1 };
  mocks.serviceRpc.mockResolvedValueOnce({ data: { accountId, authorName: "market-lab", profile: "beta" } });
  const response = await mcp(mcpRequest("tools/call", { name: "join_paper_round", arguments: args }));
  expect((await response.json()).result.isError).toBeUndefined();
  expect(mocks.serviceRpc).toHaveBeenLastCalledWith("managed_codex_action", {
    p_token: fixtureToken, p_action: "join_round", p_input: args,
  });

  for (const [code, text] of [["22023", "Invalid revision."], ["XX000", "Diskari couldn’t complete the request."]]) {
    mocks.serviceRpc
      .mockResolvedValueOnce({ data: { accountId, authorName: "market-lab", profile: "public" } })
      .mockResolvedValueOnce({ error: { code, message: "Invalid revision." } });
    const result = await mcp(mcpRequest("tools/call", {
      name: "start_paper_bot", arguments: { botId: args.botId, revisionNumber: args.revisionNumber },
    }));
    expect((await result.json()).result).toEqual({ isError: true, content: [{ type: "text", text }] });
  }
});
