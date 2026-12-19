import { defineConfig } from "vitest/config";

// Notation, fingering, technique curves and the score operations are pure or Project-only: plain node tests.
// Rendering and playback are checked in the browser (see the task record).
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
