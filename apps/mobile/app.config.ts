import type { ConfigContext, ExpoConfig } from "expo/config";

export default function configure({ config }: ConfigContext): Partial<ExpoConfig> {
  if (process.env.EXPO_PUBLIC_DISKARI_TRADING_PROFILE !== "beta") return config;
  return {
    ...config,
    name: "Diskari Beta",
    slug: "diskari-beta",
    scheme: "diskari-beta",
    ios: { ...config.ios, bundleIdentifier: "com.diskari.app.beta" },
    android: { ...config.android, package: "com.diskari.app.beta" },
  };
}
