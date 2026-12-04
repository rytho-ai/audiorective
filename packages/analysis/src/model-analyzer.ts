/** Shared by the `beat-this` and `skey` entries: the call queue and the mapping of vendored-instance failures to the package's errors. */

import { resamplePCM, type PCMData } from "@audiorective/core";

/** The sample rate both OpenMIRLab models read. */
export const MODEL_SAMPLE_RATE = 22050;

/**
 * Runs tasks one after the other. A rejected task does not stop the ones behind it, so a failed model download can be retried. The
 * vendored instances reject overlapping `analyze`/`dispose` calls, so every call to them goes through here.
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
 * What a failed model call rejects with: the signal's reason when it was aborted, otherwise what `wrap` builds (an `AnalysisRequestError`) from a
 * message and the HTTP `status` when the model server answered with one. The vendored entries report a failed download as `HTTP <status>`.
 */
export function modelFailure(
  label: string,
  signal: AbortSignal | undefined,
  error: unknown,
  wrap: (message: string, status: number | undefined) => unknown,
): unknown {
  if (signal?.aborted) return signal.reason;
  const message = error instanceof Error ? error.message : String(error);
  const status = /\bHTTP (\d{3})\b/.exec(message)?.[1];
  return status
    ? wrap(`${label} model server answered HTTP ${status}.`, Number(status))
    : wrap(`${label} model request failed: ${message}`, undefined);
}

/** The mono signal at the model rate: the mean of the channels, resampled with core's Kaiser-windowed sinc. */
export function modelSignal(audio: PCMData): Float32Array {
  const { channels, sampleRate } = audio;
  const frames = channels[0]?.length ?? 0;
  let mono: Float32Array;
  if (channels.length === 1) mono = channels[0];
  else {
    mono = new Float32Array(frames);
    for (const channel of channels) for (let i = 0; i < frames; i++) mono[i] += channel[i];
    for (let i = 0; i < frames; i++) mono[i] /= channels.length;
  }
  return sampleRate === MODEL_SAMPLE_RATE ? mono : resamplePCM({ channels: [mono], sampleRate }, MODEL_SAMPLE_RATE).channels[0];
}

/** `fetch` resolved at call time, so a later stub of the global one is honored the way the former loaders did. */
export const lateFetch: typeof fetch = (input, init) => fetch(input, init);
