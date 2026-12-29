import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { noAudioHang } from "../../vitest.chromium";

// Browser tests (Chromium via Playwright): the judging and shell tests are plain objects and DOM; the music tests render offline.
// No autoplay flag: the audio-unlock test needs a context that starts suspended and a real (trusted) click.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 30_000,
    include: ["tests/**/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          args: [noAudioHang],
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
