// The daw takes no runtime dependency on `@audiorective/mcp`: `McpTool` here is a structurally identical type. This file is type-checked by
// `pnpm -r run typecheck` (see tsconfig `include`) and proves the two never drift: what `mcpTools` returns is what `connectMcpBridge` accepts.
import type { McpTool as PageTool, McpToolResult as PageResult } from "@audiorective/mcp/page";
import { describe, expectTypeOf, test } from "vitest";
import type { McpTool, McpToolResult, mcpTools } from "../src/mcp";

describe("mcpTools and @audiorective/mcp/page agree on the tool shape", () => {
  test("mcpTools(...) is assignable to the page's McpTool[]", () => {
    expectTypeOf<ReturnType<typeof mcpTools>>().toMatchTypeOf<readonly PageTool[]>();
    expectTypeOf<McpTool>().toMatchTypeOf<PageTool>();
    expectTypeOf<McpToolResult>().toMatchTypeOf<PageResult>();
  });
});
