import { defineConfig } from "vitest/config";

// The voice, the planner and the face curves are plain code: they run in Node.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"], maxWorkers: 2, testTimeout: 30_000 } });
