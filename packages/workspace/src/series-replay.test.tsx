// @vitest-environment jsdom

import { btc15mStrategy, type SeriesReplayResult } from "@diskari/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferred } from "../../../test/support/deferred";
import { seriesReplayCoverage, seriesReplayMetrics, useSeriesReplay } from "./series-replay";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const url = "/api/kalshi/replay";
const original = { number: 1, strategy: btc15mStrategy, savedAt: 1 };
const savedRevision = { number: 2, strategy: { ...btc15mStrategy, name: "Saved edit" }, savedAt: 2 };
const revision = { number: 0, strategy: { ...btc15mStrategy, name: "Unsaved draft" }, savedAt: 0 };

const report: SeriesReplayResult = {
  window: { from: Date.parse("2025-01-01T00:00Z"), to: Date.parse("2025-01-01T03:00Z") },
  assumptions: {
    candleMinutes: 1, cash: 1_000_000, cashPolicy: "reset-per-market", fee: 200,
    feeModel: "flat-per-contract", fillModel: "next-quote-bid-ask", liquidity: "traded-volume-only",
  },
  markets: [
    {
      ticker: "KXBTC15M-LATER",
      quotes: { from: Date.parse("2025-01-01T02:45Z"), to: Date.parse("2025-01-01T02:59Z") },
      candles: 15, expectedCandles: 15, volume: 1_200.5,
      edited: { netPnl: 30_000, drawdown: 5_000, fills: 2 },
      original: { netPnl: 10_000, drawdown: 10_000, fills: 2 },
    },
    {
      ticker: "KXBTC15M-EARLIER",
      quotes: { from: Date.parse("2025-01-01T02:31Z"), to: Date.parse("2025-01-01T02:44Z") },
      candles: 14, expectedCandles: 15, volume: 34.75,
      edited: { netPnl: -10_000, drawdown: 15_000, fills: 4 },
      original: { netPnl: -20_000, drawdown: 20_000, fills: 2 },
    },
  ],
  skipped: [{ ticker: "KXBTC15M-MISSING", reason: "No usable candles" }],
};
const draftReport: SeriesReplayResult = {
  ...report,
  window: { ...report.window, from: Date.parse("2024-12-31T21:00Z") },
  markets: report.markets.map(({ original, ...market }) => market),
};

describe("Kalshi series replay", () => {
  it("runs the draft and compares the original with the saved revision for the selected window", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(draftReport))
      .mockResolvedValueOnce(Response.json(report));
    vi.stubGlobal("fetch", fetch);
    const accessToken = async () => "test-token";
    const { result, rerender } = renderHook((setup) => useSeriesReplay(setup, url, accessToken), {
      initialProps: { revision, savedRevision, original, latestVersion: 2 },
    });

    await act(() => result.current.run());
    expect(fetch).toHaveBeenLastCalledWith(url, expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" },
      credentials: "omit",
      body: JSON.stringify({ hours: 6, strategy: revision.strategy }),
    }));
    expect(result.current.completed).toMatchObject({ run: { revision, hours: 6 }, result: draftReport });
    expect(result.current.outdated).toBeFalsy();

    act(() => result.current.setHours(3));
    expect(result.current.outdated).toBe(true);
    await act(() => result.current.run(true));
    expect(fetch).toHaveBeenLastCalledWith(url, expect.objectContaining({
      body: JSON.stringify({ hours: 3, strategy: savedRevision.strategy, original: original.strategy }),
    }));
    expect(result.current.completed).toMatchObject({ run: { revision: savedRevision, original, hours: 3 }, result: report });
    expect(result.current.comparisonVersion).toBe("Version 2");
    expect(result.current.changes).toContainEqual({ label: "Name", before: original.strategy.name, after: "Saved edit" });
    expect(result.current.outdated).toBeFalsy();

    rerender({ revision, savedRevision, original, latestVersion: 3 });
    expect(result.current.outdated).toBe(true);
  });

  it("rejects an invalid report and allows a retry", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ markets: [] }))
      .mockResolvedValueOnce(Response.json(draftReport));
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useSeriesReplay({ revision }, url));

    await act(() => result.current.run());
    expect(result.current.error).toBe("Diskari could not read the Kalshi series replay.");
    expect(result.current.completed).toBeUndefined();
    expect(result.current.busy).toBe(false);

    await act(() => result.current.run());
    expect(result.current.error).toBe("");
    expect(result.current.completed?.result).toEqual(draftReport);
  });

  it("prevents overlapping requests and releases the busy state after a timeout", async () => {
    vi.useFakeTimers();
    const response = deferred<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation((_url, options) => {
      const signal = options?.signal;
      signal?.addEventListener("abort", () => response.reject(signal.reason), { once: true });
      return response.promise;
    });
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useSeriesReplay({ revision }, url));

    await act(async () => { void result.current.run(); });
    expect(result.current.busy).toBe(true);
    await act(() => result.current.run());
    expect(fetch).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.error).toBe("Kalshi series replay timed out. Try again.");
    expect(result.current.busy).toBe(false);
  });

  it("reports partial market coverage, quote range, volume, and per-revision totals", () => {
    const coverage = seriesReplayCoverage(report);
    expect(coverage).toMatchObject({
      count: "2 of 3 eligible markets replayed", partial: true, missingCandles: 1,
      requested: "2025-01-01 00:00:00 – 2025-01-01 03:00:00 UTC",
      actual: "2025-01-01 02:31:00 – 2025-01-01 02:59:00 UTC",
    });
    expect(coverage.assumptions[2]).toContain("1,235.25 contracts traded");
    expect(seriesReplayMetrics(report.markets, "edited")).toEqual({ netPnl: 20_000, drawdown: 15_000, fills: 6 });
    expect(seriesReplayMetrics(report.markets, "original")).toEqual({ netPnl: -10_000, drawdown: 20_000, fills: 4 });
    expect(seriesReplayMetrics(draftReport.markets, "original")).toEqual({ netPnl: 0, drawdown: 0, fills: 0 });
    expect(seriesReplayCoverage({ ...report, markets: [] })).toMatchObject({
      count: "0 of 1 eligible markets replayed", partial: true, missingCandles: 0, actual: undefined,
    });
  });
});
