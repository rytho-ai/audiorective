import type { BeatThisNative, MadmomBeatsNative } from "./beats";
import { BUILTIN, findRegistered } from "./catalog";
import type { CreateAnalyzerOptions, NoncommercialAcknowledgement, OrtModule } from "./define";
import type { DspKeyNative, MadmomKeyNative, SkeyNative } from "./key";
import type { DdcOnsetsNative, MadmomOnsetsNative } from "./onsets";
import type { LvChordiaNative, MadmomChordsNative } from "./chords";
import type { DspPitchNative } from "./pitch";
import type { EfficientAtNative } from "./tags";
import type { AnalysisKind, DescribedAnalyzer, LoudnessResult } from "./socket";

/** Each built-in analyzer by catalog id, and the analyzer `createAnalyzer` makes for it. */
interface Creatable {
  "onsets/ddc": DescribedAnalyzer<"onsets", DdcOnsetsNative>;
  "beats/beat-this-small0": DescribedAnalyzer<"beats", BeatThisNative>;
  "beats/beat-this-final0": DescribedAnalyzer<"beats", BeatThisNative>;
  "key/s-key": DescribedAnalyzer<"key", SkeyNative>;
  "key/dsp": DescribedAnalyzer<"key", DspKeyNative>;
  "loudness/bs1770": DescribedAnalyzer<"loudness", LoudnessResult>;
  "tags/efficientat": DescribedAnalyzer<"tags", EfficientAtNative>;
  "chords/lv-chordia": DescribedAnalyzer<"chords", LvChordiaNative>;
  "pitch/dsp": DescribedAnalyzer<"pitch", DspPitchNative>;
  "onsets/madmom": DescribedAnalyzer<"onsets", MadmomOnsetsNative>;
  "beats/madmom": DescribedAnalyzer<"beats", MadmomBeatsNative>;
  "key/madmom": DescribedAnalyzer<"key", MadmomKeyNative>;
  "chords/madmom": DescribedAnalyzer<"chords", MadmomChordsNative>;
}

/** The catalog id of a built-in analyzer. */
export type BuiltinAnalyzerId = keyof Creatable;

/** The built-in ids that need no model: `createAnalyzer` takes no options for them. */
export type ModelFreeAnalyzerId = "key/dsp" | "loudness/bs1770" | "pitch/dsp";

/** The built-in ids whose weights forbid commercial use: `createAnalyzer` takes `acceptNoncommercialLicense: true` for them, and none is ever a default. */
export type NoncommercialAnalyzerId = "onsets/madmom" | "beats/madmom" | "key/madmom" | "chords/madmom";

/** The analyzer `createAnalyzer` makes for the built-in id `Id`. */
export type CreatedAnalyzer<Id extends BuiltinAnalyzerId> = Creatable[Id];

/** The recommended built-in analyzer id of each kind (what `defaultAnalyzerId(kind)` returns); `never` for a category without a built-in analyzer. */
export interface DefaultAnalyzerIds {
  onsets: "onsets/ddc";
  beats: "beats/beat-this-small0";
  key: "key/s-key";
  loudness: "loudness/bs1770";
  tags: "tags/efficientat";
  chords: "chords/lv-chordia";
  pitch: "pitch/dsp";
}

/** The type of `defaultAnalyzerId(kind)`. */
export type DefaultAnalyzerId<K extends AnalysisKind> = K extends keyof DefaultAnalyzerIds ? DefaultAnalyzerIds[K] : never;

/** `AnalyzerOptions` of `createAnalyzer`: the one options type for every id (see `CreateAnalyzerOptions`). */
export type { CreateAnalyzerOptions } from "./define";

/** The id of an analyzer of kind `K`: `"<kind>/<name>"`, such as `"key/mine"`. Type a stored id as `AnalyzerId<"key">` and `createAnalyzer` returns a `DescribedAnalyzer<"key">`. */
export type AnalyzerId<K extends AnalysisKind = AnalysisKind> = `${K}/${string}`;

/**
 * Makes the analyzer with catalog id `id`: any id `catalog(kind)` lists, a built-in or one you added with `registerAnalyzer`, with one options type
 * (`CreateAnalyzerOptions`: the `ModelOptions` with `ort` optional, plus the fields of one analyzer: Beat This!'s `postprocessing`, DDC's `threshold`, EfficientAT's `padToSeconds`, LV-Chordia's `soxr`, madmom's `assets`). `ort` is required (and typed so) for every built-in that runs an ONNX model: without it the promise rejects with `TypeError` naming the id, before anything is imported or downloaded; an analyzer that needs no model (`key/dsp`, `loudness/bs1770`, `pitch/dsp`, a wrapped wasm library you registered) takes none, so `createAnalyzer(id)` and `createAnalyzer(id, {})` work for it. Call it once per
 * analyzer and keep the result (a model analyzer loads its model on its first call). Ids are `"<kind>/<name>"`, and the type follows the prefix: a built-in id
 * returns its exact type (`createAnalyzer("key/dsp")` is a `DescribedAnalyzer<"key", DspKeyNative>`; the ids that need no model take no `ort` (`pitch/dsp` reads its settings from `options.pitch`)), any
 * other id typed `AnalyzerId<K>` (`"key/mine"`, or a variable you typed `` `key/${string}` ``) returns a `DescribedAnalyzer<K>`, and a plain `string`
 * returns a `DescribedAnalyzer<AnalysisKind>`. A built-in's category entry is loaded with a dynamic `import()` on the call, so the root imports no model
 * code until you ask for one, and the promise rejects with the entry's load error if it cannot load. Rejects with `TypeError` for an id that is not in the
 * catalog, and when the analyzer built is of another kind than the id's prefix. An analyzer whose `commercialUse` is false (the four madmom ids, or one you registered so)
 * needs `acceptNoncommercialLicense: true` in `options`: without it the promise rejects with `TypeError` before the entry is imported or anything is downloaded.
 */
