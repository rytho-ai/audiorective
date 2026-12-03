import { cell, readonlyCell } from "@audiorective/core";
import type { TimeStretch } from "@audiorective/effects/time-stretch";

export interface StretchEngine {
  /** Display name: "Signalsmith" for the built-in engine, the .wasm file name for a Rubber Band the person supplied. */
  name: string;
  kind: "signalsmith" | "rubberband";
  processor: TimeStretch;
}

/**
 * The session's pitch-preserving stretch engine, shared by the wave tab and the arrangement's Alt-stretch. The default is
 * Signalsmith (MIT, no file to host: `TimeStretch.load()`), loaded lazily on first use. Optionally the person supplies their own
 * Rubber Band 3.3 ABI .wasm (the library ships the wrapper, not the GPL binary); it then replaces the default until cleared.
 */
const source = cell<StretchEngine | undefined>(undefined);
const failure = cell<string | undefined>(undefined);
let defaultEngine: Promise<StretchEngine> | undefined;
let generation = 0;

function loadDefault(): Promise<StretchEngine> {
  defaultEngine ??= import("@audiorective/effects/time-stretch")
    .then(({ TimeStretch }) => TimeStretch.load())
    .then((processor): StretchEngine => ({ name: "Signalsmith", kind: "signalsmith", processor }))
    .catch((e) => {
      defaultEngine = undefined; // a later use retries
      failure.value = String(e instanceof Error ? e.message : e);
      throw e;
    });
  return defaultEngine;
}

export const stretchEngine = {
  /** The engine in use; undefined while the default is still loading (or failed: see `error`). */
  active: readonlyCell(source),
  error: readonlyCell(failure),
  /** Resolves with the engine in use, loading the default Signalsmith engine on first call. */
  async ready(): Promise<StretchEngine> {
    const current = source.value;
    if (current) return current;
    const mine = generation;
    const engine = await loadDefault();
    // a Rubber Band loaded meanwhile wins
    if (mine === generation && !source.value) source.value = engine;
    return source.value ?? engine;
  },
  /** Use a Rubber Band 3.3 ABI .wasm the person supplies instead of the default engine. */
  async loadRubberBand(file: File): Promise<void> {
    const mine = ++generation;
    const { TimeStretch } = await import("@audiorective/effects/time-stretch");
    const url = URL.createObjectURL(file);
    let processor: TimeStretch;
    try {
      processor = await TimeStretch.load({ wasmUrl: url });
    } finally {
      URL.revokeObjectURL(url);
    }
    if (mine !== generation) return processor.dispose();
    const previous = source.value;
    source.value = { name: file.name, kind: "rubberband", processor };
    failure.value = undefined;
    if (previous?.kind === "rubberband") previous.processor.dispose();
  },
  /** Drop a supplied Rubber Band and go back to Signalsmith. */
  async useDefault(): Promise<void> {
    ++generation;
    const previous = source.value;
    source.value = undefined;
    if (previous?.kind === "rubberband") previous.processor.dispose();
    await this.ready();
  },
};
