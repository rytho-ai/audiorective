import type { ParamSpec } from "./range";

export interface ParamBind<T> {
  /**
   * Optional property reader. It is read once, at construction, to seed the param (`default` applies when it returns `undefined`);
   * later changes to the external state are not polled. Omit it when writes alone keep the binding in sync.
   */
  get?: () => T;
  /** Optional property writer invoked on reactive changes; receives the unformatted value. */
  set?: (value: T) => void;
}

/** A native `AudioParam` whose unit differs from the param's own (dB to linear gain, a knob taper to hertz): `map` takes the param's value to the native one and `unmap` takes it back. */
export interface MappedAudioParam {
  /** The native automation target; it keeps its own unit. */
  param: AudioParam;
  /** Param value to the native `AudioParam` unit, for every write and every scheduled value. Must be pure and finite for the param's range. */
  map: (value: number) => number;
  /** Native `AudioParam` value back to the param's value, for the read-back of a running automation and for `read()`; should invert `map`. */
  unmap: (native: number) => number;
}

export interface ParamOptions<T> extends Partial<Pick<ParamSpec, "label" | "min" | "max" | "step" | "unit" | "scale">> {
  /** Initial unformatted value; numeric values use the parameter's native units. */
  default: T;
  /** Optional property binding; omission keeps the parameter as pure reactive state. */
  bind?: ParamBind<T>;
  /** Optional value formatter for presentation; does not change the stored value. */
  display?: (value: T) => string;
  /** Throws to refuse a value before it is stored: checked for the initial value and every `.value` or `$(x)` write, so a refused write leaves the param and its `bind` target unchanged. */
  validate?: (value: T) => void;
  /**
   * The only values a non-numeric param accepts (for example waveform names). Unlike `min` and `max`, which are UI metadata, this is enforced:
   * a write outside the list throws a `RangeError` naming the choices, exactly like a failed `validate`, and `validate` still runs for listed
   * values. Must be non-empty and include `default`; the list is copied and frozen. Do not combine it with `min`/`max`, which are
   * never enforced: a native `AudioParam` clamps on its own, so refusing there would change what `bind` targets do.
   */
  choices?: readonly T[];
}

/**
 * alien-signals 3.x signal accessor — callable to read, callable with arg to write.
 */
export type SignalAccessor<T> = {
  (): T;
  (value: T): void;
};

/**
 * alien-signals 3.x computed — callable to read.
 */
export type ComputedAccessor<T> = () => T;

/**
 * Shared interface for any reactive container that can be read and tracked.
 * Param<T>, Cell<T> and ReadonlyCell<T> satisfy this, and React's `useValue` accepts any of them.
 */
export interface Readable<T> {
  // NoInfer: T comes from `value`. A writable `$` is overloaded, and inferring from it would pick its setter signature.
  /** Tracked accessor for framework integration; reads the same value as `.value`. */
  readonly $: ComputedAccessor<NoInfer<T>>;
  /** Current tracked state; read-only through this interface. */
  readonly value: T;
  /**
   * Calls `listener(value)` after each change and returns a function that unsubscribes; `immediate: true` also calls it once now.
   * Several writes in one `batch` call it once, and a write that leaves the value unchanged does not call it. It is bound, so it
   * can be passed on directly (`useSyncExternalStore(x.subscribe, () => x.value)`). The listener runs untracked, and a
   * subscription made inside an `effect` is not torn down when that effect re-runs.
   */
  subscribe(
    listener: (value: T) => void,
    options?: {
      /** Notify once during subscription; defaults to false. */
      immediate?: boolean;
    },
  ): () => void;
}
