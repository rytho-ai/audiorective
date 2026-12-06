/**
 * `paramTools`: serve a processor's params to an agent as MCP tools. Part of the browser-safe page entry, so it describes params
 * structurally (`ParamLike`) instead of importing `@audiorective/core`; core's `Param`, and so `processor.params`, is assignable to it.
 */
import type { McpTool, McpToolResult } from "./page";

/** Thrown by `paramTools` when its options are wrong: an `exclude` or action name that clashes or names no param. Fix the call; nothing is served. */
export class ParamToolsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParamToolsError";
  }
}

/** The answer of `ParamLike.check`: accepted with the value to write, or refused with the reason shown to the agent. */
export type ParamLikeCheck =
  | {
      /** The value would be accepted. */
      readonly ok: true;
      /** The value to write. */
      readonly value: unknown;
    }
  | {
      /** The value would be refused. */
      readonly ok: false;
      /** The reason, shown to the agent. */
      readonly message: string;
    };

/**
 * What `paramTools` needs of a param: a core `Param` (or `SchedulableParam`) fits as is, and so does any object with a `value`.
 * Reading and writing go through `value`, so the param's own `validate` and `bind` apply.
 */
export type ParamLike<T> = {
  /** Current value in the param's native unit; assigning it must throw to refuse (as `Param.value` does when `validate` or `choices` refuses). */
  value: T;
  /** Display name shown to the agent; the registry key is shown when absent. */
  readonly label?: string;
  /** Inclusive lower bound of a numeric value, in the native unit. Enforced by `set_params`; absent means unbounded below. */
  readonly min?: number;
  /** Inclusive upper bound of a numeric value, in the native unit. Enforced by `set_params`; absent means unbounded above. */
  readonly max?: number;
  /** Increment hint shown to the agent; not enforced. */
  readonly step?: number;
  /** The only values a non-numeric param accepts; enforced by `set_params`. Absent means any value of the current type. */
  readonly choices?: readonly T[];
  /** Free-text unit of the value (`"Hz"`, `"s"`); shown to the agent by `describe_params`. */
  readonly unit?: string;
  /** How a control travels from `min` to `max` (`"linear"` or `"log"`); shown to the agent by `describe_params`. */
  readonly scale?: string;
  /** What kind of control it is (`"number"`, `"choice"`, `"toggle"`, `"other"`); shown to the agent by `describe_params`. */
  readonly kind?: string;
  /**
   * Asks whether a value would be accepted, without writing it. When present, `set_params` and actions validate through it and use its
   * `message` as the refusal (core's `Param.check`); when absent they apply the `min`, `max` and `choices` rules above.
   */
  check?(value: unknown): ParamLikeCheck;
};

/** A registry of params keyed by name: core's `AudioProcessor['params']`. */
export type ParamLikeRegistry = Readonly<Record<string, ParamLike<any>>>;

/** The value type of each param in a registry: `{ cutoff: number; waveform: "sine" | "saw" }` for `{ cutoff: Param<number>; waveform: Param<"sine" | "saw"> }`. */
export type ParamValues<P> = { readonly [K in keyof P & string]: P[K] extends ParamLike<infer T> ? T : never };

/** One agent write to one param: registry key and native-unit values before and after. */
export type ParamChange = Readonly<{
  /** The param's key in the registry. */
  name: string;
  /** The value before the write, in the param's native unit; keep it to undo. */
  before: unknown;
  /** The value after the write, as the param reports it. */
  after: unknown;
}>;

/** A named agent action that changes several params at once; becomes its own zero-argument tool. */
export type ParamAction<V> = Readonly<{
  /** What the action does, shown to the agent. */
  description: string;
  /**
   * Returns the new values (native units) from the current ones. `current` has every readable param (not the excluded ones).
   * The patch is validated exactly like `set_params`: a value outside `min`..`max` or `choices` is refused, never clamped, and
   * the agent gets the allowed range in the error. Clamp inside `update` (for example `Math.max(20, current.cutoff * 0.7)`) so the action always lands.
   */
  update: (current: Readonly<V>) => Partial<V>;
}>;

