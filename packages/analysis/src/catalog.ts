import type { DefaultAnalyzerId } from "./create";
import type { AnalyzerFactory } from "./define";
import { isBuiltinKind, resolveKind, type KindRef } from "./kinds";
import type { AnalysisKind, AnalyzerInfo } from "./socket";

/** The sentence every madmom entry ends with: the licence of what it downloads and how the entry is reached. */
const MADMOM_LICENSE =
  "Opt-in, never a default: nothing is downloaded unless the app calls its factory (or createAnalyzer) with acceptNoncommercialLicense. The code is BSD and MIT; the downloaded models are madmom's own weights, CC BY-NC-SA 4.0: non-commercial use only.";

/**
 * The built-in analyzers of each category as plain data, default first. Held here, not in the category entries, so `catalog(kind)` lists them
 * from the root without importing a model, a vendored entry or `onnxruntime-web`.
 */
export const BUILTIN: {
  readonly onsets: readonly AnalyzerInfo[];
  readonly beats: readonly AnalyzerInfo[];
  readonly key: readonly AnalyzerInfo[];
  readonly loudness: readonly AnalyzerInfo[];
  readonly tags: readonly AnalyzerInfo[];
  readonly chords: readonly AnalyzerInfo[];
  readonly pitch: readonly AnalyzerInfo[];
} = {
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
    {
      id: "onsets/madmom",
      kind: "onsets",
      name: "madmom onsets",
      license: "CC-BY-NC-SA-4.0",
      commercialUse: false,
      sampleRate: 44100,
      downloadBytes: 1605501,
      minSeconds: 6,
      notes:
        "Where sounds start, from the CNN onset detector of madmom (Böck et al.) on 100 fps activations. 1.6 MB: the 1.2 MB model and a 0.4 MB front-end table. At least 6 s of audio. " +
        MADMOM_LICENSE,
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
    {
      id: "beats/madmom",
      kind: "beats",
      name: "madmom downbeats",
      license: "CC-BY-NC-SA-4.0",
      commercialUse: false,
      sampleRate: 44100,
      downloadBytes: 3476641,
      minSeconds: 6,
      notes:
        "Beats and downbeats from madmom's eight-network BLSTM and its native 100 fps dynamic Bayesian network over bars of 3 or 4 beats. 3.5 MB. At least 6 s of audio. " +
        MADMOM_LICENSE,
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
    {
      id: "key/madmom",
      kind: "key",
      name: "madmom key",
      license: "CC-BY-NC-SA-4.0",
      commercialUse: false,
      sampleRate: 44100,
      downloadBytes: 3171263,
      minSeconds: 6,
      notes:
        "The key of the whole piece from madmom's genre-agnostic CNN (Korzeniowski and Widmer), 24 keys. 3.2 MB. At least 6 s of audio. " +
        MADMOM_LICENSE,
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
  tags: [
    {
      id: "tags/efficientat",
      kind: "tags",
      name: "EfficientAT (mn04)",
      license: "MIT",
      commercialUse: true,
      sampleRate: 32000,
      downloadBytes: 4_027_923,
      notes:
        "What the whole clip sounds like: 527 AudioSet labels (instruments, voices, genres), no times. 4.0 MB: the model and three small tables. Upstream MIT plus the author's written clarification for the checkpoint; the AudioSet label list is CC BY-SA 4.0.",
    },
  ],
  chords: [
    {
      id: "chords/lv-chordia",
      kind: "chords",
      name: "LV-Chordia",
      license: "MIT",
      commercialUse: true,
      sampleRate: 22050,
      downloadBytes: 9_786_644,
      notes:
        "Chords over time with extensions, inversions and no-chord, 301 labels in Harte syntax. 9.8 MB: the 9.6 MB model, two small tables, the Soxr resampler (99 KB) and one 38 to 40 KB tuning plan. The model is MIT; the Soxr resampler it runs is LGPL-2.1-or-later, a separate replaceable wasm that ships with its notices; it is not copyleft for your app in the AGPL or GPL sense, so the entry is not marked `copyleft`. Very quiet audio and silence are outside what it was checked on.",
    },
    {
      id: "chords/madmom",
      kind: "chords",
      name: "madmom chords",
      license: "CC-BY-NC-SA-4.0",
      commercialUse: false,
      sampleRate: 44100,
      downloadBytes: 2331303,
      minSeconds: 6,
      notes:
        "Major and minor chords and no-chord (25 labels in Harte syntax) from madmom's DeepChroma network and a CRF, on a 100 ms grid. 2.3 MB. At least 6 s of audio. " +
        MADMOM_LICENSE,
    },
  ],
  pitch: [
    {
      id: "pitch/dsp",
      kind: "pitch",
      name: "McLeod pitch method",
      license: "MIT",
      commercialUse: true,
      sampleRate: "native",
      downloadBytes: 0,
      notes:
        "The fundamental frequency of one voice or instrument, 30 Hz to 2 kHz, as a curve every 10 ms. No model, no download. Monophonic only: a chord or a full mix has no single pitch.",
    },
  ],
};

/** The built-in analyzers of `kind`; none for a kind of your own. */
const builtinOf = (kind: string): readonly AnalyzerInfo[] => (isBuiltinKind(kind) ? BUILTIN[kind as keyof typeof BUILTIN] : []);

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
 * `registerAnalyzer`, in registration order. Listing downloads nothing. Throws `TypeError` for a kind that is not registered (a kind of your own needs `defineAnalysisKind` first).
 */
export function catalog<K extends AnalysisKind>(kindRef: KindRef<K>): readonly AnalyzerInfo[] {
  const kind = resolveKind(kindRef);
  return Object.freeze([...builtinOf(kind), ...[...registered.values()].map((entry) => entry.info).filter((info) => info.kind === kind)]);
}

/**
 * The id of the recommended built-in analyzer of a kind: the first entry of its built-in catalog, typed as that literal (`"onsets/ddc"`, `"beats/beat-this-small0"`,
 * `"key/s-key"`, `"loudness/bs1770"`, `"tags/efficientat"`, `"chords/lv-chordia"`, `"pitch/dsp"`) so `createAnalyzer(defaultAnalyzerId(kind), options)` needs no cast. Throws `RangeError` when the category has no
 * built-in analyzer (a type of `never`), and `TypeError` for an unknown kind.
 */
export function defaultAnalyzerId<K extends AnalysisKind>(kindRef: KindRef<K>): DefaultAnalyzerId<K> {
  const kind = resolveKind(kindRef);
  const first = builtinOf(kind)[0];
  if (!first) throw new RangeError(`The "${kind}" category has no built-in analyzer yet.`);
  return first.id as DefaultAnalyzerId<K>;
}
