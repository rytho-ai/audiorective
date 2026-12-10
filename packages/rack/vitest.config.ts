import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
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
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"], executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