/** Options of `paramTools`. All optional. */
export type ParamToolsOptions<P, E extends keyof P & string = never> = Readonly<{
  /** Registry names the agent can neither read nor write; refused inside actions too. A name that is not in the registry throws `ParamToolsError`. Default none. */
  exclude?: readonly E[];
  /** Extra tools, keyed by tool name (not `describe_params` or `set_params`). `update` is typed from the registry's value types. */
  actions?: Readonly<Record<string, ParamAction<ParamValues<Omit<P, E>>>>>;
  /**
   * Called once per successful `set_params` or action call that changed something, with the tool name and every param it changed
   * (before and after, native units), so an app can keep a history to undo. Not called for refused calls. Exceptions in it are ignored.
   */
  onChange?: (tool: string, changes: readonly ParamChange[]) => void;
}>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const show = (value: unknown) => (typeof value === "string" ? JSON.stringify(value) : String(value));
const kind = (value: unknown) => (value === null ? "null" : typeof value);

/** What is wrong with `value` for `param`, or undefined when it can be written. */
function refusal(param: ParamLike<unknown>, value: unknown): string | undefined {
  if (typeof param.check === "function") {
    const result = param.check(value);
    return result.ok ? undefined : result.message;
  }
  const { choices, min, max } = param;
  if (choices) return choices.includes(value) ? undefined : `${show(value)} is not one of the choices: ${choices.map(show).join(", ")}.`;
  const current = param.value;
  if (kind(value) !== kind(current)) return `expected a ${kind(current)}, got ${kind(value)}.`;
  if (typeof value !== "number") return undefined;
  const bounds =
    min !== undefined && max !== undefined
      ? `${min} to ${max} (inclusive)`
      : min !== undefined
        ? `at least ${min}`
        : max !== undefined
          ? `at most ${max}`
          : "any finite number";
  if (!Number.isFinite(value)) return `${show(value)} is not a finite number; allowed: ${bounds}.`;
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) return `${show(value)} is outside ${bounds}; nothing is clamped.`;
  return undefined;
}

/** Checks a whole patch; returns the problems (empty when it can be written). */
function validatePatch(params: Record<string, ParamLike<unknown>>, hidden: ReadonlySet<string>, patch: unknown): string[] {
  if (!isRecord(patch)) return ["Expected an object of { name: value } pairs."];
  const names = Object.keys(patch);
  if (names.length === 0) return ["No values given; pass at least one { name: value } pair."];
  const known = Object.keys(params).filter((name) => !hidden.has(name));
  const problems: string[] = [];
  for (const name of names) {
    const param = params[name];
    if (!param || hidden.has(name)) problems.push(`${name}: no such param. Params: ${known.join(", ")}.`);
    else {
      const why = refusal(param, patch[name]);
      if (why) problems.push(`${name}: ${why}`);
    }
  }
  return problems;
}

/** Writes a validated patch; on a throw restores the earlier writes. Returns the changes, or the failure text. */
function write(params: Record<string, ParamLike<unknown>>, patch: Record<string, unknown>): { changes: ParamChange[] } | { failure: string } {
  const done: ParamChange[] = [];
  for (const name of Object.keys(patch)) {
    const param = params[name]!;
    const before = param.value;
    try {
      param.value = patch[name];
    } catch (error) {
      for (const change of done.reverse()) {
        try {
          params[change.name]!.value = change.before;
        } catch {
          // The earlier write was accepted before, so a refusal now means the param changed rules; nothing more to do.
        }
      }
      return {
        failure: `${name}: the param refused ${show(patch[name])}: ${error instanceof Error ? error.message : String(error)} Earlier writes in this call were restored.`,
      };
    }
    done.push({ name, before, after: param.value });
  }
  return { changes: done.filter((change) => change.before !== change.after) };
}

const fail = (content: string, data?: unknown): McpToolResult => ({ content, isError: true, data });

/**
 * Tools over a processor's params, for an app that has no DAW: `describe_params` (names, labels, current values, `min`, `max`, `step`,
 * `unit`, `scale`, `kind` and `choices`), `set_params` (`{ values: { name: value } }`) and one zero-argument tool per entry of `actions`. Pass the array to
 * `connectMcpBridge`, next to your own `McpTool`s if you have any.
 *
 * `set_params` validates the whole patch before writing: an unknown or excluded name, a value of the wrong type, a number that is not
 * finite or lies outside `min`..`max` (inclusive; an absent bound is unbounded) and a value outside `choices` are refused with an
 * `isError` result that names the allowed range or choices. Nothing is written and nothing is clamped. Writes go through `param.value`,
 * so `validate` and `bind` apply; if one throws mid-batch the earlier writes are restored and the failure is reported.
 *
 * @param params Usually `processor.params`.
 * @example
 * const tools = paramTools(synth.params, { exclude: ["masterGain"], onChange: (tool, changes) => history.push(...changes) });
 * connectMcpBridge(tools, "ws://127.0.0.1:7777");
 */
