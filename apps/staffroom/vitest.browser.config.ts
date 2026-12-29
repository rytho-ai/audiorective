import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";

// Offline renders need a real AudioContext, so these tests run in headless Chromium, as in packages/daw.
export default defineConfig({
  // The Emscripten bundle builds its worklet module from its own script location; pre-bundling breaks that.
  optimizeDeps: { exclude: ["signalsmith-stretch"] },
  test: {
    include: ["tests/**/*.browser.test.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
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
});
