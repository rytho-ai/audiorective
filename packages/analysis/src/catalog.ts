import type { DefaultAnalyzerId } from "./create";
import type { AnalyzerFactory } from "./define";
import type { AnalysisKind, AnalyzerInfo } from "./socket";

/**
 * The built-in analyzers of each category as plain data, default first. Held here, not in the category entries, so `catalog(kind)` lists them
 * from the root without importing a model, a vendored entry or `onnxruntime-web`.
 */
export const BUILTIN: { readonly [K in AnalysisKind]: readonly AnalyzerInfo[] } = {
  onsets: [
    {
      id: "onsets/ddc",
      kind: "onsets",
      name: "Dance Dance Convolution",
      license: "MIT",
      commercialUse: true,
      sampleRate: 44100,
      downloadBytes: 1_586_433,
      notes:
        "Where sounds start (drum hits, note attacks): a suggestion layer for slicing, not a beat grid. 1.3 MB model and a 0.3 MB front-end table.",
    },
  ],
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
      notes: "The larger Beat This! model: more accurate, 83.2 MB.",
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

/** One entry registered with `registerAnalyzer`, in registration order. @internal */
export interface RegisteredAnalyzer {
  readonly info: AnalyzerInfo;
  readonly factory: AnalyzerFactory;
}

const registered = new Map<string, RegisteredAnalyzer>();

const isBuiltinId = (id: string): boolean => Object.values(BUILTIN).some((list) => list.some((info) => info.id === id));

/**
 * Lists `info` in the catalog and lets `createAnalyzer` build it with `factory`. A built-in id throws `TypeError`; an id registered before is replaced
 * in place (keeps its position), so re-running a module (HMR, tests) is safe. @internal
 */
export function addRegistered(entry: RegisteredAnalyzer): void {
  if (isBuiltinId(entry.info.id)) throw new TypeError(`"${entry.info.id}" is a built-in analyzer id; use another id.`);
  registered.set(entry.info.id, entry);
}

/** The entry registered under `id`, if any. @internal */
export function findRegistered(id: string): RegisteredAnalyzer | undefined {
  return registered.get(id);
}

/**
 * The analyzers of a kind, in a stable order: the built-ins first, the recommended default first among them, then the ones added with
 * `registerAnalyzer`, in registration order. Listing downloads nothing. Throws `TypeError` for an unknown kind.
 */
export function catalog<K extends AnalysisKind>(kind: K): readonly AnalyzerInfo[] {
  if (!Object.hasOwn(BUILTIN, kind)) throw new TypeError(`Unknown analysis kind "${String(kind)}".`);
  return Object.freeze([...BUILTIN[kind], ...[...registered.values()].map((entry) => entry.info).filter((info) => info.kind === kind)]);
}

/**
 * The id of the recommended built-in analyzer of a kind: the first entry of its built-in catalog, typed as that literal (`"onsets/ddc"`, `"beats/beat-this-small0"`,
 * `"key/s-key"`, `"loudness/bs1770"`) so `createAnalyzer(defaultAnalyzerId(kind), options)` needs no cast. Throws `RangeError` when the category has no
 * built-in analyzer (a type of `never`), and `TypeError` for an unknown kind.
 */
export function defaultAnalyzerId<K extends AnalysisKind>(kind: K): DefaultAnalyzerId<K> {
  if (!Object.hasOwn(BUILTIN, kind)) throw new TypeError(`Unknown analysis kind "${String(kind)}".`);
  const first = BUILTIN[kind][0];
  if (!first) throw new RangeError(`The "${kind}" category has no built-in analyzer yet.`);
  return first.id as DefaultAnalyzerId<K>;
}
