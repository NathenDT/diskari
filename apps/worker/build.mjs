import { builtinModules, createRequire } from "node:module";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const builtins = new Set(builtinModules);

await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: "dist/index.js",
  plugins: [{
    name: "node-resolve",
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        const bare = args.path.startsWith("node:") ? args.path.slice(5) : args.path;
        if (args.path === "@supabase/supabase-js" || builtins.has(bare)) return { path: args.path, external: true };
        return { path: require.resolve(args.path, { paths: [args.resolveDir] }) };
      });
    },
  }],
});
