import { BUILTIN_GATES } from "./builtin-gates";
import { AnalysisResultError } from "./errors";
import { contextFor, type GateContext } from "./gate-context";
import type { AnalysisKind, AnalysisResults } from "./socket";

export type { GateContext, NumberRange, Span } from "./gate-context";

/** The checks of a kind: turns the raw value an analyzer produced into the kind's result, or throws (see `GateContext.fail`). */
export type KindGate<K extends AnalysisKind> = (raw: unknown, context: GateContext) => AnalysisResults[K];

declare const registered: unique symbol;

/**
 * A kind that has been registered with `defineAnalysisKind` (or is built in): the value `defineAnalysisKind` returns. Pass it where an analyzer function
 * takes a kind (`httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer`, `registerAnalyzer`, `normalizeAnalysis`, `catalog`). Importing
 * the module that exports the handle runs the registration first, so a kind cannot be used before it exists.
 */
export interface AnalysisKindHandle<K extends AnalysisKind = AnalysisKind> {
  /** The kind's name, a key of `AnalysisResults`. */
  readonly kind: K;
  readonly [registered]: true;
}

/** What the functions that take a kind accept: its name, or the handle `defineAnalysisKind` returned. */
export type KindRef<K extends AnalysisKind = AnalysisKind> = K | AnalysisKindHandle<K>;

interface Entry {
  readonly gate: (raw: unknown, duration: number) => unknown;
  readonly builtin: boolean;
}

const kinds = new Map<string, Entry>();
const handles = new WeakSet<object>();

function add(kind: string, gate: (raw: unknown, context: GateContext) => unknown, builtin: boolean): AnalysisKindHandle {
  kinds.set(kind, {
    builtin,
    gate: (raw, duration) => {
      const context = contextFor(kind as AnalysisKind, duration);
      try {
        return gate(raw, context);
      } catch (error) {
        if (error instanceof AnalysisResultError) throw error;
        // A gate that trips over the value (a property of null, say) is rejecting it too.
        throw new AnalysisResultError(
          kind as AnalysisKind,
          "result",
          `could not be checked: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
  });
  const handle = Object.freeze({ kind }) as unknown as AnalysisKindHandle;
  handles.add(handle);
  return handle;
}

// The built-in kinds go through the same registration as a kind of your own; they are seeded here so every entry that checks a kind has them.
for (const [kind, gate] of Object.entries(BUILTIN_GATES)) add(kind, gate as (raw: unknown, context: GateContext) => unknown, true);

/**
 * Adds a category of analysis. `gate` is the kind's result checker: it gets what an analyzer produced and a `GateContext`, and returns the result
 * (a fresh value; the raw one is never given to the app) or rejects it with `context.fail(field, problem)`. A gate that throws anything else rejects
 * with `AnalysisResultError` too. The returned handle goes wherever a kind goes (`httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer`,
 * `registerAnalyzer`, `normalizeAnalysis`, `catalog`); the plain name keeps working once the kind is registered. Ids of analyzers of the kind stay
 * `"<kind>/<name>"`. For the TypeScript type of the result, declare it on `AnalysisResults` first (declaration merging; see the guide).
 * Registering a kind again replaces its gate (a module that runs twice is safe: HMR, tests); a built-in kind (`onsets`, `beats`, `key`, `loudness`,
 * `tags`) throws `TypeError`, as does an empty `kind` or one with a `/`.
 */
export function defineAnalysisKind<K extends AnalysisKind>(kind: K, gate: KindGate<K>): AnalysisKindHandle<K> {
  const name: string = kind;
  if (typeof name !== "string" || name === "" || name.includes("/"))
    throw new TypeError(`An analysis kind needs a non-empty name without "/", got ${JSON.stringify(name)}.`);
  if (typeof gate !== "function") throw new TypeError(`defineAnalysisKind("${name}"): the gate must be a function.`);
  if (kinds.get(name)?.builtin) throw new TypeError(`"${name}" is a built-in analysis kind; use another name.`);
  return add(name, gate as (raw: unknown, context: GateContext) => unknown, false) as AnalysisKindHandle<K>;
}

/** The name of a kind from its name or handle. Throws `TypeError` when no such kind is registered. @internal */
export function resolveKind<K extends AnalysisKind>(ref: KindRef<K>): K {
  const name: unknown = typeof ref === "object" && ref !== null && handles.has(ref) ? ref.kind : ref;
  if (typeof name !== "string")
    throw new TypeError("Unknown analysis kind: the value is neither a kind name nor a handle returned by defineAnalysisKind.");
  if (!kinds.has(name))
    throw new TypeError(
      `Unknown analysis kind "${name}": register it with defineAnalysisKind first, and use its handle so the registration runs before the use.`,
    );
  return name as K;
}

/** Runs the gate of `kind` over `raw`. @internal */
export function runGate(kind: AnalysisKind, raw: unknown, duration: number): unknown {
  return kinds.get(kind)!.gate(raw, duration);
}

/** Whether `kind` is one of the package's own. @internal */
export function isBuiltinKind(kind: string): boolean {
  return kinds.get(kind)?.builtin === true;
}
