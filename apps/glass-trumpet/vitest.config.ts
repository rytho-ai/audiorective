import { defineConfig } from "vitest/config";

export default defineConfig({
  // the test bassist reads the body file as a data URL
  assetsInclude: ["**/*.bin"],
  test: { include: ["tests/**/*.test.ts"], maxWorkers: 3, testTimeout: 30_000 },
});
