import { defineConfig } from "tsdown";

export default defineConfig({ entry: ["src/index.ts", "src/web.ts", "src/internal.ts"], format: "esm", dts: true });
