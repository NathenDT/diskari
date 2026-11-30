import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { loadEnvFile, readConfig } from "./env";
import { syntheticQuoteSource } from "./quotes";
import { advance, clearRunners, liveCount, refresh, release } from "./supervisor";

loadEnvFile();
const config = readConfig();
const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const quotes = syntheticQuoteSource();

let chain = Promise.resolve();
function describe(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const details = error as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
    return [details.message, details.code, details.details, details.hint].filter(Boolean).join(" ");
  }
  return "Worker loop failed.";
}
function enqueue(task: () => Promise<void>) {
  chain = chain.then(task).catch((error: unknown) => {
    console.error(describe(error));
  });
  return chain;
}

const server = createServer((request, response) => {
  const path = request.url?.split("?")[0];
  if (path === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, workerId: config.workerId, live: liveCount() }));
    return;
  }
  response.writeHead(404);
  response.end();
});

let pollTimer: NodeJS.Timeout | undefined;
let tickTimer: NodeJS.Timeout | undefined;
let closing = false;

async function shutdown() {
  if (closing) return;
  closing = true;
  if (pollTimer) clearInterval(pollTimer);
  if (tickTimer) clearInterval(tickTimer);
  await chain;
  try {
    await release(supabase, config.workerId);
  } catch (error) {
    console.error(describe(error));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());

server.listen(config.port, "0.0.0.0", () => {
  console.log(`Diskari worker ${config.workerId} listening on ${config.port}`);
  const claim = async () => {
    try {
      await refresh(supabase, quotes, config.workerId, config.leaseSeconds);
    } catch (error) {
      clearRunners();
      throw error;
    }
  };
  enqueue(claim);
  pollTimer = setInterval(() => {
    enqueue(claim);
  }, config.pollIntervalMs);
  tickTimer = setInterval(() => {
    enqueue(() => advance(supabase));
  }, config.paperTickMs);
});
