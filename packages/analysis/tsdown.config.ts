import { defineConfig } from "tsdown";
export default defineConfig({
  entry: { index: "src/index.ts", "beat-this": "src/beat-this.ts" },
  format: "esm",
  dts: true,
});
