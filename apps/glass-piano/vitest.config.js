import { defineConfig } from "vitest/config";

export default defineConfig({
  // the pianist module imports the body file as an address
  assetsInclude: ["**/*.bin"],
  test: { include: ["tests/**/*.test.js"], maxWorkers: 3, testTimeout: 60000 },
});
