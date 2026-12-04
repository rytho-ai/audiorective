/** Shared by the model-backed analyzers and the public `/dsp` entry: the serial call queue and the load-once holder. */

/**
 * Runs tasks one after the other. A rejected task does not stop the ones behind it, so a failed model download can be retried. A model
 * session must not run two calls at once, so every call to one goes through here.
 */
export function serialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
}

/**
 * Loads a value once, on first use, and keeps it. `get()` calls that arrive while the load runs share it. A failed load is not kept, so the
 * next `get()` loads again. `reset()` forgets the value and passes it to `release` (waiting for a load that is still running), so a later
 * `get()` loads a fresh one.
 */
export function lazy<T>(load: () => Promise<T>, release?: (value: T) => void | Promise<void>): { get(): Promise<T>; reset(): Promise<void> } {
  let current: Promise<T> | undefined;
  return {
    get() {
      if (!current) {
        const attempt = load();
        current = attempt;
        attempt.catch(() => {
          if (current === attempt) current = undefined;
        });
      }
      return current;
    },
    async reset() {
      const held = current;
      current = undefined;
      if (!held || !release) return;
      let value: T;
      try {
        value = await held;
      } catch {
        return;
      }
      await release(value);
    },
  };
}
