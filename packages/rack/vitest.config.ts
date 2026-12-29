import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";
export default defineConfig({
  test: {
    fileParallelism: false,
    // A hung test fails by name after 20 s instead of holding CI until the job is cancelled.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { args: chromiumArgs, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
