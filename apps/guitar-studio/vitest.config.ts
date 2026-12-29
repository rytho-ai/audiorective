import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";

export default defineConfig({
  test: {
    projects: [
      {
        // the player alone: the real body and the real pose code in Node, no browser
        assetsInclude: ["**/*.bin"],
        test: { name: "player", include: ["tests/**/*.test.ts"], exclude: ["tests/**/*.browser.test.ts"], testTimeout: 55_000, maxWorkers: 3 },
      },
      {
        test: {
          name: "browser",
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
          include: ["tests/**/*.browser.test.ts"],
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
