/** Every tool the studio adds to the library's `mcpTools`, for the external agent and the in-page one alike. */
import type { McpTool } from "@audiorective/daw/mcp";
import type { App } from "../../app";
import { sceneTools } from "./scene-tools";
import { sessionTools } from "./session-tools";
import { beatTools, commentTools, skinTools } from "./tools";

export function appTools(app: App): McpTool[] {
  return [...commentTools(app), ...beatTools(app), ...skinTools(app), ...sceneTools(app), ...sessionTools(app)];
}
