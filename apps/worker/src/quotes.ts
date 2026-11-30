import { markets, type Market } from "@diskari/core";

export interface QuoteSource {
  load(marketId: string): Market | null;
}

export function syntheticQuoteSource(): QuoteSource {
  return {
    load(marketId) {
      return markets.find((market) => market.id === marketId) ?? null;
    },
  };
}
