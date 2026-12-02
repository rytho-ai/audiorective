import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: { index: "src/index.ts", cli: "src/cli.ts" },
    format: "esm",
    platform: "node",
    dts: { entry: { index: "src/index.ts" } },
  },
  {
    // The page entry is its own browser build, so nothing Node-only can reach it; `pnpm check:mcp-page` proves it.
    entry: { page: "src/page.ts" },
    format: "esm",
    platform: "browser",
    clean: false,
    dts: { entry: { page: "src/page.ts" } },
  },
]);
