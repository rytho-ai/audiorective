import { defineConfig } from "vitest/config";

// Every rule here is a pure function of plain data, so the tests run in Node.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
