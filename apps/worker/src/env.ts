import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tradingProfile } from "@diskari/core";

export function loadEnvFile() {
  const path = join(dirname(fileURLToPath(import.meta.url)), "../.env");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} before starting the worker.`);
  return value;
}

function positiveInteger(name: string, fallback: number) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`);
  return value;
}

export function readConfig() {
  return {
    profile: tradingProfile(process.env.DISKARI_TRADING_PROFILE),
    supabaseUrl: required("SUPABASE_URL"),
    serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    workerId: process.env.WORKER_ID?.trim() || "local",
    port: positiveInteger("PORT", 8080),
    paperTickMs: Math.max(1000, positiveInteger("PAPER_TICK_MS", 10_000)),
    pollIntervalMs: positiveInteger("POLL_INTERVAL_MS", 5000),
    leaseSeconds: positiveInteger("LEASE_SECONDS", 30),
  };
}
