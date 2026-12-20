/** App extensions of a Project: typed data saved in the song file, and named operations an app or agent can list and call.
 * Reads: core cells. Pure: no DOM or AudioContext, so Node tools and agents use it too.
 */
import type { Project } from "./model";

/** A JSON value, as extension data is stored. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | {
      /** JSON object members; values cannot contain undefined, functions or non-JSON objects. */
      readonly [key: string]: JsonValue;
    };

/**
 * App data that belongs to the song: `const chain = defineExtension({ id: "groovebox.chain", defaultValue: () => [] as number[] })`, then `project.extension(chain)`.
 * It is saved inside the `.dawproject` file (other DAWs ignore it) and kept intact by apps that do not define it.
 */
export interface ExtensionDefinition<T> {
  /** Unique name, such as "groovebox.chain" (letters, digits, dots, dashes); it names the data's folder in the file. */
  readonly id: string;
  /** Format version saved with the data; raise it when the shape changes and migrate in `validate`. Default 1. */
  readonly version: number;
  /** The value of a song that has no data for this extension yet. */
  defaultValue(): T;
  /** Check data read from a file and return it as `T` (migrating from `version` when older); throw to fall back to `defaultValue()`, while the rejected data stays in the file until the app changes it. Default: accept it as is. */
  validate?(data: unknown, version: number): T;
  /**
   * An optional view of the data for AI agents: plain JSON (same rules as the data) that says what the data means ("pattern A sits at bars 1, 3, 5"), in the app's own words and IDs the agent can use with the Project's clip operations.
   * `read_project` shows it as `extensions`; without it the data is never shown, so raw data does not reach an agent unless the app chooses to. `project.extensionSummaries()` returns `[{ id, summary }]` for each extension that defines one and that this song has opened with `project.extension(definition)` (open each at startup).
   * Keep it small: it is read on every `read_project`. It is not part of `overview()`, which describes the music only. A summary that is not JSON throws.
   */
  summary?(data: T): unknown;
}

/** Define app data that belongs to a song. Read and change it with `project.extension(definition)`. Opening a file restores the extension's data. */
export function defineExtension<T>(definition: {
  id: string;
  version?: number;
  defaultValue: () => T;
  validate?: (data: unknown, version: number) => T;
  summary?: (data: T) => unknown;
}): ExtensionDefinition<T> {
  if (typeof definition?.id !== "string" || !EXTENSION_ID.test(definition.id))
    throw new RangeError('Extension id must be letters, digits, dots and dashes, such as "groovebox.chain".');
  const version = definition.version ?? 1;
  if (!Number.isInteger(version) || version < 1) throw new RangeError("Extension version must be a positive integer.");
  if (typeof definition.defaultValue !== "function") throw new TypeError("Extension needs a defaultValue function.");
  if (definition.summary !== undefined && typeof definition.summary !== "function") throw new TypeError("Extension summary must be a function.");
  return Object.freeze({
    id: definition.id,
    version,
    defaultValue: definition.defaultValue,
    validate: definition.validate,
    summary: definition.summary,
  });
}

export const EXTENSION_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;

/**
 * A song's data for one extension: read `value` (tracked) or `subscribe`; change it with `set` or `update`, which make a song change like any Project method.
 * Inside `project.edit(label, () => …)` the change joins that Undo step; on its own it changes the song version without an Undo step. `subscribe` reports every change including undo, redo and opening a file.
 * Values are frozen JSON (no functions, dates, `undefined`, holes or non-finite numbers). Data saved by a newer `version` of the extension reads as `defaultValue()`, and `set` refuses to overwrite it, so an older app cannot damage it.
 */
export interface ProjectExtension<T> {
  /** Definition that supplies this extension storage ID, format version and validation rules. */
  readonly definition: ExtensionDefinition<T>;
  /** The data now (tracked by an effect). */
  readonly value: T;
  /** Call `listener` with the data whenever it changes, including after undo, redo and opening; returns the unsubscribe function. */
  subscribe(
    listener: (value: T) => void,
    options?: {
      /** Calls the listener with the current value on registration when true; default false. */
      immediate?: boolean;
    },
  ): () => void;
  /** Replace the data. It must be JSON (no functions, dates or undefined); it is stored as a frozen copy. Data equal to the current value is no change. Throws when the file holds data from a newer version of this extension. */
  set(value: T): void;
  /** Change a mutable copy of the data in place, or return the new value: `chain.update((scenes) => { scenes.push(2); })`, `count.update((n) => n + 1)`. Data left equal is no change. */
  update(recipe: (draft: Mutable<T>) => T | Mutable<T> | void): void;
}

/** A deep mutable view of JSON data, for `update` recipes. */
export type Mutable<T> = T extends readonly (infer U)[] ? Mutable<U>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;

