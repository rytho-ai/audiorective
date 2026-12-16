/**
 * Thrown by the `AudioEngine` constructor, and so by `createEngine`, when no `AudioContext` constructor exists and no context was
 * supplied, in place of a bare `ReferenceError: AudioContext is not defined`; the message names the fix. With no `window` (a server
 * or build-time render), render the audio subtree client-only so its modules never run on the server. With a `window` but no Web
 * Audio (jsdom, for instance), pass a context explicitly or run in a browser.
 */
export class EngineEnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineEnvironmentError";
  }
}

/**
 * Thrown by `AudioEngine.getPathLatency(proc)` when `proc` is not part of the current solve of any `defineGraph` (its own or the engine's) or of the `connect` graph: it was built but never wired in, dropped from the edge list, had its graph disposed, or is wired only to an `AudioParam`. It names the processor.
 * It is a loud failure in place of a silent `0`; wire the processor with `defineGraph` or `processor.connect(...)`, not a raw node `.connect()`.
 */
export class LatencyUnknownError extends Error {
  constructor(processorName: string) {
    super(
      `${processorName}'s path latency is unknown: it hasn't appeared in a defineGraph or a connect edge. ` +
        `Place it in a defineGraph — either its own processor's or the engine's — or connect it with processor.connect(...) to make its path latency known.`,
    );
    this.name = "LatencyUnknownError";
  }
}

/** Internal — not exported from the package index. */
export function assertAudioContextAvailable(): void {
  if (typeof AudioContext !== "undefined") return;
  throw new EngineEnvironmentError(
    typeof window === "undefined"
      ? "createEngine() is client-only: this environment has no AudioContext (a server or build-time render). " +
        "audiorective does not run under SSR — render the audio subtree client-only " +
        "(next/dynamic with ssr: false, Astro client:only) so its modules are never evaluated on the server. " +
        "See the docs guide on server-rendered frameworks."
      : "createEngine() found no AudioContext constructor in this environment (a DOM without Web Audio, e.g. jsdom). " +
        "Pass a context explicitly — createEngine(setup, { context }) — or run in a browser.",
  );
}
