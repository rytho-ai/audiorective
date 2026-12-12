import { defineConfig } from "vitest/config";

// The wave maths, harmonics edit, FM maths, pattern commit and the click scorer are pure functions: plain node tests. The audio path is measured offline through the MCP tools (MCP.md).
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
