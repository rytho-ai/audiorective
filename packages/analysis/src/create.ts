import type { BeatThisNative, BeatThisOptions } from "./beats";
import type { DspKeyNative, SkeyNative } from "./key";
import type { ModelOptions } from "./define";
import type { DescribedAnalyzer, LoudnessResult } from "./socket";

/** Each built-in analyzer by catalog id: the options its factory takes (`undefined`: none) and the analyzer it makes. */
interface Creatable {
  "beats/beat-this-small0": [Omit<BeatThisOptions, "model">, DescribedAnalyzer<"beats", BeatThisNative>];
  "beats/beat-this-final0": [Omit<BeatThisOptions, "model">, DescribedAnalyzer<"beats", BeatThisNative>];
  "key/s-key": [ModelOptions, DescribedAnalyzer<"key", SkeyNative>];
  "key/dsp": [undefined, DescribedAnalyzer<"key", DspKeyNative>];
  "loudness/bs1770": [undefined, DescribedAnalyzer<"loudness", LoudnessResult>];
}

/** The catalog id of a built-in analyzer `createAnalyzer` can make. */
export type BuiltinAnalyzerId = keyof Creatable;

/** The options `createAnalyzer` takes for the built-in analyzer `Id`. */
export type CreateAnalyzerOptions<Id extends BuiltinAnalyzerId> = Creatable[Id][0];

/** The analyzer `createAnalyzer` makes for `Id`. */
export type CreatedAnalyzer<Id extends BuiltinAnalyzerId> = Creatable[Id][1];

/**
 * Makes the built-in analyzer with catalog id `id` (`catalog(kind)` lists them, `defaultAnalyzerId(kind)` names the recommended one). Model-backed
 * analyzers take the `ModelOptions` (`ort`, `fetch`, `executionProviders`, `modelUrl`, `modelSha256`) plus their own fields; `"key/dsp"` and
 * `"loudness/bs1770"` take none. The category entry is loaded with a dynamic `import()` on the call, so the root still imports no model code until you
 * ask for an analyzer that has one, and the promise rejects with the entry's load error if it cannot load. Rejects with `TypeError` for an id that is not a
 * built-in one (an analyzer you registered with `defineAnalyzer` is yours to keep a reference to).
 */
export async function createAnalyzer<Id extends BuiltinAnalyzerId>(
  id: Id,
  ...[options]: undefined extends CreateAnalyzerOptions<Id> ? [options?: CreateAnalyzerOptions<Id>] : [options: CreateAnalyzerOptions<Id>]
): Promise<CreatedAnalyzer<Id>> {
  const o = options as never as BeatThisOptions;
  switch (id as BuiltinAnalyzerId) {
    case "beats/beat-this-small0":
      return (await import("./beats")).beatThisAnalyzer({ ...o, model: "small0" }) as CreatedAnalyzer<Id>;
    case "beats/beat-this-final0":
      return (await import("./beats")).beatThisAnalyzer({ ...o, model: "final0" }) as CreatedAnalyzer<Id>;
    case "key/s-key":
      return (await import("./key")).skeyAnalyzer(o) as CreatedAnalyzer<Id>;
    case "key/dsp":
      return (await import("./key")).dspKeyAnalyzer() as CreatedAnalyzer<Id>;
    case "loudness/bs1770":
      return (await import("./loudness")).loudnessAnalyzer as CreatedAnalyzer<Id>;
    default:
      throw new TypeError(`No built-in analyzer with id "${String(id)}"; catalog(kind) lists the ids.`);
  }
}
