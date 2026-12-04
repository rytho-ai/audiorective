import {
  AnalysisRequestError,
  AnalysisResultError,
  type AnalysisKind,
  type AnalysisResults,
  type AnalyzeOptions,
  type DescribedAnalyzer,
  type PCMData,
} from "./socket";

/**
 * Wraps `analyzer` so every call uses default call options, in the same `DescribedAnalyzer` shape (`info` and `dispose()` are the analyzer's own; `native`
 * and `analyzeWithNative` get the same options as a plain call). Pass an object of defaults (`{ onProgress }`, `{ signal }`): the options of a call win
 * field by field. Pass a function to combine them yourself: it gets the call's options (`{}` when the call gave none) and returns the ones to use.
 *
 * ```ts
 * const logged = withOptions(analyzer, { onProgress: (fraction, stage) => console.log(stage, fraction) });
 * ```
 */
export function withOptions<K extends AnalysisKind, Native>(
  analyzer: DescribedAnalyzer<K, Native>,
  defaultsOrAdjust: AnalyzeOptions | ((options: AnalyzeOptions) => AnalyzeOptions),
): DescribedAnalyzer<K, Native> {
  const adjust =
    typeof defaultsOrAdjust === "function"
      ? (options?: AnalyzeOptions) => defaultsOrAdjust(options ?? {})
      : (options?: AnalyzeOptions) => ({ ...defaultsOrAdjust, ...options });
  return Object.assign((audio: PCMData, options?: AnalyzeOptions) => analyzer(audio, adjust(options)), {
    info: analyzer.info,
    native: (audio: PCMData, options?: AnalyzeOptions) => analyzer.native(audio, adjust(options)),
    analyzeWithNative: (audio: PCMData, options?: AnalyzeOptions) => analyzer.analyzeWithNative(audio, adjust(options)),
    dispose: () => analyzer.dispose(),
  });
}

/**
 * An analyzer that tries `primary` and, when it cannot answer, runs `fallback`: "the server first, the built-in when it is down". `fallback` is an
 * analyzer or a function that makes one (sync or async), called on first need and kept until `dispose()` (a later fallback call makes it again), so a
 * fallback that loads a model costs nothing while the primary works.
 *
 * It falls back on `AnalysisRequestError` (offline, HTTP error, model load failure) and on `AnalysisResultError` (the primary answered with an invalid
 * result, which is the primary failing too). It rethrows everything else: an abort (the call's `signal` aborted, whichever analyzer was running),
 * `RangeError` and `TypeError`, which are about the audio or the call, not the primary. If the fallback fails, its error is thrown. `info` is the
 * primary's, `native()` is the native output of whichever analyzer answered, and `dispose()` disposes both (the fallback only if it was made), even if
 * one of them rejects (the first rejection is rethrown). Both must make the same kind; a custom analyzer that sends untouched audio to a server declares
 * `sampleRate: "native"` and reads `source` in `defineAnalyzer`.
 */
export function fallbackAnalyzer<K extends AnalysisKind, N1, N2>(
  primary: DescribedAnalyzer<K, N1>,
  fallback: DescribedAnalyzer<K, N2> | (() => DescribedAnalyzer<K, N2> | Promise<DescribedAnalyzer<K, N2>>),
): DescribedAnalyzer<K, N1 | N2> {
  // An analyzer is itself a function, so tell it from a factory by `info`.
  const make: () => DescribedAnalyzer<K, N2> | Promise<DescribedAnalyzer<K, N2>> = "info" in fallback ? () => fallback : fallback;
  let made: Promise<DescribedAnalyzer<K, N2>> | undefined;
  const second = (): Promise<DescribedAnalyzer<K, N2>> => {
    if (!made) {
      const pending = Promise.resolve().then(make);
      made = pending;
      pending.catch(() => {
        if (made === pending) made = undefined;
      });
    }
    return made;
  };
  const shouldFallBack = (error: unknown, options: AnalyzeOptions | undefined) =>
    !options?.signal?.aborted && (error instanceof AnalysisRequestError || error instanceof AnalysisResultError);
  async function attempt<T>(
    options: AnalyzeOptions | undefined,
    use: (analyzer: DescribedAnalyzer<K, N1> | DescribedAnalyzer<K, N2>) => Promise<T>,
  ): Promise<T> {
    try {
      return await use(primary);
    } catch (error) {
      if (!shouldFallBack(error, options)) throw error;
    }
    return use(await second());
  }

  const analyzer = (audio: PCMData, options?: AnalyzeOptions) => attempt(options, (a) => a(audio, options));
  return Object.assign(analyzer, {
    info: primary.info,
    native: (audio: PCMData, options?: AnalyzeOptions): Promise<N1 | N2> => attempt(options, (a) => a.native(audio, options) as Promise<N1 | N2>),
    analyzeWithNative: (audio: PCMData, options?: AnalyzeOptions) =>
      attempt(options, (a) => a.analyzeWithNative(audio, options) as Promise<{ result: AnalysisResults[K]; native: N1 | N2 }>),
    async dispose() {
      // A fallback instance is disposed every time; one made by a factory only if it was made, and then forgotten so a later call makes it again.
      const held = "info" in fallback ? Promise.resolve(fallback) : made;
      if (!("info" in fallback)) made = undefined;
      const settled = await Promise.allSettled([
        primary.dispose(),
        held
          ? held.then(
              (a) => a.dispose(),
              () => undefined,
            )
          : undefined,
      ]);
      for (const outcome of settled) if (outcome.status === "rejected") throw outcome.reason;
    },
  });
}