/** The JSON Schema subset an operation's `input` uses; the same shape AI tool calls take. */
export type JsonSchema = Readonly<{
  /** Expected JSON value type; omitted to apply only the other supplied constraints. */
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  /** Explanation for callers and tool schemas; omitted when no description is needed. */
  description?: string;
  /** Schemas by object property name; omitted to skip property-specific checks. */
  properties?: Readonly<Record<string, JsonSchema>>;
  /** An object with `properties` accepts only those names; `true` lets other names through. Default: unknown names are rejected. */
  additionalProperties?: boolean;
  /** Object property names that must be present; omitted when none are required. */
  required?: readonly string[];
  /** Schema checked against every array entry; omitted to allow arbitrary entries. */
  items?: JsonSchema;
  /** Allowed JSON values compared by serialization; omitted for no enumeration constraint. */
  enum?: readonly JsonValue[];
  /** Inclusive numeric lower bound in the argument units; omitted for no lower bound. */
  minimum?: number;
  /** Inclusive numeric upper bound in the argument units; omitted for no upper bound. */
  maximum?: number;
}>;

/**
 * A named edit an app adds to its songs: `project.operations.register(removeGap)`, then `project.operations.call("podcast.remove-gap", { start: 10, end: 20 })`.
 * `run` edits the song with Project methods; each call is one Undo step labelled `label` (default `description`), and if `run` throws, nothing changes.
 * With `readOnly: true` it is a query instead: it returns its result, makes no Undo step and cannot change the song.
 * `run` must be synchronous: a read-only `run` that returns a Promise makes `call` throw `Operation "…" must be synchronous.`, and nothing after its first `await` is guarded. Its result should be JSON when an agent calls it.
 * Called inside `project.edit`, it joins that step, and `run` may itself use `project.edit` and `project.applyEdits`: inside an open edit both join its Undo step (`applyEdits` still rehearses first and changes nothing when it rejects, and its receipt then lists no clips).
 * Operations belong to one Project object: register them again on a Project opened from a file. A read-only operation is reported by `list()` as `readOnly`; any Project method that changes the song inside its `run` (including `set` on an extension and `project.edit`) throws and changes nothing,
 * and a note edit made directly on `clip.midi` (`edit` or `setNotes`) throws before it changes anything, so use a normal operation for writes. (A `MidiClip` from the midi package takes a write guard with `setWriteGuard`; the Project installs one on its clips while a query runs.)
 */
export interface ProjectOperation<Args extends object = Readonly<Record<string, unknown>>, Result = unknown> {
  /** Unique name callers use, such as "podcast.remove-gap". */
  readonly name: string;
  /** One sentence saying what it does, for a menu or an AI assistant. */
  readonly description: string;
  /** The arguments as a JSON Schema object; `call` checks types, required names, number ranges and unknown field names before `run`. */
  readonly input: JsonSchema & { readonly type: "object" };
  /** The Undo label. Default `description`. */
  readonly label?: string;
  /** One valid `args` object. A call whose arguments fail the check (or that `run` refuses with a RangeError) answers with it appended to the message, so a caller can correct itself. */
  readonly example?: Readonly<Record<string, unknown>>;
  /** `true` for a query: `call` runs it without an Undo step, `run` may only read, and a call that changes the song throws. Default `false`. */
  readonly readOnly?: boolean;
  /** Synchronously reads or edits the project with validated arguments; throws to roll back an editing operation. */
  run(project: Project, args: Args): Result;
}

/** Define a named operation; register it on a song with `project.operations.register(operation)`. */
export function defineOperation<Args extends object, Result>(operation: ProjectOperation<Args, Result>): ProjectOperation<Args, Result> {
  if (typeof operation?.name !== "string" || !operation.name.trim()) throw new RangeError("Operation needs a name.");
  if (typeof operation.description !== "string" || !operation.description.trim())
    throw new RangeError(`Operation "${operation.name}" needs a description.`);
  if (operation.input?.type !== "object") throw new RangeError(`Operation "${operation.name}" input must be a JSON Schema with type "object".`);
  if (typeof operation.run !== "function") throw new TypeError(`Operation "${operation.name}" needs a run function.`);
  return Object.freeze({ ...operation });
}

/** What `project.operations.list()` reports for each operation. */
export type OperationInfo = Readonly<{
  name: string;
  /** Plain-language purpose shown to callers and agents. */
  description: string;
  /** JSON Schema used to validate arguments before the operation runs. */
  input: JsonSchema;
  /** One valid `args` object, when the operation gives one. */
  example?: Readonly<Record<string, unknown>>;
  /** True for a query that cannot change the project or create an Undo step. */
  readOnly: boolean;
}>;

