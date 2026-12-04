/** Shared by the Beat This! and S-KEY adapters: the mapping of vendored-instance failures to the package's errors. */

/** The sample rate both OpenMIRLab models read. */
export const MODEL_SAMPLE_RATE = 22050;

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

/** `fetch` resolved at call time, so a later stub of the global one is honored the way the former loaders did. */
export const lateFetch: typeof fetch = (input, init) => fetch(input, init);
