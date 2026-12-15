import { signal, effect as alienEffect, getActiveSub, setActiveSub } from "alien-signals";
import { guarded } from "./guarded";
import { subscribeTo } from "./subscribe";
import { assertScale, formatParamValue, fromNormalized, hasFiniteRange, toNormalized } from "./range";
import type { ParamScale } from "./range";
import type { ParamOptions, SignalAccessor } from "./types";

/** What kind of control a param wants: `"number"`, `"choice"` (has `choices`), `"toggle"` (boolean) or `"other"` (strings and structured values with no list). */
export type ParamKind = "number" | "choice" | "toggle" | "other";

/** The result of `Param.check`: the value as it would be stored, or why it would be refused. */
export type ParamCheck<T> =
  | {
      /** The write would be accepted. */
      readonly ok: true;
      /** The value as it would be stored. */
      readonly value: T;
    }
  | {
      /** The write would be refused. */
      readonly ok: false;
      /** Why, in words an agent or a user can act on. */
      readonly message: string;
    };

const show = (value: unknown) => (typeof value === "string" ? JSON.stringify(value) : String(value));
const typeOf = (value: unknown) => (value === null ? "null" : typeof value);

const listChoices = (choices: readonly unknown[]) => choices.map((choice) => String(choice)).join(", ");

/** Composes the choices check in front of the user's `validate`; both refuse by throwing. */
function withChoices<T>(choices: readonly T[] | undefined, validate: ((value: T) => void) | undefined): ((value: T) => void) | undefined {
  if (!choices) return validate;
  return (value) => {
    if (!choices.includes(value)) throw new RangeError(`${JSON.stringify(value)} is not one of the choices: ${listChoices(choices)}.`);
    validate?.(value);
  };
}

/**
 * A reactive value with the same `.value` shape as a native `AudioParam`. `min`, `max`, `step`, `label`, `unit`, `scale` and `display` are
 * metadata for UIs and agents; `position`, `format()` and `check()` read them so every control maps the value the same way.
 */
export class Param<T> {
  /** Raw alien-signals accessor: `$()` reads (tracked), `$(next)` writes. */
  readonly $: SignalAccessor<T>;
  /** Display name for a UI control; undefined when not given. */
  readonly label?: string;
  /** Lower bound for a UI control, in the param's own unit. Not enforced: a write below it is stored as is. */
  readonly min?: number;
  /** Upper bound for a UI control, in the param's own unit. Not enforced: a write above it is stored as is. */
  readonly max?: number;
  /** Increment for a UI control, in the param's own unit; undefined means continuous. */
  readonly step?: number;
  /** The only values this param accepts, as given in `ParamOptions.choices` (frozen); undefined when any value is allowed. Writes outside it throw `RangeError`. */
  readonly choices?: readonly T[];
  /** Free-text unit of the value (`"Hz"`, `"s"`, `"dB"`, or a DAW word such as `"hertz"`); undefined when none was given. `format()` understands both spellings. */
  readonly unit?: string;
  /** How a control travels from `min` to `max`: `"linear"` (default) or `"log"`. Used by `position`. */
  readonly scale: ParamScale;
  /** The `default` option; `reset()` writes it back. A `bind.get` seed does not change it. */
  readonly defaultValue: T;
  /** Formats a value for display (for example `v => `${v} dB``); undefined means show the raw value. */
  readonly display?: (value: T) => string;
  private _stopEffect?: () => void;
  private readonly _validate?: (value: T) => void;

  /**
   * Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now.
   * Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it
   * can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a
   * subscription made inside an `effect` is not torn down when that effect re-runs.
   */
  readonly subscribe = (listener: (value: T) => void, options?: { immediate?: boolean }): (() => void) =>
    subscribeTo(() => this.$(), listener, options);

  constructor(options: ParamOptions<T>) {
    // `bind.get` seeds the value from the external state; `default` covers a getter that yields undefined.
    const initial = options.bind?.get?.();
    const choices = options.choices === undefined ? undefined : Object.freeze([...options.choices]);
    if (choices) {
      if (choices.length === 0) throw new RangeError("Param choices must not be empty.");
      if (!choices.includes(options.default))
        throw new RangeError(`Param default ${JSON.stringify(options.default)} is not one of its choices: ${listChoices(choices)}.`);
    }
    assertScale(options.scale, options.min);
    const validate = withChoices(choices, options.validate);
    this._validate = validate;
    this.$ = guarded(signal(initial === undefined ? options.default : initial), validate);
    this.defaultValue = options.default;
    this.unit = options.unit;
    this.scale = options.scale ?? "linear";
    this.choices = choices;
    this.label = options.label;
    this.min = options.min;
    this.max = options.max;
    this.step = options.step;
    this.display = options.display;
    if (options.bind?.set) {
      const setter = options.bind.set;
      // Detach from any running effect: a Param built inside a caller's effect must not
      // become its child, or the caller's next run would dispose this bind effect.
      const prev = getActiveSub();
      setActiveSub(undefined);
      try {
        this._stopEffect = alienEffect(() => {
          setter(this.value);
        });
      } finally {
        setActiveSub(prev);
      }
    }
  }

