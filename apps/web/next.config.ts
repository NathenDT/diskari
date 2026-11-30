import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  transpilePackages: ["@diskari/core", "@diskari/workspace"],
};

export default config;