/** What `project.extensionSummaries()` reports: the agent-facing view of one extension's data. */
export type ExtensionSummary = Readonly<{
  id: string;
  /** JSON view returned by the registered extension summary function for agents. */
  summary: JsonValue;
}>;

/** The operations registered on one song. */
export interface ProjectOperations {
  /** Add an operation; returns a function that removes it. A name already registered throws. */
  register(operation: ProjectOperation<never, unknown>): () => void;
  /** Every registered operation's name, description, input schema and whether it is read-only. */
  list(): readonly OperationInfo[];
  /** Check `args` against the operation's input, run it as one Undo step and return its result; a read-only operation makes no Undo step. Unknown names and invalid arguments throw. `options.author` names who ran it, as `project.edit` does. */
  call<Result = unknown>(
    name: string,
    args?: object,
    options?: Readonly<{
      /** Who ran it. */
      author?: string;
    }>,
  ): Result;
}

/** Throws a RangeError naming the first argument that does not match `schema`, or the first field an object with `properties` does not list. */
export function checkArguments(operation: string, schema: JsonSchema, value: unknown, path = "args"): void {
  const fail = (why: string) => {
    throw new RangeError(`Operation "${operation}": ${path} ${why}.`);
  };
  if (schema.enum && !schema.enum.some((option) => JSON.stringify(option) === JSON.stringify(value)))
    fail(`must be one of ${JSON.stringify(schema.enum)}`);
  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) fail("must be an object");
      const record = value as Record<string, unknown>;
      const own = (name: string) => (Object.hasOwn(record, name) ? record[name] : undefined);
      for (const name of schema.required ?? []) if (own(name) === undefined) fail(`needs "${name}"`);
      if (schema.properties && schema.additionalProperties !== true) {
        const allowed = Object.keys(schema.properties);
        const unknown = Object.keys(record).find((name) => !allowed.includes(name));
        if (unknown !== undefined) fail(`has unknown field "${unknown}"; allowed: ${allowed.join(", ") || "none"}`);
      }
      for (const [name, child] of Object.entries(schema.properties ?? {}))
        if (own(name) !== undefined) checkArguments(operation, child, own(name), `${path}.${name}`);
      return;
    }
    case "array":
      if (!Array.isArray(value)) fail("must be an array");
      if (schema.items) (value as unknown[]).forEach((item, index) => checkArguments(operation, schema.items!, item, `${path}[${index}]`));
      return;
    case "string":
      if (typeof value !== "string") fail("must be a string");
      return;
    case "boolean":
      if (typeof value !== "boolean") fail("must be a boolean");
      return;
    case "null":
      if (value !== null) fail("must be null");
      return;
    case "number":
    case "integer":
      if (typeof value !== "number" || !Number.isFinite(value)) fail("must be a finite number");
      if (schema.type === "integer" && !Number.isInteger(value)) fail("must be an integer");
      if (schema.minimum !== undefined && (value as number) < schema.minimum) fail(`must be at least ${schema.minimum}`);
      if (schema.maximum !== undefined && (value as number) > schema.maximum) fail(`must be at most ${schema.maximum}`);
      return;
  }
}

/** `checkArguments` for a registered operation: a failure names the operation's `example` when it has one. */
export function checkOperationArguments(
  operation: { name: string; input: JsonSchema; example?: Readonly<Record<string, unknown>> },
  value: unknown,
): void {
  try {
    checkArguments(operation.name, operation.input, value);
  } catch (error) {
    if (error instanceof RangeError && operation.example !== undefined) error.message += ` Example args: ${JSON.stringify(operation.example)}`;
    throw error;
  }
}

/** A frozen deep copy of JSON data; throws for anything JSON cannot hold. */
export function freezeJson(value: unknown, where: string): JsonValue {
  const visit = (item: unknown): JsonValue => {
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new TypeError(`${where} must be JSON: numbers must be finite.`);
      return item;
    }
    // Array.from visits holes as undefined, so a sparse array is rejected instead of keeping a hole.
    if (Array.isArray(item)) return Object.freeze(Array.from(item, visit));
    if (typeof item === "object" && Object.getPrototypeOf(item) === Object.prototype)
      return Object.freeze(Object.fromEntries(Object.entries(item as object).map(([key, child]) => [key, visit(child)])));
    throw new TypeError(`${where} must be JSON: plain objects, arrays, strings, finite numbers, booleans and null.`);
  };
  return visit(value);
}

/** A mutable deep copy of frozen JSON, for an `update` recipe. */
export function thawJson<T>(value: T): T {
  return value === null || typeof value !== "object" ? value : (JSON.parse(JSON.stringify(value)) as T);
}
