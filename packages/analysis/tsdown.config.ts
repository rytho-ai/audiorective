import { defineConfig } from "tsdown";
export default defineConfig({
  entry: { index: "src/index.ts", "beat-this": "src/beat-this.ts", skey: "src/skey.ts" },
  format: "esm",
  dts: true,
});
