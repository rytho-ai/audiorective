import { copyFile } from "node:fs/promises";
import { defineConfig } from "tsdown";
export default defineConfig([
  { entry: { index: "src/index.ts" }, format: "esm", dts: true },
  {
    entry: { build: "src/build/index.ts", cli: "src/build/cli.ts" },
    format: "esm",
    dts: true,
    platform: "node",
    clean: false,
    onSuccess: async () => {
      for (const os of ["windows", "macos"]) {
        const file = "audiorective-" + os + ".yml";
        await copyFile("../../.github/workflows/" + file, "dist/" + file);
      }
    },
  },
]);
