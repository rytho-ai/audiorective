import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";
import { chromiumArgs } from "../../vitest.chromium";
import { nativeCommands } from "./tests/native/commands";
export default defineConfig({
  test: {
    projects: [
      { test: { name: "node", include: ["tests/**/*.test.ts"], exclude: ["tests/**/*.browser.test.ts"], testTimeout: 60_000 } },
      {
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.ts"],
          browser: {
            enabled: true,
            commands: nativeCommands,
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
