import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";

export default defineConfig({
  // The Emscripten bundle builds its worklet module from its own script location; pre-bundling breaks that.
  // react/jsx-dev-runtime is pre-bundled up front: found mid-run, Vite re-optimizes and reloads the test page ("Vite unexpectedly
  // reloaded a test"), and on CI that reload landed while packages/rack's browser tests ran beside it, which then never finished (#117).
  optimizeDeps: { exclude: ["signalsmith-stretch"], include: ["react/jsx-dev-runtime", "vexflow/bravura"] },
  test: {
    // Audio tests assert against the AudioContext wall-clock; running test files in
    // parallel browser contexts starves those timers and makes them flaky. Serialize.
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          args: chromiumArgs,
          // sandbox pre-installs a browser revision older than what this
          // pinned playwright version expects to download; point at it directly
          executablePath: process.env.PLAYWRIGHT_BROWSERS_PATH ? `${process.env.PLAYWRIGHT_BROWSERS_PATH}/chromium` : undefined,
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
