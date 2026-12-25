import { defineConfig } from "tsdown";
export default defineConfig([
  { entry: { index: "src/index.ts" }, format: "esm", dts: true },
  { entry: { build: "src/build/index.ts", cli: "src/build/cli.ts" }, format: "esm", dts: true, platform: "node", clean: false },
]);
