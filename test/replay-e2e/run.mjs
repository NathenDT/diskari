import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import scenario from "./scenario.json" with { type: "json" };

const root = fileURLToPath(new URL("../..", import.meta.url));
const [platform, simulator] = process.argv.slice(2);
const supabase = process.env.REPLAY_SUPABASE_CLI ?? "supabase";
const maestro = process.env.REPLAY_MAESTRO_CLI ?? "maestro";
const supabaseUrl = "http://127.0.0.1:59321";
const webUrl = "http://127.0.0.1:3107";

function run(command, args, { capture = false, env } = {}) {
  const result = spawnSync(command, args, {
    cwd: root, env, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (${result.signal ?? result.status})`);
  return result.stdout;
}

async function request(path, key, body, token = key) {
  const response = await fetch(new URL(path, supabaseUrl), {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Connection: "close",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${path} returned ${response.status}: ${await response.text()}`);
  return response.json();
}

async function seedAccount(anonKey, serviceKey) {
  const { account, bot } = scenario;
  await request("/auth/v1/admin/users", serviceKey, { ...account, email_confirm: true });
  const { access_token: token } = await request("/auth/v1/token?grant_type=password", anonKey, account);
  await request("/rest/v1/rpc/select_account_plan", anonKey, { p_choice: "trial" }, token);
  await request("/rest/v1/rpc/save_bot", anonKey, { p_bot: bot, p_expected_revision: 0 }, token);
  return token;
}

async function verifySavedRevision(key, token) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const workspace = await request("/rest/v1/rpc/read_bot_workspace", key, {}, token);
    const revisions = workspace.bots.find(({ id }) => id === scenario.bot.id)?.revisions;
    if (revisions?.length) {
      assert.deepEqual(revisions.map(({ number }) => number), [1]);
      const { name, contracts, side, entry, exit, agent } = revisions[0].strategy;
      assert.deepEqual({ name, contracts, side, entry, exit, agent }, {
        name: scenario.bot.draft.name, contracts: 1, side: "yes",
        entry: { match: "all", conditions: [{ signal: "midpoint", operator: "lte", value: 45 }] },
        exit: null, agent: null,
      });
      console.log("Verified version 1 in local Supabase.");
      return;
    }
    await setTimeout(500);
  }
  assert.fail("Version 1 was not saved to local Supabase.");
}

function iosParameters() {
  const { account, bot, expected } = scenario;
  const regex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parameters = {
    REPLAY_EMAIL: account.email,
    REPLAY_PASSWORD: account.password,
    REPLAY_BOT: regex(bot.draft.name),
    REPLAY_MARKET: regex(expected.market),
    REPLAY_PNL: regex(expected.netPnl),
    REPLAY_FILLS: expected.fills,
    REPLAY_ENTRY_TIME: expected.entry.time,
    REPLAY_ENTRY_PRICE: regex(expected.entry.price),
    REPLAY_ENTRY_FEE: regex(expected.entry.fee),
    REPLAY_SETTLEMENT_TIME: expected.settlement.time,
    REPLAY_SETTLEMENT_PRICE: regex(expected.settlement.price),
    REPLAY_SETTLEMENT_FEE: regex(expected.settlement.fee),
  };
  return Object.entries(parameters).flatMap(([name, value]) => ["-e", `${name}=${value}`]);
}

async function main() {
  assert(platform === "web" || (platform === "ios" && simulator),
    "Run pnpm test:replay:e2e web or pnpm test:replay:e2e ios <simulator-udid>.");
  run(supabase, ["--version"]);
  if (platform === "ios") {
    run(maestro, ["--version"], { env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: "1" } });
    run("xcrun", ["simctl", "bootstatus", simulator, "-b"]);
  }

  const workdir = mkdtempSync(join(tmpdir(), "diskari-replay-"));
  const project = workdir.split(/[\\/]/).at(-1).toLowerCase();
  const supabaseDir = join(workdir, "supabase");
  mkdirSync(supabaseDir);
  const config = readFileSync(join(root, "supabase/config.toml"), "utf8")
    .replace(/^project_id = "[^"]+"/m, `project_id = "${project}"`)
    .replace(/^((?:\w+_)?port = )543(\d\d)$/gm, (_, key, suffix) => `${key}593${suffix}`);
  writeFileSync(join(supabaseDir, "config.toml"), config);
  for (const path of ["migrations", "supabase.lock"]) {
    cpSync(join(root, "supabase", path), join(supabaseDir, path), { recursive: true });
  }
  const supabaseArgs = ["--workdir", workdir];

  try {
    console.log("Starting disposable Supabase for the replay test.");
    run(supabase, [...supabaseArgs, "start", "-x",
      "realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor"], { capture: true });
    const status = JSON.parse(run(supabase, [...supabaseArgs, "status", "-o", "json"], { capture: true }));
    assert.equal(new URL(status.API_URL).port, new URL(supabaseUrl).port);
    const { ANON_KEY: anonKey, SERVICE_ROLE_KEY: serviceKey } = status;
    assert(anonKey && serviceKey, "Local Supabase did not report the test account keys.");
    const token = await seedAccount(anonKey, serviceKey);
    const env = {
      ...process.env,
      TZ: "UTC",
      DISKARI_TRADING_PROFILE: "public",
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey,
      AUTH_SITE_URL: webUrl,
      EXPO_NO_DOTENV: "1",
      EXPO_NO_TELEMETRY: "1",
      MAESTRO_CLI_NO_ANALYTICS: "1",
      MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: "true",
      EXPO_PUBLIC_DISKARI_TRADING_PROFILE: "public",
      EXPO_PUBLIC_SUPABASE_URL: supabaseUrl,
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey,
      EXPO_PUBLIC_API_URL: webUrl,
    };

    if (platform === "web") {
      run("pnpm", ["exec", "playwright", "test", "--config", "test/replay-e2e/playwright.config.mjs"], { env });
    } else {
      const mobileManifest = join(root, "apps/mobile/package.json");
      const original = readFileSync(mobileManifest, "utf8");
      try {
        run("pnpm", ["--filter", "@diskari/mobile", "exec", "expo", "run:ios", "--device", simulator,
          "--configuration", "Release", "--no-bundler"], { env });
      } finally {
        // Expo prebuild rewrites the development scripts when it generates the iOS project.
        if (readFileSync(mobileManifest, "utf8") !== original) writeFileSync(mobileManifest, original);
      }
      run(maestro, ["--device", simulator, "test", "--test-output-dir", "output/maestro",
        ...iosParameters(), "test/replay-e2e/replay.ios.yaml"], { env });
    }
    await verifySavedRevision(anonKey, token);
  } finally {
    try {
      run(supabase, [...supabaseArgs, "stop", "--no-backup"], { capture: true });
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  }
}

await main();
