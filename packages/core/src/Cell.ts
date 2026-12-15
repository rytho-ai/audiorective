import { computed, endBatch, setActiveSub, signal, startBatch } from "alien-signals";
import { produce, type Draft } from "immer";
import { guarded } from "./guarded";
import { subscribeTo } from "./subscribe";
import type { ComputedAccessor, SignalAccessor } from "./types";

/** Options for a `Cell`. */
export interface CellOptions<T> {
  /** Throws to refuse a value before it is stored: checked for the initial value and every `.value`, `$(x)` or `update` write, so a refused write leaves the cell unchanged. */
  validate?: (value: T) => void;
}

/** A writable observable value: `.value` reads (tracked) and writes, `subscribe` listens, `update` edits through immer. */
export class Cell<T> {
  /** Raw alien-signals accessor: `$()` reads (tracked), `$(next)` writes. */
  readonly $: SignalAccessor<T>;

  constructor(initial: T, options?: CellOptions<T>) {
    this.$ = guarded(signal(initial), options?.validate);
  }

  /**
   * Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now.
   * Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it
   * can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a
   * subscription made inside an `effect` is not torn down when that effect re-runs.
   */
  readonly subscribe = (listener: (value: T) => void, options?: { immediate?: boolean }): (() => void) =>
    subscribeTo(() => this.$(), listener, options);

  /** Current value; reading inside an effect or computed tracks it. Assigning notifies subscribers when the value changed. */
  get value(): T {
    return this.$();
  }

  set value(v: T) {
    this.$(v);
  }

  /**
   * Changes the value through an immer `recipe` that mutates a draft; the cell gets the new immutable value, and nothing changes
   * when the recipe leaves the draft as is. A recipe may mutate the draft or return a replacement, never both: write
   * `(p) => { Object.assign(p, patch); }` with a block body, because `(p) => Object.assign(p, patch)` returns the draft and immer
   * throws. To replace the whole value, assign `.value` instead.
   */
  update(recipe: (draft: Draft<T>) => void): void {
    this.$(produce(this.$(), recipe));
  }
}

/** Creates a writable `Cell` holding `initial`; `options.validate` refuses values before they are stored. */
export function cell<T>(initial: T, options?: CellOptions<T>): Cell<T> {
  return new Cell(initial, options);
}

/**
 * A tracked view with no way to write: `.value` has no setter and `$` takes no argument.
 * The owner keeps the writable `Cell` private and changes it through its own methods. A writable `Cell` is not assignable where
 * a `ReadonlyCell` is declared, so the owner opts in with `readonlyCell(...)`.
 */
export class ReadonlyCell<T> {
  /** Raw alien-signals accessor: `$()` reads (tracked); it takes no argument. */
  readonly $: ComputedAccessor<T>;
  // Keeps the type nominal: a writable Cell is not assignable where a ReadonlyCell is declared.
  declare private readonly _readonly: true;

  constructor(source: Cell<T> | (() => T)) {
    const read = typeof source === "function" ? source : () => source.$();
    const derived = computed(read);
    this.$ = () => derived();
  }

  /**
   * Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now.
   * Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it
   * can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a
   * subscription made inside an `effect` is not torn down when that effect re-runs.
   */
  readonly subscribe = (listener: (value: T) => void, options?: { immediate?: boolean }): (() => void) =>
    subscribeTo(() => this.$(), listener, options);

  /** Current value; reading inside an effect or computed tracks it. There is no setter. */
  get value(): T {
    return this.$();
  }
}

/** Read-only view of a `Cell`, or, given a function, of a value derived from other cells and params. Readers re-run only when the viewed value changes. */
export function readonlyCell<T>(source: Cell<T> | (() => T)): ReadonlyCell<T> {
  return new ReadonlyCell(source);
}

/** Run `fn` without subscribing the surrounding effect/computed to anything it reads. Use it for an owner's internal reads, so calling its methods inside an effect does not subscribe that effect to the owner's state. */
export function untracked<T>(fn: () => T): T {
  const previous = setActiveSub(undefined);
  try {
    return fn();
  } finally {
    setActiveSub(previous);
  }
}

/** Apply several writes as one change: effects run once, after `fn`, and never observe a state in between. Use it in an owner method that updates more than one cell. */
export function batch<T>(fn: () => T): T {
  startBatch();
  try {
    return fn();
  } finally {
    endBatch();
  }
}
