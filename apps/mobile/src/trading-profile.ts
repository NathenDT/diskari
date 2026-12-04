import { tradingProfile } from "@diskari/core";

export function mobileTradingProfile() {
  return tradingProfile(process.env.EXPO_PUBLIC_DISKARI_TRADING_PROFILE);
}

export function mobileHome() {
  return mobileTradingProfile() === "beta" ? "/replay" : "/feed";
}
