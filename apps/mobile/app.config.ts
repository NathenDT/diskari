import type { ConfigContext, ExpoConfig } from "expo/config";

export default function configure({ config }: ConfigContext): Partial<ExpoConfig> {
  if (process.env.EXPO_PUBLIC_DISKARI_TRADING_PROFILE === "beta") return {
    ...config,
    name: "Diskari Beta",
    slug: "diskari-beta",
    scheme: "diskari-beta",
    ios: { ...config.ios, bundleIdentifier: "com.diskari.app.beta" },
    android: { ...config.android, package: "com.diskari.app.beta" },
  };

  const origin = process.env.EXPO_PUBLIC_API_URL;
  if (!origin) return config;
  const url = new URL(origin);
  if (url.protocol !== "https:") return config;
  return {
    ...config,
    ios: { ...config.ios, associatedDomains: [`applinks:${url.hostname}`] },
    android: {
      ...config.android,
      intentFilters: [{
        action: "VIEW",
        autoVerify: true,
        data: [{ scheme: "https", host: url.hostname, pathPrefix: "/share/" }],
        category: ["BROWSABLE", "DEFAULT"],
      }],
    },
  };
}
