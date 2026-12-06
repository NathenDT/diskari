import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { agentAskerFromEnv } from "./agent";
import { loadEnvFile, readConfig } from "./env";
import { publicQuoteSource } from "./quotes";
import { release, runPaperBatch } from "./supervisor";
import { runBetaBatch } from "./beta";

loadEnvFile();
const settings = readConfig();
const config = { ...settings, workerId: `${settings.workerId}-${randomUUID()}` };
const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data: databaseProfile, error: profileError } = await supabase.rpc("trading_profile");
if (profileError || databaseProfile !== config.profile) {
  throw new Error("The worker trading profile must match the Supabase project.", { cause: profileError });
}
const quotes = config.profile === "public" ? publicQuoteSource() : null;
const askAgent = agentAskerFromEnv();

let timer: NodeJS.Timeout | undefined;
let current: Promise<void> | undefined;
let closing = false;
let lastPoll: string | null = null;
let claimed = 0;
let lastSuccessMs = 0;

function describe(error: unknown) {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return "Worker loop failed.";
}

const server = createServer((request, response) => {
  if (request.url?.split("?")[0] === "/health") {
    const ok = Date.now() - lastSuccessMs < Math.max(30_000, config.pollIntervalMs * 3);
    response.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok, profile: config.profile, workerId: config.workerId, lastPoll, claimed }));
    return;
  }
  response.writeHead(404);
  response.end();
});

function poll() {
  current = (quotes ? runPaperBatch(supabase, quotes, config, askAgent) : runBetaBatch(supabase, config)).then((count) => {
    claimed = count;
    lastPoll = new Date().toISOString();
    lastSuccessMs = Date.now();
  }).catch((error: unknown) => {
    claimed = 0;
    console.error(describe(error));
  }).finally(() => {
    if (!closing) timer = setTimeout(poll, claimed === 12 ? 0 : config.pollIntervalMs);
  });
}

async function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  await current;
  try {
    if (quotes) await release(supabase, config.workerId);
    else {
      const { error } = await supabase.rpc("release_beta_paper_leases", { p_worker_id: config.workerId });
      if (error) throw error;
    }
  } catch (error) {
    console.error(describe(error));
  }
  server.close();
}

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());

server.listen(config.port, "0.0.0.0", () => {
  console.log(`Diskari worker ${config.workerId} listening on ${config.port}`);
  if (!closing) poll();
});
