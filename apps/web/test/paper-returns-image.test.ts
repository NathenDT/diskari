// @vitest-environment node
import { starterStrategy } from "@diskari/core";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "../app/api/paper-returns/image/route";

const account = vi.hoisted(() => ({
  id: "10000000-0000-4000-8000-000000000001",
  claims: vi.fn(),
  snapshot: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock("../utils/supabase/config", () => ({
  supabaseUrl: "https://diskari.test",
  supabaseKey: "test-publishable-key",
}));
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve({}) }));
vi.mock("../utils/supabase/server", () => ({
  createClient: () => ({
    auth: { getClaims: account.claims },
    rpc: account.snapshot,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: account.workspace }) }) }),
  }),
}));

const botId = "image-fixture";
const runId = "20000000-0000-4000-8000-000000000001";
const imageUrl = `http://localhost/api/paper-returns/image?bot=${botId}&run=${runId}&through=7`;

beforeEach(() => {
  account.claims.mockResolvedValue({ data: { claims: { sub: account.id } } });
  account.snapshot.mockResolvedValue({ data: {
    revisionNumber: 2,
    points: [["2026-12-04T12:00:00Z", 0.1, 6], ["2026-12-04T12:05:00Z", 1.24, 7]],
  } });
  account.workspace.mockResolvedValue({ data: { workspace: {
    bots: [{ id: botId, revisions: [{ number: 2, strategy: starterStrategy }] }],
  } } });
});

it("renders the pinned return snapshot as a private Story-sized PNG", async () => {
  const response = await GET(new Request(imageUrl));
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("image/png");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(account.snapshot).toHaveBeenCalledWith("paper_return_snapshot", {
    p_bot_id: botId, p_run_id: runId, p_through_sequence: 7,
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1080, 1920]);
});

it("denies anonymous requests and refuses to render an unavailable snapshot", async () => {
  account.claims.mockResolvedValueOnce({ data: null });
  expect((await GET(new Request(imageUrl))).status).toBe(401);
  account.snapshot.mockResolvedValueOnce({ data: null });
  expect((await GET(new Request(imageUrl))).status).toBe(404);
  expect((await GET(new Request(imageUrl.replace("through=7", "through=8")))).status).toBe(404);
});