export function createAnalyzer<Id extends ModelFreeAnalyzerId>(id: Id, options?: CreateAnalyzerOptions): Promise<CreatedAnalyzer<Id>>;
export function createAnalyzer<Id extends NoncommercialAnalyzerId>(
  id: Id,
  options: WithOrt<CreateAnalyzerOptions> & NoncommercialAcknowledgement,
): Promise<CreatedAnalyzer<Id>>;
export function createAnalyzer<Id extends Exclude<BuiltinAnalyzerId, NoncommercialAnalyzerId | ModelFreeAnalyzerId>>(
  id: Id,
  options: WithOrt<CreateAnalyzerOptions>,
): Promise<CreatedAnalyzer<Id>>;
export function createAnalyzer<Id extends AnalyzerId>(id: Id, ...options: RegisteredOptions<Id>): Promise<DescribedAnalyzer<KindOfId<Id>>>;
export function createAnalyzer<Id extends string>(id: Id, ...options: RegisteredOptions<Id>): Promise<DescribedAnalyzer<AnalysisKind>>;
export async function createAnalyzer(id: string, options?: CreateAnalyzerOptions): Promise<DescribedAnalyzer<AnalysisKind>> {
  const o = (options ?? {}) as CreateAnalyzerOptions;
  const registered = findRegistered(id);
  const listed = [...Object.values(BUILTIN).flat(), ...(registered ? [registered.info] : [])].find((info) => info.id === id);
  if (listed && !listed.commercialUse && o.acceptNoncommercialLicense !== true)
    throw new TypeError(
      `Analyzer "${id}" (${listed.license}) is for non-commercial use only; pass acceptNoncommercialLicense: true to confirm you have read the licence and your use is non-commercial.`,
    );
  if (isBuiltinModelId(id) && o.ort === undefined)
    throw new TypeError(
      `Analyzer "${id}" runs an ONNX model: pass the onnxruntime-web module as options.ort, as in createAnalyzer("${id}", { ort }).`,
    );
  const made = await build(id, o);
  const prefix = id.slice(0, id.indexOf("/"));
  if (made.info.kind !== prefix) {
    await made.dispose();
    throw new TypeError(`Analyzer "${id}" is of kind "${made.info.kind}", but its id says "${prefix}".`);
  }
  return made;
}

/** The options of a built-in model analyzer: `ort` is required. */
type WithOrt<O extends CreateAnalyzerOptions> = O & { readonly ort: OrtModule };

/** The category in the prefix of an id: `"key/mine"` gives `"key"`. */
type KindOfId<Id extends string> = Id extends `${infer K}/${string}` ? (K extends AnalysisKind ? K : AnalysisKind) : AnalysisKind;

/** The options argument of an id that is not a built-in: optional. A built-in id has an overload of its own; it never matches here (its options are `never`), so a built-in's options cannot be left out or relaxed. */
type RegisteredOptions<Id extends string> = Id extends BuiltinAnalyzerId ? [options: never] : [options?: CreateAnalyzerOptions];

const MODEL_FREE: ReadonlySet<string> = new Set<ModelFreeAnalyzerId>(["key/dsp", "loudness/bs1770", "pitch/dsp"]);

/** Whether `id` is a built-in that runs an ONNX model (so it needs `options.ort`). */
const isBuiltinModelId = (id: string): boolean => Object.values(BUILTIN).some((list) => list.some((info) => info.id === id)) && !MODEL_FREE.has(id);

async function build(id: string, options: CreateAnalyzerOptions): Promise<DescribedAnalyzer<AnalysisKind>> {
  const o = options as WithOrt<CreateAnalyzerOptions>; // createAnalyzer checked `ort` for every built-in that needs it
  switch (id as BuiltinAnalyzerId) {
    case "onsets/ddc":
      return (await import("./onsets")).ddcOnsetsAnalyzer(o);
    case "beats/beat-this-small0":
      return (await import("./beats")).beatThisAnalyzer({ ...o, model: "small0" });
    case "beats/beat-this-final0":
      return (await import("./beats")).beatThisAnalyzer({ ...o, model: "final0" });
    case "key/s-key":
      return (await import("./key")).skeyAnalyzer(o);
    case "key/dsp":
      return (await import("./key")).dspKeyAnalyzer();
    case "loudness/bs1770":
      return (await import("./loudness")).loudnessAnalyzer;
    case "pitch/dsp":
      return (await import("./pitch")).dspPitchAnalyzer(options.pitch);
    case "tags/efficientat":
      return (await import("./tags")).efficientAtAnalyzer(o);
    case "chords/lv-chordia":
      return (await import("./chords")).lvChordiaAnalyzer(o);
    case "onsets/madmom":
      return (await import("./onsets")).madmomOnsetsAnalyzer(acknowledged(o));
    case "beats/madmom":
      return (await import("./beats")).madmomBeatsAnalyzer(acknowledged(o));
    case "key/madmom":
      return (await import("./key")).madmomKeyAnalyzer(acknowledged(o));
    case "chords/madmom":
      return (await import("./chords")).madmomChordsAnalyzer(acknowledged(o));
    default: {
      const entry = findRegistered(id);
      if (!entry) throw new TypeError(`No analyzer with id "${id}" is in the catalog; catalog(kind) lists the ids.`);
      return entry.factory(options);
    }
  }
}

/** `createAnalyzer` checked the acknowledgement before it got here; the type says so for the madmom factories. */
const acknowledged = (o: WithOrt<CreateAnalyzerOptions>) => o as WithOrt<CreateAnalyzerOptions> & NoncommercialAcknowledgement;
