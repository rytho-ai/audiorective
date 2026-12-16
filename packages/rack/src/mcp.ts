import { descriptionsOf } from "./check";
import { splitRef, type AppData, type ParamValue } from "./patch";
import type { Rack } from "./rack";

/** What a tool hands back. Structurally the same as `McpToolResult` of `@audiorective/mcp/page`: this package takes no dependency on it, and a test keeps the two assignable. */
export type McpToolResult = Readonly<{
  /** The text the agent reads. */
  content: string;
  /** `true` when the call did nothing useful; `content` says why. */
  isError?: boolean;
  /** The same facts as a plain value, for code that calls the tool directly. */
  data?: unknown;
}>;

/** One thing an agent can do. Structurally the same as `McpTool` of `@audiorective/mcp/page`, so `rackTools(...)` passes straight to `connectMcpBridge`. */
export type McpTool = Readonly<{
  /** Unique tool name. */
  name: string;
  /** Plain-language purpose and argument guidance. */
  description: string;
  /** JSON Schema of the arguments. */
  inputSchema: Readonly<Record<string, unknown>>;
  /** Reports bad input and refusals as `{ isError: true }` results. */
  call(args: unknown): Promise<McpToolResult>;
}>;

/** Options of `rackTools`. */
export interface RackToolsOptions {
  /** Leave out the tools that edit the patch (default false). */
  readOnly?: boolean;
  /** A prefix for every tool name, such as `"rack_"` (default none). */
  prefix?: string;
  /** Sentences about the signal convention of the catalog, put first in `list_module_types` (for example "pitch is 1 per octave, 0 = C4; gates are 0 or 1"). */
  notes?: string;
  /** Module types `read_patch` does not warn about when nothing connects them to an output (a scope or a meter, say). */
  ignore?: readonly string[];
  /** Adds what the app knows to the result of `read_patch` (its own fields, its own hints in `hints`). */
  decorate?: (view: PatchView) => Record<string, unknown> | void;
}

/** What `read_patch` returns. */
export interface PatchView {
  /** The patch's own app data (`Patch.app`), passed through as written; the tools do not read it. */
  app?: AppData;
  /** Every module with its current params (defaults filled in) and voices, and its app data when it has some. */
  modules: Array<{ id: string; type: string; title: string; params: Record<string, ParamValue>; app?: AppData }>;
  /** Every cable, with its app data when it has some. */
  cables: Array<{ from: string; to: string; depth?: number; app?: AppData }>;
  /** What could not be built or wired, with the reason. */
  problems: Array<{ module?: string; param?: string; from?: string; to?: string; reason: string; message: string }>;
  /** Plain warnings: nothing reaches an output, a module that is not heard. */
  hints: string[];
}

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});
const text = (description: string) => ({ type: "string", description });

/**
 * Agent tools generated from a rack and its catalog: `list_module_types` (every type from `describe()`: params with ranges and units, jacks with direction, signal, voices and depth, and
 * which module paths delay), `read_patch`, and, unless `readOnly`, `add_module`, `remove_module`, `connect` (with an optional `depth`), `disconnect` and `set_param`. Every edit is the rack's own
 * verb, so a hosted rack hands it to its host; a refusal comes back as an error result carrying the reason and the way out. Pass the tools to `connectMcpBridge` next to your own.
 * `read_patch` returns the modules with their current params, the cables, `problems`, `hints` (such as a module with no path to an output) and the patch's `app` data as written.
 * The tools live in `rack`, not in `mcp`, so `@audiorective/mcp` imports no other package.
 */
