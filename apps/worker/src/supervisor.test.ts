import { newStrategy, type StrategySpec } from "@diskari/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { publicQuoteSource, readMarket } from "./quotes";
import { runPaperBatch, stepRun, type PaperRunClaim } from "./supervisor";

const time = Date.parse("2026-12-03T12:00:00Z");
const ticker = "KXBTC15M-FIRST";
const series = "KXBTC15M";
const strategy: StrategySpec = {
  ...newStrategy, side: "yes", contracts: 10, maxEntryCostCents: 1000,
  entry: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 50 }] },
  exit: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 55 }] },
};

function claim(kind: "series" | "market" = "market"): PaperRunClaim {
  return { run_id: "run", strategy, target: { kind, ticker: kind === "market" ? ticker : series, title: ticker },
    sequence: 0, market_ticker: null, state: null };
}

function upstream(fields: Record<string, unknown> = {}) {
  return {
    ticker, open_time: new Date(time - 60_000).toISOString(), close_time: new Date(time + 60_000).toISOString(),
    status: "active", market_type: "binary", yes_bid_dollars: "0.4900", yes_ask_dollars: "0.5100",
    yes_bid_size_fp: "10.00", yes_ask_size_fp: "10.00", volume_fp: "100.50", ...fields,
  };
}

function restore(run: PaperRunClaim, step: Awaited<ReturnType<typeof stepRun>>): PaperRunClaim {
  return { ...run, market_ticker: step.ticker, state: JSON.parse(JSON.stringify(step.state)), sequence: run.sequence + 1 };
}

it("continues the saved next-quote decision after a restart and records percentage movement and fees", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ market: upstream() }))
    .mockResolvedValueOnce(Response.json({ market: upstream({ yes_bid_dollars: "0.5300", yes_ask_dollars: "0.5700" }) }))
    .mockResolvedValueOnce(Response.json({ market: upstream({ yes_bid_dollars: "0.6200", yes_ask_dollars: "0.6400" }) }));
  const source = publicQuoteSource(fetcher);
  const run = claim();
  const first = await stepRun(run, source, () => time);
  expect(first.activity).toMatchObject({ marketPercent: 50, movePoints: null, returnPercent: 0, trade: null });

  const saved = restore(run, first);
  const second = await stepRun(saved, source, () => time + 10_000);
  expect(second.activity).toMatchObject({
    marketPercent: 55, movePoints: 5, returnPercent: -0.06, trade: { type: "entry", price: 5700, fee: 2000 },
  });
  const third = await stepRun(restore(saved, second), source, () => time + 20_000);
  expect(third.activity).toMatchObject({ marketPercent: 63, movePoints: 8, returnPercent: 0.01,
    trade: { type: "exit", price: 6200, realizedPnl: 1000 } });
  fetcher.mock.calls.forEach(([url, init]) => {
    expect(new URL(String(url)).pathname).toBe(`/trade-api/v2/markets/${ticker}`);
    expect(new Headers(init?.headers).has("KALSHI-ACCESS-KEY")).toBe(false);
  });
});

it("pauses on unusable books and a rate limit, then waits for official settlement", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ market: upstream() }))
    .mockResolvedValueOnce(Response.json({ market: upstream({ yes_ask_size_fp: "0" }) }))
    .mockResolvedValueOnce(Response.json({ market: upstream() }))
    .mockResolvedValueOnce(Response.json({ market: upstream({ status: "closed" }) }))
    .mockResolvedValueOnce(Response.json({ market: upstream({ status: "finalized", result: "no" }) }));
  const source = publicQuoteSource(fetcher);
  let run = claim();
  for (const [offset, status] of [[0, "running"], [10_000, "paused"], [20_000, "running"], [60_000, "settling"], [70_000, "complete"]] as const) {
    const result = await stepRun(run, source, () => time + offset);
    expect(result.status).toBe(status);
    expect(result.activity?.trade ?? null).toBeNull();
    run = restore(run, result);
  }

  const limited = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429, headers: { "Retry-After": "45" } }));
  const throttled = publicQuoteSource(limited);
  expect(await stepRun(claim(), throttled, () => time)).toMatchObject({ status: "paused", retryAfter: 45_000 });
  expect(await stepRun(claim(), throttled, () => time)).toMatchObject({ status: "paused" });
  expect(limited).toHaveBeenCalledTimes(1);
});

it("carries settled cash into a later contract in the same series", async () => {
  const active = readMarket(upstream())!;
  const next = { ...active, ticker: "KXBTC15M-NEXT", openTime: time + 60_000, closeTime: time + 120_000 };
  const seriesLookup = vi.fn().mockResolvedValueOnce([active]).mockResolvedValueOnce([]).mockResolvedValueOnce([next]);
  const marketLookup = vi.fn().mockResolvedValueOnce(active)
    .mockResolvedValueOnce({ ...active, settlement: { time: time + 60_000, outcome: "yes" } });
  const source = { market: marketLookup, series: seriesLookup };
  const run = claim("series");
  const first = await stepRun(run, source, () => time);
  const second = await stepRun(restore(run, first), source, () => time + 10_000);
  const settled = await stepRun(restore(run, second), source, () => time + 60_000);
  expect(settled).toMatchObject({ status: "waiting", activity: { marketPercent: 100, returnPercent: expect.closeTo(0.47), trade: { type: "settlement" } } });
  const between = await stepRun(restore(run, settled), source, () => time + 65_000);
  expect(between).toMatchObject({ status: "waiting", activity: null });
  const rollover = await stepRun(restore(run, between), source, () => time + 75_000);
  expect(rollover).toMatchObject({ status: "running", ticker: next.ticker,
    activity: { marketPercent: 50, movePoints: null, returnPercent: expect.closeTo(0.47) } });
});

it("shares quotes across claims and commits each simulation independently with its stored sequence", async () => {
  const source = { market: vi.fn().mockResolvedValue(readMarket(upstream({
    open_time: new Date(Date.now() - 60_000).toISOString(), close_time: new Date(Date.now() + 60_000).toISOString(),
  }))), series: vi.fn() };
  const rpc = vi.fn().mockResolvedValueOnce({ data: [
    { ...claim(), run_id: "first", sequence: 2 }, { ...claim(), run_id: "second" },
  ], error: null }).mockResolvedValue({ data: true, error: null });
  const config = { workerId: "worker", leaseSeconds: 30, paperTickMs: 10_000 };
  expect(await runPaperBatch({ rpc } as unknown as SupabaseClient, source, config)).toBe(2);
  expect(source.market).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("record_paper_step", expect.objectContaining({ p_run_id: "first", p_sequence: 2 }));
  expect(rpc).toHaveBeenCalledWith("record_paper_step", expect.objectContaining({ p_run_id: "second", p_sequence: 0 }));
});
