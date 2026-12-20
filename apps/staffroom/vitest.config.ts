import { defineConfig } from "vitest/config";

// Notation, fingering, technique curves and the score operations are pure or Project-only: plain node tests.
// Sound is measured in the browser: see vitest.browser.config.ts and `pnpm test:browser`.
// Messages are read in Traditional Chinese unless a test switches the language (tests/setup-language.ts).
export default defineConfig({
  test: { include: ["tests/**/*.test.ts"], exclude: ["tests/**/*.browser.test.ts"], setupFiles: ["tests/setup-language.ts"] },
});
