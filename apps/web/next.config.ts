import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  transpilePackages: ["@diskari/core", "@diskari/workspace"],
  async redirects() {
    return [{ source: "/discover", destination: "/feed", permanent: false }];
  },
};

export default config;
