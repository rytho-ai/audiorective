import { defineConfig } from "vitest/config";

// The correction law and the pitch maths are pure functions: plain node tests. The audio path is checked through the MCP tools (MCP.md).
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
