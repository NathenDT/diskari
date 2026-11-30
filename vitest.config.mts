import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: [{ find: /^react-native$/, replacement: "react-native-web" }],
  },
  test: {
    include: ["{apps,packages}/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      include: ["{apps,packages}/**/*.{ts,tsx}"],
      exclude: [
        "**/*.d.ts", "**/*.test.{ts,tsx}", "**/test/**",
        "**/{.expo,.next,coverage,dist,node_modules}/**",
      ],
      reporter: ["text", "json-summary", "html"],
      thresholds: { lines: 80, statements: 80, functions: 80, branches: 70 },
    },
  },
});
