import type { AnalysisKind, AnalyzerInfo } from "./socket";

/**
 * The built-in analyzers of each category as plain data, default first. Held here, not in the category entries, so `catalog(kind)` lists them
 * from the root without importing a model, a vendored entry or `onnxruntime-web`.
 */
export const BUILTIN: { readonly [K in AnalysisKind]: readonly AnalyzerInfo[] } = {
  onsets: [],
  beats: [
    {
      id: "beats/beat-this-small0",
      kind: "beats",
      name: "Beat This! (small)",
      license: "MIT",
      commercialUse: true,
      sampleRate: 22050,
      downloadBytes: 10_557_237,
      notes: "Beats and downbeats; 10.6 MB. The upstream README leaves the licence review of some training data to the user.",
    },
    {
      id: "beats/beat-this-final0",
      kind: "beats",
      name: "Beat This! (final)",
      license: "MIT",
      commercialUse: true,
      sampleRate: 22050,
      downloadBytes: 83_164_295,
      notes: "The larger Beat This! model: more accurate, 83 MB.",
    },
  ],
  key: [
    {
      id: "key/s-key",
      kind: "key",
      name: "S-KEY",
      license: "MIT",
      commercialUse: true,
      sampleRate: 22050,
      downloadBytes: 328_055,
      notes: "Deezer S-KEY, 24 keys; more accurate than the DSP finder.",
    },
    {
      id: "key/dsp",
      kind: "key",
      name: "Pitch-class profile",
      license: "MIT",
      commercialUse: true,
      sampleRate: "native",
      downloadBytes: 0,
      notes: "No model: a harmonic pitch class profile matched to the Beatport key profiles. Runs anywhere, including a Worker.",
    },
  ],
  loudness: [
    {
      id: "loudness/bs1770",
      kind: "loudness",
      name: "EBU R 128 / BS.1770-4",
      license: "MIT",
      commercialUse: true,
      sampleRate: "native",
      downloadBytes: 0,
      notes: "Integrated loudness, true peak and sample peak at the audio's own rate.",
    },
  ],
};

const registered: AnalyzerInfo[] = [];

/** Adds the info of an analyzer defined with `register: true`. Throws `TypeError` for an id that is listed already. @internal */
export function registerInfo(info: AnalyzerInfo): void {
  if ([...Object.values(BUILTIN).flat(), ...registered].some((other) => other.id === info.id))
    throw new TypeError(`An analyzer with id "${info.id}" is already in the catalog.`);
  registered.push(info);
}

/**
 * The analyzers of a kind, in a stable order: the built-ins first, the recommended default first among them, then the ones defined with
 * `defineAnalyzer` or `defineModelAnalyzer` and `register: true`, in definition order. Listing downloads nothing. Throws `TypeError` for an
 * unknown kind.
 */
export function catalog<K extends AnalysisKind>(kind: K): readonly AnalyzerInfo[] {
  if (!Object.hasOwn(BUILTIN, kind)) throw new TypeError(`Unknown analysis kind "${String(kind)}".`);
  return Object.freeze([...BUILTIN[kind], ...registered.filter((info) => info.kind === kind)]);
}

/**
 * The id of the recommended built-in analyzer of a kind, such as `"beats/beat-this-small0"`: the first entry of its built-in catalog. Throws
 * `RangeError` when the category has no built-in analyzer yet, and `TypeError` for an unknown kind.
 */
export function defaultAnalyzerId(kind: AnalysisKind): string {
  if (!Object.hasOwn(BUILTIN, kind)) throw new TypeError(`Unknown analysis kind "${String(kind)}".`);
  const first = BUILTIN[kind][0];
  if (!first) throw new RangeError(`The "${kind}" category has no built-in analyzer yet.`);
  return first.id;
}