export function paramTools<P extends ParamLikeRegistry, E extends keyof P & string = never>(
  params: P,
  options: ParamToolsOptions<P, E> = {},
): McpTool[] {
  const registry = params as Record<string, ParamLike<unknown>>;
  const names = Object.keys(registry);
  const hidden = new Set<string>(options.exclude ?? []);
  for (const name of hidden)
    if (!(name in registry)) throw new ParamToolsError(`paramTools: exclude names "${name}", which is not a param. Params: ${names.join(", ")}.`);
  const readable = names.filter((name) => !hidden.has(name));
  const actions = Object.entries(options.actions ?? {}) as [string, ParamAction<Record<string, unknown>>][];
  for (const [name] of actions)
    if (name === "describe_params" || name === "set_params")
      throw new ParamToolsError(`paramTools: an action cannot be named "${name}"; that tool is built in. Pick another name.`);

  const notify = (tool: string, changes: readonly ParamChange[]) => {
    if (changes.length === 0) return;
    try {
      options.onChange?.(tool, changes);
    } catch {
      // A broken history hook must not turn a successful write into an error for the agent.
    }
  };
  const summary = (changes: readonly ParamChange[]) =>
    changes.length === 0 ? "Nothing changed." : changes.map(({ name, before, after }) => `${name}: ${show(before)} -> ${show(after)}`).join("\n");
  const apply = (tool: string, patch: unknown, hint = ""): McpToolResult => {
    const problems = validatePatch(registry, hidden, patch);
    if (problems.length > 0) return fail(`${problems.join("\n")}\nNothing was written.${hint}`, { errors: problems });
    const outcome = write(registry, patch as Record<string, unknown>);
    if ("failure" in outcome) return fail(outcome.failure, { errors: [outcome.failure] });
    notify(tool, outcome.changes);
    return { content: summary(outcome.changes), data: { changes: outcome.changes } };
  };
  const current = () => Object.fromEntries(readable.map((name) => [name, registry[name]!.value]));

  const schemaOf = (param: ParamLike<unknown>): Record<string, unknown> => {
    const sample = param.value;
    if (param.choices) return { enum: [...param.choices] };
    if (typeof sample === "number")
      return { type: "number", ...(param.min !== undefined && { minimum: param.min }), ...(param.max !== undefined && { maximum: param.max }) };
    return { type: kind(sample) };
  };

  const tools: McpTool[] = [
    {
      name: "describe_params",
      description:
        "List every param you can set: name, label, current value, min and max (inclusive), step, unit, scale (log moves by ratio), kind and, for a param with a fixed list, its choices.",
      inputSchema: { type: "object", properties: {} },
      call: async () => {
        const list = readable.map((name) => {
          const { label, value, min, max, step, choices, unit, scale, kind } = registry[name]!;
          return { name, label: label ?? name, value, min, max, step, choices: choices && [...choices], unit, scale, kind };
        });
        return { content: JSON.stringify({ params: list }), data: { params: list } };
      },
    },
    {
      name: "set_params",
      description:
        "Set one or more params in one call: { values: { name: value } }. The whole batch is checked first; if any value is unknown, of the wrong type, outside its min..max or not one of its choices, nothing is written and the error lists the allowed range or choices. Values are never clamped. Use describe_params for names and ranges.",
      inputSchema: {
        type: "object",
        properties: {
          values: {
            type: "object",
            properties: Object.fromEntries(readable.map((name) => [name, schemaOf(registry[name]!)])),
            additionalProperties: false,
          },
        },
        required: ["values"],
      },
      call: async (args) => (isRecord(args) ? apply("set_params", args.values) : fail("Expected { values: { name: value } }.")),
    },
    ...actions.map(
      ([name, action]): McpTool => ({
        name,
        description: action.description,
        inputSchema: { type: "object", properties: {} },
        call: async () => {
          let patch: unknown;
          try {
            patch = action.update(current());
          } catch (error) {
            return fail(`Action "${name}" failed: ${error instanceof Error ? error.message : String(error)}`);
          }
          return apply(
            name,
            patch,
            ` Action "${name}" is validated like set_params and never clamped: it must return values inside each param's range or choices.`,
          );
        },
      }),
    ),
  ];
  return tools;
}