  /** Current value; reading inside an effect or computed tracks it. Assigning notifies subscribers and runs the `bind` setter. */
  get value(): T {
    return this.$();
  }

  set value(newValue: T) {
    this.$(newValue);
  }

  /** What a control for this param is: from `choices`, a boolean `default`, or a number `default`. */
  get kind(): ParamKind {
    if (this.choices) return "choice";
    if (typeof this.defaultValue === "boolean") return "toggle";
    return typeof this.defaultValue === "number" ? "number" : "other";
  }

  /**
   * Where the value sits from 0 (`min`) to 1 (`max`) through `scale` and, on write, `step`. Readable (tracked, so an effect or
   * `useSyncExternalStore` follows it) and writable: a write is clamped to 0..1 and stores `fromNormalized(...)` through the normal write
   * path, so `validate` and `bind` apply. Only a numeric param with a finite `min` below `max` has one: for any other, reading gives
   * `NaN` and writing throws a `RangeError`. A value outside the range reads as 0 or 1 (writes still do not enforce `min`/`max`).
   */
  get position(): number {
    const value = this.$() as unknown;
    const { min, max } = this;
    if (typeof value !== "number" || min === undefined || max === undefined || !hasFiniteRange(min, max)) return NaN;
    return toNormalized({ min, max, scale: this.scale }, value);
  }

  set position(t: number) {
    const { min, max } = this;
    if (typeof this.defaultValue !== "number" || min === undefined || max === undefined || !hasFiniteRange(min, max))
      throw new RangeError(`Param position needs a numeric param with a finite min below max; this one has min ${this.min}, max ${this.max}.`);
    if (typeof t !== "number" || !Number.isFinite(t)) throw new RangeError(`Param position must be a finite number between 0 and 1; got ${show(t)}.`);
    this.$(fromNormalized({ min, max, scale: this.scale, step: this.step }, t) as T);
  }

  /**
   * `value` (the current one when omitted) as text: the `display` result if the param has one, `"on"`/`"off"` for a toggle, the text of a
   * choice, otherwise the number with its unit and three significant digits ("1.2 kHz", "250 ms", "-6 dB").
   */
  format(value: T = this.$()): string {
    if (this.display) return this.display(value);
    if (typeof value === "number") return formatParamValue(value, this.unit);
    if (typeof value === "boolean") return value ? "on" : "off";
    return String(value);
  }

  /** Writes `defaultValue` back, through the normal write path. */
  reset(): void {
    this.$(this.defaultValue);
  }

  /**
   * Asks whether `value` could be written, without writing. For an untrusted writer (a UI field, an MCP call): it returns
   * `{ ok: true, value }` or `{ ok: false, message }`. It reports what a write refuses (`choices`, `validate`) and also what a write allows:
   * a wrong type, a number that is not finite, and a number outside `min`..`max` (inclusive; an absent bound is open). Nothing is clamped.
   */
  check(value: unknown): ParamCheck<T> {
    const refused = (message: string): ParamCheck<T> => ({ ok: false, message });
    if (this.choices) {
      if (!this.choices.includes(value as T)) return refused(`${show(value)} is not one of the choices: ${this.choices.map(show).join(", ")}.`);
    } else {
      const expected = typeOf(this.$());
      if (typeOf(value) !== expected) return refused(`expected a ${expected}, got ${typeOf(value)}.`);
      if (typeof value === "number") {
        const { min, max } = this;
        const bounds =
          min !== undefined && max !== undefined
            ? `${min} to ${max} (inclusive)`
            : min !== undefined
              ? `at least ${min}`
              : max !== undefined
                ? `at most ${max}`
                : "any finite number";
        if (!Number.isFinite(value)) return refused(`${show(value)} is not a finite number; allowed: ${bounds}.`);
        if ((min !== undefined && value < min) || (max !== undefined && value > max))
          return refused(`${show(value)} is outside ${bounds}; nothing is clamped.`);
      }
    }
    try {
      this._validate?.(value as T);
    } catch (error) {
      return refused(error instanceof Error ? error.message : String(error));
    }
    return { ok: true, value: value as T };
  }

  /** Stops the bind effect, if any. Safe to call twice. */
  dispose(): void {
    this._stopEffect?.();
    this._stopEffect = undefined;
  }

  /** Same as `dispose()`, so a param works with `using`. */
  [Symbol.dispose](): void {
    this.dispose();
  }
}
