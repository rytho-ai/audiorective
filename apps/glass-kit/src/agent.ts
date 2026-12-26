/**
 * An agent as the player: with `?mcp` (or `?mcp=PORT`) in the address the page serves its tools to the relay on this computer. The tools check a
 * whole piece before a note sounds and answer with every mistake at once, so that the agent can mend it in one go.
 */
import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";

export const ok = (value: unknown): McpToolResult => ({ content: JSON.stringify(value) });
export const fail = (mistakes: readonly string[]): McpToolResult => ({
  content: JSON.stringify({
    error: "Nothing was played.",
    mistakes: mistakes.slice(0, 12),
    ...(mistakes.length > 12 ? { more: mistakes.length - 12 } : {}),
  }),
  isError: true,
});

/** Reads a list of note objects against their limits. `limits` gives [lowest, highest] for a number, or the allowed words. */
export function readNotes<T>(
  value: unknown,
  limits: Record<string, readonly [number, number] | readonly string[]>,
  optional: readonly string[] = [],
): { notes: T[]; mistakes: string[] } {
  const mistakes: string[] = [];
  if (!Array.isArray(value) || !value.length) return { notes: [], mistakes: ["`notes` must be a list with at least one note."] };
  if (value.length > 2000) return { notes: [], mistakes: [`${value.length} notes; at most 2000 at a time.`] };
  value.forEach((note: Record<string, unknown>, i) => {
    if (typeof note !== "object" || note === null) return void mistakes.push(`Note ${i + 1}: must be an object.`);
    for (const [key, limit] of Object.entries(limits)) {
      const v = note[key];
      if (v === undefined && optional.includes(key)) continue;
      if (typeof limit[0] === "number") {
        const [low, high] = limit as readonly [number, number];
        if (typeof v !== "number" || !(v >= low && v <= high))
          mistakes.push(`Note ${i + 1}: ${key} is ${JSON.stringify(v)}, must be ${low} to ${high}.`);
      } else if (!(limit as readonly string[]).includes(v as string))
        mistakes.push(`Note ${i + 1}: ${key} is ${JSON.stringify(v)}, must be one of ${limit.join(", ")}.`);
    }
  });
  return { notes: value as T[], mistakes };
}

/** A tool that makes sound: it answers with what to do when the browser still keeps the page silent. */
export const sounding = (context: AudioContext, tool: McpTool): McpTool => ({
  ...tool,
  call: async (args) => (await audioBlockedResult(context)) ?? tool.call(args),
});

/** Serves `tools` when the address asks for it. */
export function serveAgent(context: AudioContext, tools: readonly McpTool[]): void {
  const asked = new URLSearchParams(location.search).get("mcp");
  if (asked === null) return;
  const port = Number(asked) || 7777;
  connectMcpBridge(tools, `ws://127.0.0.1:${port}`, { audio: context });
}
