import { useCallback, useMemo, useSyncExternalStore } from "react";
import { effect as alienEffect } from "alien-signals";
import { type Readable, type ComputedAccessor } from "@audiorective/core";

// A bare accessor has no `subscribe`; this gives it the same contract.
function subscribeAccessor<T>(read: ComputedAccessor<T>) {
  return (onChange: () => void): (() => void) => {
    let first = true;
    return alienEffect(() => {
      read();
      if (first) first = false;
      else onChange();
    });
  };
}

/**
 * Subscribes a component to a reactive source and returns its current value, re-rendering when it changes. The source is a
 * `Readable<T>` (a `Param`, `SchedulableParam` or `Cell`), a `ComputedAccessor<T>` (a `computed` or a processor's `this.computed(...)`),
 * or any function that reads signals, such as a tracked getter on a headless class like a `StepSequencer` step.
 *
 * The result is a read-only snapshot. To write, set the source directly (`param.value = x`, `cell.update(...)`); a computed has no setter.
 * A `Readable` is subscribed through its own `subscribe` with `useSyncExternalStore`, so a function source must keep a stable identity
 * (`useCallback`, or one per child component). An inline arrow resubscribes on every render, and one that returns a new array or object
 * on each call re-renders in a loop. Read one primitive per call.
 */
export function useValue<T>(source: Readable<T>): T;
/** Same as the `Readable<T>` overload, for a `ComputedAccessor<T>` or a function that reads signals. */
export function useValue<T>(source: ComputedAccessor<T>): T;
export function useValue<T>(source: Readable<T> | ComputedAccessor<T>): T {
  const subscribe = useMemo(() => (typeof source === "function" ? subscribeAccessor(source) : source.subscribe), [source]);
  const getSnapshot = useCallback(() => (typeof source === "function" ? source() : source.value), [source]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