export function rackTools(rack: Rack, options: RackToolsOptions = {}): McpTool[] {
  const descriptions = descriptionsOf(rack.catalog);
  const name = (n: string) => `${options.prefix ?? ""}${n}`;
  const ok = (content: string, data?: unknown): McpToolResult => ({ content, data });
  const refuse = (content: string, data?: unknown): McpToolResult => ({ content: `Refused: ${content}`, isError: true, data });
  const verdict = (v: Exclude<ReturnType<Rack["check"]>, { ok: true }>) =>
    refuse(v.message, { ok: false, reason: v.reason, ...(v.reason === "delay-free-loop" ? { modules: v.modules } : {}) });
  const ref = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

  const view = (): PatchView => {
    const patch = rack.patch.value;
    const modules = patch.modules.map((m) => {
      const d = descriptions.get(m.type);
      const params = { ...Object.fromEntries(Object.entries(d?.params ?? {}).map(([k, p]) => [k, p.default])), ...m.params };
      return { id: m.id, type: m.type, title: d?.title ?? m.type, params, ...(m.app ? { app: m.app } : {}) };
    });
    const hints: string[] = [];
    const outputs = new Set(rack.output);
    if (outputs.size) {
      const sinks = patch.modules.filter((m) => outputs.has(m.type)).map((m) => m.id);
      if (!sinks.length) hints.push(`There is no ${[...outputs].join(" or ")} module: nothing reaches the output.`);
      else {
        const into = new Map<string, string[]>();
        for (const c of patch.cables) {
          const a = splitRef(c.from)!.module;
          const b = splitRef(c.to)!.module;
          into.set(b, [...(into.get(b) ?? []), a]);
        }
        const heard = new Set<string>();
        const stack = [...sinks];
        while (stack.length) {
          const id = stack.pop()!;
          if (heard.has(id)) continue;
          heard.add(id);
          stack.push(...(into.get(id) ?? []));
        }
        const dead = patch.modules.filter((m) => !heard.has(m.id) && !outputs.has(m.type) && !options.ignore?.includes(m.type));
        if (dead.length)
          hints.push(`No cable path from these modules to an output, so they are not heard: ${dead.map((m) => `${m.id} (${m.type})`).join(", ")}.`);
      }
    }
    return {
      ...(patch.app ? { app: patch.app } : {}),
      modules,
      cables: patch.cables.map((c) => ({
        from: c.from,
        to: c.to,
        ...(c.depth !== undefined ? { depth: c.depth } : {}),
        ...(c.app ? { app: c.app } : {}),
      })),
      problems: rack.problems.value.map((p) => ({
        ...(p.module ? { module: p.module } : {}),
        ...(p.param ? { param: p.param } : {}),
        ...(p.cable ? { from: p.cable.from, to: p.cable.to } : {}),
        reason: p.reason,
        message: p.message,
      })),
      hints,
    };
  };

  const tools: McpTool[] = [
    {
      name: name("list_module_types"),
      description:
        "Every module type you can add: its params (kind, range, unit, scale, default, choices) and jacks (direction, signal audio or control, whether it carries one signal per voice, which param a control input moves and how far a signal of 1 moves it, `depth`), and which paths through the module delay (a feedback loop must pass through one that does). Call this before add_module and connect.",
      inputSchema: object({}),
      call: async () => {
        const types = rack.catalog.describe();
        return ok(`${options.notes ? `${options.notes}\n` : ""}Module types.\n${JSON.stringify(types)}`, types);
      },
    },
    {
      name: name("read_patch"),
      description:
        "The patch as it is now: every module (id, type, params with defaults filled in), every cable (`from` and `to` as moduleId.jackName, and `depth` when set), `problems` (what could not be built or wired, with the reason) and `hints` (plain warnings, such as a module with no path to an output). Ids are what the other tools take.",
      inputSchema: object({}),
      call: async () => {
        const v = view();
        const extra = options.decorate?.(v) ?? {};
        const all = {
          ...v,
          ...extra,
          hints: [...v.hints, ...(Array.isArray((extra as { hints?: string[] }).hints) ? (extra as { hints: string[] }).hints : [])],
        };
        return ok(`Patch as it is now.\n${JSON.stringify(all)}`, all);
      },
    },
  ];
  if (options.readOnly) return tools;

  tools.push(
    {
      name: name("add_module"),
      description:
        "Add a module of a type from list_module_types. `id` is optional (default: the type and a number, such as vco1); `params` is an object of param values, each checked against its range (nothing is clamped). Returns the module's id and its jacks.",
      inputSchema: object(
        {
          type: text("module type"),
          id: text("module id; no dot, no whitespace"),
          params: { type: "object", description: "param name to value", additionalProperties: true },
        },
        ["type"],
      ),
      call: async (args) => {
        const a = (args ?? {}) as { type?: unknown; id?: unknown; params?: unknown };
        if (typeof a.type !== "string") return refuse(`give \`type\`, one of: ${rack.catalog.types.map((t) => t.type).join(", ")}.`);
        if (a.id !== undefined && typeof a.id !== "string") return refuse("`id` must be a string.");
        if (a.params !== undefined && (typeof a.params !== "object" || a.params === null || Array.isArray(a.params)))
          return refuse("`params` must be an object of param values.");
        const r = rack.add(a.type, { id: a.id as string | undefined, params: a.params as Record<string, ParamValue> | undefined });
        if (!r.ok) return verdict(r);
        const jacks = Object.entries(descriptions.get(a.type)!.jacks).map(([k, j]) => `${r.id}.${k} (${j.direction})`);
        return ok(`Added ${a.type} as ${r.id}. Jacks: ${jacks.join(", ")}.`, { id: r.id, jacks });
      },
    },
    {
      name: name("remove_module"),
      description: "Remove a module by id. Its cables go with it.",
      inputSchema: object({ id: text("module id") }, ["id"]),
      call: async (args) => {
        const id = (args as { id?: unknown } | null)?.id;
        if (typeof id !== "string") return refuse("give `id`, a module id from read_patch.");
        const cables = rack.patch.value.cables.filter((c) => splitRef(c.from)?.module === id || splitRef(c.to)?.module === id);
        const r = rack.remove(id);
        return r.ok ? ok(`Removed ${id}${cables.length ? ` and its ${cables.length} cable(s)` : ""}.`, { removedCables: cables }) : verdict(r);
      },
    },
    {
      name: name("connect"),
      description:
        'Patch a cable from an output jack to an input jack, each written "moduleId.jackName" (for example from "vco1.saw" to "vca1.in"). Optional `depth` scales the cable (default 1; 0.5 halves it; negative inverts) - the way to set how much a modulator moves a param. Several cables may leave one output and several may enter one input (they add). Refused with the reason when a jack is missing, the direction is wrong, the cable exists, a voices output meets a single-signal input, or it would close a feedback loop with no delay in it.',
      inputSchema: object(
        {
          from: text('output jack, "vco1.saw"'),
          to: text('input jack, "vca1.in"'),
          depth: { type: "number", description: "gain on the cable, default 1" },
        },
        ["from", "to"],
      ),
      call: async (args) => {
        const a = (args ?? {}) as { from?: unknown; to?: unknown; depth?: unknown };
        if (!splitRef(a.from)) return refuse(`\`from\` must be "moduleId.jackName", such as "vco1.saw"; got ${ref(a.from)}.`);
        if (!splitRef(a.to)) return refuse(`\`to\` must be "moduleId.jackName", such as "vca1.in"; got ${ref(a.to)}.`);
        if (a.depth !== undefined && (typeof a.depth !== "number" || !Number.isFinite(a.depth)))
          return refuse(`\`depth\` must be a number; got ${ref(a.depth)}.`);
        const r = rack.connect({ from: a.from as never, to: a.to as never, ...(a.depth !== undefined ? { depth: a.depth as number } : {}) });
        return r.ok ? ok(`Connected ${a.from} to ${a.to}${a.depth !== undefined ? ` at depth ${a.depth}` : ""}.`) : verdict(r);
      },
    },
    {
      name: name("disconnect"),
      description: 'Remove the cable from `from` to `to` (as in connect: "moduleId.jackName").',
      inputSchema: object({ from: text("output jack"), to: text("input jack") }, ["from", "to"]),
      call: async (args) => {
        const a = (args ?? {}) as { from?: unknown; to?: unknown };
        if (!splitRef(a.from) || !splitRef(a.to)) return refuse('give `from` and `to`, each "moduleId.jackName".');
        const r = rack.disconnect({ from: a.from as never, to: a.to as never });
        return r.ok ? ok(`Removed the cable from ${a.from} to ${a.to}.`) : verdict(r);
      },
    },
    {
      name: name("set_param"),
      description:
        'Set a param by "moduleId.paramName" (for example "vcf1.cutoff") to a number, a choice string or a boolean, as its kind says in list_module_types. A value outside the param\'s range is refused, not clamped; the message gives the range.',
      inputSchema: object({ param: text('"moduleId.paramName"'), value: { description: "number, string or boolean" } }, ["param", "value"]),
      call: async (args) => {
        const a = (args ?? {}) as { param?: unknown; value?: unknown };
        if (!splitRef(a.param)) return refuse(`\`param\` must be "moduleId.paramName", such as "vcf1.cutoff"; got ${ref(a.param)}.`);
        if (typeof a.value !== "number" && typeof a.value !== "string" && typeof a.value !== "boolean")
          return refuse(`\`value\` must be a number, a string or a boolean; got ${ref(a.value)}.`);
        const r = rack.setParam(a.param as never, a.value);
        return r.ok ? ok(`Set ${a.param} to ${JSON.stringify(a.value)}.`) : verdict(r);
      },
    },
  );
  return tools;
}
