import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";

const entry = (name: string) => fileURLToPath(new URL(`./src/${name}.ts`, import.meta.url));

export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          alias: {
            "@audiorective/daw/project": entry("project"),
            "@audiorective/daw/dawproject": entry("dawproject"),
            "@audiorective/daw/runtime": entry("runtime-entry"),
            "@audiorective/daw/mcp": entry("mcp"),
            "@audiorective/daw/score": entry("score/index"),
          },
        },
        test: {
          name: "node",
          environment: "node",
          setupFiles: ["tests/setup/xsd-validation.ts"],
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/**/*.browser.test.ts"],
        },
      },
      {
        // The Emscripten bundle builds its worklet module from its own script location; pre-bundling breaks that.
        optimizeDeps: { exclude: ["signalsmith-stretch"] },
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.ts"],
          fileParallelism: false,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({
              launchOptions: {
                args: chromiumArgs,
                executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
              },
            }),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
