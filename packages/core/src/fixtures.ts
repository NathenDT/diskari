import type { KalshiTarget } from "./kalshi-target";
import { minuteMs, type Market } from "./market";
import type { StrategySpec } from "./strategy";

function syntheticMarket(
  id: string,
  label: string,
  context: string,
  date: string,
  anchors: number[],
  outcome: "yes" | "no",
): Market {
  const start = Date.parse(date);
  const duration = 120;
  const closeTime = start + (duration + 1) * minuteMs;
  const quotes = Array.from({ length: duration + 1 }, (_, index) => {
    const phase = (index / duration) * (anchors.length - 1);
    const segment = Math.min(Math.floor(phase), anchors.length - 2);
    const value = anchors[segment] + (anchors[segment + 1] - anchors[segment]) * (phase - segment);
    const midpoint = Math.round((value + Math.sin(index * 0.96) * 1.6 + Math.sin(index * 0.3) * 0.8) * 100);
    const halfSpread = 85 + (index % 6) * 15;
    return { time: start + index * minuteMs, yesBid: midpoint - halfSpread, yesAsk: midpoint + halfSpread, volume: 8 + (index * 17) % 45 };
  });
  return { id, label, context, source: "synthetic", closeTime, quotes, settlement: { time: closeTime + 2 * minuteMs, outcome } };
}

export const builtInMarketsV1 = [
  syntheticMarket("rate-decision", "March rate decision", "Economics", "2025-03-19T18:00:00Z",
    [31, 35, 47, 46, 60, 55, 66, 78, 70, 88, 91], "yes"),
  syntheticMarket("nyc-high", "New York daily high", "Weather", "2025-06-11T19:00:00Z",
    [61, 72, 68, 55, 65, 57, 50, 39, 45, 34, 18, 12], "no"),
  syntheticMarket("game-total", "Championship game total", "Sports", "2025-05-04T00:00:00Z",
    [49, 47, 57, 61, 51, 49, 58, 44, 52, 43, 49, 28], "no"),
] satisfies Market[];

export const markets = builtInMarketsV1;

export const starterStrategy: StrategySpec = {
  schemaVersion: 1,
  name: "Closing Bell",
  description: "Look for upward momentum in the last hour of a market.",
  side: "yes",
  contracts: 10,
  maxEntryCostCents: 1_000,
  cooldownMinutes: 5,
  entry: {
    match: "all",
    conditions: [
      { signal: "minutesToClose", operator: "lte", value: 60 },
      { signal: "priceChange5m", operator: "gte", value: 3 },
    ],
  },
  exit: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 85 }] },
  agent: null,
};

export const btc15mStrategy: StrategySpec = {
  schemaVersion: 1,
  name: "BTC 15m favorite",
  description: "In the last 2.5 minutes, buy the side priced above 95¢ and hold to settlement.",
  side: "higher",
  contracts: 1,
  maxEntryCostCents: 10_000,
  cooldownMinutes: 15,
  entry: {
    match: "all",
    conditions: [
      { signal: "minutesToClose", operator: "lte", value: 2.5 },
      { signal: "midpoint", operator: "gte", value: 95 },
    ],
  },
  exit: null,
  agent: null,
};

export const newStrategy: StrategySpec = {
  schemaVersion: 1,
  name: "Untitled strategy",
  description: "",
  side: "yes",
  contracts: 1,
  maxEntryCostCents: 100,
  cooldownMinutes: 0,
  entry: { match: "all", conditions: [{ signal: "midpoint", operator: "lte", value: 45 }] },
  exit: null,
  agent: null,
};

export type CommunityExample = {
  id: string;
  creator: string;
  category: string;
  marketId: string;
  kalshiTarget?: KalshiTarget;
  strategy: StrategySpec;
  comments: { id: string; author: string; text: string }[];
};

export const examples: CommunityExample[] = [
  {
    id: "closing-bell",
    creator: "macro.mara",
    category: "Momentum",
    marketId: "rate-decision",
    strategy: starterStrategy,
    comments: [
      { id: "cb-1", author: "sam.spreads", text: "Try adding a maximum spread of 2¢ to the entry. It might help avoid giving up too much on thin quotes near the close." },
      { id: "cb-2", author: "lee.quant", text: "Try limiting entries to the last 30 minutes. Keep the other parameters the same so we can see what changed." },
    ],
  },
  {
    id: "cooling-trend",
    creator: "weather.elliot",
    category: "Reversal",
    marketId: "nyc-high",
    strategy: {
      ...newStrategy,
      name: "Cooling Trend",
      description: "Use the NO side when its price starts to climb with a tight spread.",
      side: "no",
      contracts: 5,
      maxEntryCostCents: 500,
      cooldownMinutes: 10,
      entry: {
        match: "all",
        conditions: [
          { signal: "priceChange5m", operator: "gte", value: 4 },
          { signal: "spread", operator: "lte", value: 3 },
        ],
      },
    },
    comments: [{ id: "ct-1", author: "nora.data", text: "Try an exit at an 80¢ midpoint on NO so we can compare it with holding to settlement." }],
  },
  {
    id: "liquidity-watch",
    creator: "taro.trades",
    category: "Volume",
    marketId: "game-total",
    strategy: {
      ...newStrategy,
      name: "Liquidity Watch",
      description: "Wait for volume and a tight spread before entering a low-priced YES contract.",
      contracts: 8,
      maxEntryCostCents: 600,
      cooldownMinutes: 10,
      entry: {
        match: "all",
        conditions: [
          { signal: "volume5m", operator: "gte", value: 150 },
          { signal: "spread", operator: "lte", value: 3 },
          { signal: "midpoint", operator: "lte", value: 45 },
        ],
      },
      exit: { match: "all", conditions: [{ signal: "midpoint", operator: "gte", value: 55 }] },
    },
    comments: [{ id: "lw-1", author: "jules.book", text: "Try a five-minute re-entry cooldown and compare how often this opens another position." }],
  },
];

export const promptExamples = [
  {
    label: "Price threshold",
    description: "Buy below a price limit when the spread is tight.",
    text: "Buy five YES contracts when the YES midpoint is at or below 35¢ and the spread is no more than 3¢. Exit when the midpoint reaches 55¢. Cap each entry at $5 and wait five minutes after an exit.",
  },
  {
    label: "Late momentum",
    description: "Buy when prices rise near market close.",
    text: "Buy ten YES contracts in the last hour when the five-minute midpoint change is at least 3¢. Exit at an 85¢ midpoint. Cap each entry at $10 and wait five minutes after exiting.",
  },
  {
    label: "Volume filter",
    description: "Require a minimum amount of recent trading.",
    text: "Add an entry condition that requires at least 150 contracts of volume in the preceding five minutes. Keep the other rules the same.",
  },
];

const agentExample = {
  label: "Judge the event",
  description: "Estimate the outcome instead of following the quote.",
  text: "Have an agent decide from the contract and the event. Weigh whether the event is likely. Buy one contract only when its probability is at least 8¢ away from the market. Hold to settlement. Cap each entry at $5.",
};

export function kalshiChatExamples(hasTarget: boolean) {
  const examples = hasTarget ? promptExamples : [{
    label: "Bitcoin 15-minute favorites",
    description: "Buy the higher-priced side just before close.",
    text: "In Bitcoin 15-minute markets, buy five contracts on the higher side at a midpoint of 95¢ or more in the last 2.5 minutes. Hold to settlement.",
  }, ...promptExamples];
  return [...examples, agentExample];
}
