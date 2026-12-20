import { defineConfig } from "tsdown";

export default defineConfig({ entry: { index: "src/index.ts", musicxml: "src/musicxml/index.ts" }, format: "esm", dts: true });
