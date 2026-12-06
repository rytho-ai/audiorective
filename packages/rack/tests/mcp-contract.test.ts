// The rack takes no runtime dependency on `@audiorective/mcp`: `McpTool` here is a structurally identical type. This file is type-checked by
// `pnpm -r run typecheck` (see tsconfig `include`) and proves the two never drift: what `rackTools` returns is what `connectMcpBridge` accepts.
import type { McpTool as PageTool, McpToolResult as PageResult } from "@audiorective/mcp/page";
import { describe, expectTypeOf, test } from "vitest";
import type { McpTool, McpToolResult, rackTools } from "../src/mcp";

describe("rackTools and @audiorective/mcp/page agree on the tool shape", () => {
  test("rackTools(...) is assignable to the page's McpTool[]", () => {
    expectTypeOf<ReturnType<typeof rackTools>>().toMatchTypeOf<readonly PageTool[]>();
    expectTypeOf<McpTool>().toMatchTypeOf<PageTool>();
    expectTypeOf<McpToolResult>().toMatchTypeOf<PageResult>();
  });
});
