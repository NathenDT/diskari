import { codexBotRevision, codexPublication } from "@diskari/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { apiBearer } from "../../../utils/supabase/api-access";
import { createServiceClient } from "../../../utils/supabase/service";

const accountAccess = z.object({ accountId: z.uuid(), authorName: z.string(), profile: z.enum(["public", "beta"]) });
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return new Response("This origin is unavailable.", { status: 403, headers: noStore });
  }
  const token = apiBearer(request);
  if (!token || !/^diskari_[0-9a-f]{64}$/.test(token)) return invalidGrant();
  const service = createServiceClient();
  if (!service) return new Response("Diskari MCP is unavailable.", { status: 503, headers: noStore });

  const invoke = (action: string, input: Record<string, unknown> = {}) => service.rpc("managed_codex_action", {
    p_token: token,
    p_action: action,
    p_input: input,
  });

  const access = await invoke("account");
  if (access.error?.code === "28000") return invalidGrant();
  const account = accountAccess.safeParse(access.data);
  if (!account.success) return new Response("Diskari MCP is unavailable.", { status: 503, headers: noStore });

  const server = new McpServer({ name: "diskari", version: "1.0.0" }, {
    instructions: `This connection acts for managed account ${account.data.accountId}. Call list_bots to verify the account and identify its saved revisions. Publish only after an explicit request to publish.`,
  });

  async function call(action: string, input: Record<string, unknown>) {
    const { data, error } = await invoke(action, input);
    if (error) {
      const expected = ["22023", "23505", "42501", "28000"].includes(error.code);
      return { isError: true, content: [{ type: "text" as const, text: expected ? error.message : "Diskari couldn’t complete the request." }] };
    }
    return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
  }

  server.registerTool("list_bots", {
    description: "Identify the connected account and list its saved bots, latest revisions, and paper deployments or current beta round.",
    inputSchema: z.object({ query: z.string().trim().max(80).optional() }),
    annotations: { readOnlyHint: true },
  }, (input) => call("list_bots", input));

  if (account.data.profile === "public") {
    server.registerTool("publish_bot_revision", {
      description: "Publish a Feed post as this account. Requires an explicit request to publish and the bot’s latest saved revision. Reuse the request UUID when retrying the same publication.",
      inputSchema: codexPublication,
    }, (input) => call("publish", input));

    server.registerTool("start_paper_bot", {
      description: "Start a simulated paper run for this account using the latest saved revision and its configured Kalshi target.",
      inputSchema: codexBotRevision,
    }, (input) => call("deploy", input));

    server.registerTool("stop_paper_bot", {
      description: "Stop a specific paper run owned by this account. Use list_bots to find its current run ID.",
      inputSchema: codexBotRevision.pick({ botId: true }).extend({ runId: z.uuid() }),
      annotations: { idempotentHint: true },
    }, (input) => call("stop", input));
  } else {
    server.registerTool("join_paper_round", {
      description: "Enter the current beta paper round with this account’s latest saved bot revision. Use list_bots to find the current round number.",
      inputSchema: codexBotRevision.extend({ round: z.number().int().nonnegative() }),
      annotations: { idempotentHint: true },
    }, (input) => call("join_round", input));
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    maxRequestBodySize: 16_384,
  });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } finally {
    await server.close();
  }
}

function invalidGrant() {
  return new Response("The Codex grant is invalid or revoked.", {
    status: 401,
    headers: { ...noStore, "WWW-Authenticate": 'Bearer realm="Diskari"' },
  });
}
