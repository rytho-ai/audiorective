/** Pure effect settings and validation; loads in Node without Web Audio or any effect runtime. */
import type { AudioProcessor, Param, SchedulableParam, ValueRange } from "@audiorective/core";
import { normalizeEqualizerBands, type EqualizerBand } from "@audiorective/effects/equalizer-bands";
import type { Patch } from "@audiorective/rack";
import type { DeviceParameterRecord } from "./device-parameters";
import { normalizePatchState } from "./rack-patch";
import { normalizeSidechain, type SidechainInputs } from "./sidechain";

export type EffectMacroParameter =
  | "wet"
  | "frequency"
  | "q"
  | "delayTime"
  | "feedback"
  | "threshold"
  | "ratio"
  | "knee"
  | "attack"
  | "release"
  | "preDelay"
  /** A parameter ID of a custom or rack slot: its row of `parameters`. */
  | (string & {});
export type EffectMacroMapping = ValueRange &
  Readonly<{
    /** Opaque ID of the target insert slot within this track's effects. */
    slotId: string;
    /** Insert parameter key; the selected effect must expose it. */
    parameter: EffectMacroParameter;
    /** Interpolation from min to max; default linear, with positive endpoints required for exponential. */
    scale?: "linear" | "exponential";
  }>;
export type EffectMacroSettings = Readonly<{
  id: string;
  /** Optional display label; omitted to use the macro ID as its control label. */
  label?: string;
  /** Normalized macro position 0..1, mapped to each target range. */
  value: number;
  /** Distinct insert-parameter mappings owned by this macro; empty for an unassigned control. */
  targets: readonly EffectMacroMapping[];
}>;

export const isMacroValue = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 1;

export type EffectSlotBase = Readonly<{
  id: string;
  /** Whether the insert processes audio; false bypasses its wet contribution: the effective mix is dry while the configured `wet` is preserved. */
  enabled: boolean;
  /** Wet/dry blend 0..1, from fully dry to fully processed. */
  wet: number;
  /**
   * Where the insert's extra audio inputs are fed from, by input name: another track's signal that steers it without passing through it (a `Ducker` or `Compressor`'s `"sidechain"`, the `"sidechain"` of a rack insert
   * with a Sidechain In module). Omitted for none. Set with `project.setEffectSidechain`. An entry may name a track that is gone or an input the effect does not have: that input is silent and the Workspace reports it.
   */
  sidechain?: SidechainInputs;
}>;
export type FilterSlot = EffectSlotBase &
  Readonly<{
    type: "filter";
    /** Filter response, lowpass or highpass. */
    mode: "lowpass" | "highpass";
    /** Cutoff frequency in hertz, 20..20000. */
    frequency: number;
    /** Dimensionless resonance Q, 0.1..20. */
    q: number;
  }>;
export type DelaySlot = EffectSlotBase &
  Readonly<{
    type: "delay";
    /** Delay duration in seconds, 0.01..1. */
    delayTime: number;
    /** Dimensionless repeat gain, 0..0.95. */
    feedback: number;
  }>;
/** An equalizer insert, `{ id, type: "eq", enabled, wet, bands }`; each band follows the Equalizer ranges, and an edit retains the slot's Equalizer when its band count stays the same. */
export type EqSlot = EffectSlotBase &
  Readonly<{
    type: "eq";
    /** Ordered equalizer bands, each validated in its own frequency, gain-in-dB and Q ranges. */
    bands: readonly EqualizerBand[];
  }>;
/**
 * A compressor insert that wraps `Compressor`. A new slot starts at -24 dB, 4:1, 6 dB, 3 ms and 250 ms; the effect's make-up gain stays at 0 dB and is not in the slot.
 * It runs in an AudioWorklet that loads asynchronously; the Workspace waits for it before it plays or renders, and a worklet that fails to load adds a line such as `Track "Lead" insert "comp": effect "compressor" could not load: …` to `workspace.cells.warnings` and leaves only the dry share.
 * A lane or macro can drive `threshold`, `ratio`, `knee`, `attack`, `release` and `wet`.
 */
export type CompressorSlot = EffectSlotBase &
  Readonly<{
    type: "compressor";
    /** Level in dBFS above which gain reduction starts, -100..0. */
    threshold: number;
    /** Input:output slope above the threshold, 1..20. */
    ratio: number;
    /** Soft-knee width in dB, 0..40. */
    knee: number;
    /** Seconds to reach the reduction, 0..1. */
    attack: number;
    /** Seconds to let go of the reduction, 0.001..5. */
    release: number;
  }>;
/**
 * A limiter insert that wraps `Limiter`; `threshold` is the ceiling. A new slot starts at -1 dB and 50 ms. The limiter's 5 ms look-ahead is declared latency, so `effects.latency`, `workspace.cells.latency` and the mixer's compensation count it:
 * the other tracks stay in time with a limited one, and offline renders drop the lag from the front. It loads an AudioWorklet like the compressor. A lane or macro can drive `threshold`, `release` and `wet`.
 */
export type LimiterSlot = EffectSlotBase &
  Readonly<{
    type: "limiter";
    /** Ceiling in dBFS, -100..0. */
    threshold: number;
    /** Seconds to let go of the reduction, 0.001..5. */
    release: number;
  }>;
/**
 * A reverb insert that wraps `Reverb`. `decay` defaults to 1.5 and `preDelay` to 0.01. No audio is saved with the song: the impulse response is generated from `decay` and the context's sample rate with seeded noise, so the same slot sounds the same live, in an offline render and in a reopened file,
 * and any app that calls `reverbImpulse(decay, sampleRate)` from `@audiorective/effects` gets the same samples. `wet` is the reverb's level against the dry signal. A lane or macro can drive `preDelay` and `wet`;
 * `decay` is not audio-rate: writing it builds a new impulse response and crossfades to it while the old tail rings out, so it takes no lane and no macro target (`setParameterAutomation` throws). Change it with `setDeviceParameter`.
 */
export type ReverbSlot = EffectSlotBase &
  Readonly<{
    type: "reverb";
    /** Seconds for the tail to fall 60 dB, 0.1..10. The tail is generated from this number, so no audio is saved. */
    decay: number;
    /** Seconds of silence before the tail starts, 0..1. */
    preDelay: number;
  }>;
/**
 * An app-defined insert: `effect` names a `EffectDefinition` the app gives the Workspace (`WorkspaceOptions.effects`), and `parameters` is the table of its numeric
 * parameters with the song's current values. Build one with `definition.slot(...)`. A macro or an automation lane can drive a parameter whose effect has a schedulable param of that ID (a `moduleEffect` always has); `enabled` and `wet` work as on the built-in kinds.
 */
export type CustomSlot = EffectSlotBase &
  Readonly<{
    type: "custom";
    /** ID of the `EffectDefinition` that builds this insert; non-empty. */
    effect: string;
    /** The effect's parameters in definition order; IDs are unique and never `wet` or `enabled`, and each value lies within its row's `min` to `max`. */
    parameters: readonly DeviceParameterRecord[];
  }>;
/**
 * A rack patch as an insert: the track's audio enters the patch through its `audio-in` modules and leaves through its `audio-out` modules to the next insert (stereo in, stereo out). `patch` is the complete state
 * of the modules, their params and cables; `parameters` lists the params the insert exposes as its device parameters, one row per `"moduleId.paramName"` (see `PatchState`), which a lane, a macro and `setDeviceParameter`
 * can drive like any other effect parameter. Build one with `rackSlot`; edit the patch with `project.editPatch`. The track's audio enters the patch in stereo; modules with `voices` jacks do not fit an insert (a `voices` jack of one voice is mono).
 * The patch's latency (the sum of the `latency` of the modules on the longest path from an `audio-in` to an `audio-out`) is the insert's latency, so the track lines up with the others and `wet` and bypass keep the dry signal in time. The rack is built from the slot on every context, so an offline render has the same patch, latency and sound as the live Workspace.
 * A row's `value` is always the patch's value (a param the patch leaves out takes the row's `default`); a running rack follows rows without being rebuilt, and rows can be automated with `project.setParameterAutomation(deviceId, "moduleId.paramName", points)`.
 * `saveDawProject` writes it as a `BuiltinDevice` with `deviceID="audiorective.insert.rack"` in the same JSON state entry as the other inserts. `enabled` and `wet` work as on the other kinds (a bypassed patch passes the dry signal).
 */
export type RackSlot = EffectSlotBase &
  Readonly<{
    type: "rack";
    /** The patch: modules, params and cables. */
    patch: Patch;
    /** The exposed params in order; each row's `value` is the patch's value. */
    parameters: readonly DeviceParameterRecord[];
  }>;
/** The built-in kinds (filter, delay, EQ, compressor, limiter, reverb), the app-defined custom kind and the rack patch kind. */
export type EffectSlot = FilterSlot | DelaySlot | EqSlot | CompressorSlot | LimiterSlot | ReverbSlot | CustomSlot | RackSlot;

/** What a custom effect's `create` returns: an `Effect` from `@audiorective/effects` (or a subclass of it), whose `params` hold one numeric param per table parameter ID. */
export type EffectInstance = AudioProcessor &
  Readonly<{
    /** The effect's params: `wet` and `bypass` from `Effect`, plus one numeric param per table parameter ID. */
    params: Readonly<{
      /** Wet/dry mix 0..1, driven from the slot's `wet` and `enabled`. */
      wet: SchedulableParam;
      /** Fades the effect to dry; the effects leaves it alone. */
      bypass: Param<boolean>;
    }>;
  }>;
/** One parameter of a custom effect as its definition declares it; `step: 1` marks a whole-number parameter. */
export type EffectParameter = Readonly<{
  /** Key of the matching `params` entry on the created effect; not `wet`, `enabled`, or containing `:`. */
  id: string;
  name: string;
  /** Inclusive lower bound in the parameter's units. */
  min: number;
  /** Inclusive upper bound in the parameter's units. */
  max: number;
  /** Value a new slot starts with, within `min` to `max`. */
  default: number;
  /** 1 for a whole-number parameter, which snaps a set value to the nearest whole step from `min`; omitted for a continuous one. */
  step?: 1;
  /** Unit of the values such as `"hertz"`, `"seconds"` or `"decibel"`; omitted for a plain number. */
  unit?: string;
}>;
/**
 * An app-defined effect: what `defineEffect` returns. Give it to `WorkspaceOptions.effects`; put it on a track with `definition.slot(...)` and `project.setTrackEffects`. The definition is code, not song content: the song stores only the slot, so pass the definition again when you open a file.
 * The Workspace writes every table value into `effect.params[id]` when it builds the effect and again on every edit (`setDeviceParameter`, `setTrackEffects`, Undo), without rebuilding it, so `create` runs once per slot. A table parameter the created effect does not expose as a numeric `param` is ignored with one warning.
 * `create` may be asynchronous, and the Workspace also waits for the created effect's `ready` (an effect that loads an AudioWorklet or another resource) before `Workspace.create`, `sync()` or a light edit resolves, so the song never plays or renders through a slot that is still loading. There is no timeout: a `create` or `ready` that never settles keeps those calls pending.
 * A slot is listed by `workspace.deviceParameters(effectDeviceId(trackId, slotId))` as `enabled`, `wet`, then the table, and set like any effect parameter, including through `applyEdits` with `expectedValue` and the MCP tools. Reordering, bypassing and removing slots keeps the chain click-free, and a removed slot's effect is disposed, as is every effect when the Workspace is.
 * When the Workspace cannot build a slot (no definition with its `effect` ID, `create` throws, rejects or does not return an `Effect`, or `ready` rejects: the warning reads `effect "myapp.fuzz" could not load: <message>.` and the effect is disposed), the chain stays intact, the slot passes dry audio and `workspace.cells.warnings` gets one line such as `Track "Lead" insert "fuzz": effect "myapp.fuzz" has no definition in this Workspace.` The slot stays in the song, so a later Workspace that has the definition plays it.
 * An effect that declares `latency` in its build callback delays the track, and the Workspace aligns the other tracks to it. Parameters are numbers, there is no effect state beyond the table, and there is no custom slot on the master. A parameter a macro drives cannot take a lane, and a macro target on a plain `Param` or a slot that passes dry drives nothing.
 * `saveDawProject` writes the slot as a `BuiltinDevice` with `deviceID="audiorective.insert.custom"` and `deviceName` the effect ID, in the same JSON state entry as the built-in inserts, and `openDawProject` restores order, `enabled`, `wet`, effect ID and table. Other DAWs do not play it; use the audio fallback to share the sound.
 */
export type EffectDefinition = Readonly<{
  /** Unique name saved in the song as the slot's `effect`. */
  id: string;
  /** Display name. */
  name: string;
  /** The parameters a slot of this effect carries. */
  parameters: readonly EffectParameter[];
  /** Builds the live effect for one slot, once per slot; later edits change `params` on it without calling this again. May be asynchronous. */
  create(context: BaseAudioContext, slot: CustomSlot): EffectInstance | Promise<EffectInstance>;
  /** A valid custom slot of this effect: every parameter at its default unless `values` names it; `enabled` defaults to true and `wet` to 1. */
  slot(
    options: Readonly<{
      /** Slot ID, unique within the track. */
      id: string;
      /** Whether the insert processes audio; default true. */
      enabled?: boolean;
      /** Wet/dry blend 0..1; default 1. */
      wet?: number;
      /** Parameter values by ID, each within its range; omitted parameters take their defaults. */
      values?: Readonly<Record<string, number>>;
      /** Where the insert's extra inputs are fed from; see `EffectSlotBase.sidechain`. Omitted for none. */
      sidechain?: SidechainInputs;
    }>,
  ): CustomSlot;
}>;
export type EffectPreset = Readonly<{
  /** Preset format marker; omitted is treated as version 1. */
  version?: 1;
  /** Ordered built-in insert settings; empty for a dry chain. */
  effects: readonly EffectSlot[];
  /** Normalized controls and their insert mappings; omitted for no macros. */
  macros?: readonly EffectMacroSettings[];
}>;

const between = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
const reservedParameter = (id: string) => id === "wet" || id === "enabled" || id.includes(":");

/** A frozen copy of a parameter table (a custom slot's, or a generator's with `reserved` as `(id) => id.includes(":")`), or `undefined` when a row is malformed, reserved or repeated. */
export function normalizeParameterTable(
  table: unknown,
  reserved: (id: string) => boolean = reservedParameter,
): readonly DeviceParameterRecord[] | undefined {
  if (!Array.isArray(table)) return undefined;
  const ids = new Set<string>();
  const rows: DeviceParameterRecord[] = [];
  for (const row of table as readonly DeviceParameterRecord[]) {
    if (
      !row ||
      typeof row.id !== "string" ||
      !row.id ||
      reserved(row.id) ||
      ids.has(row.id) ||
      typeof row.name !== "string" ||
      !row.name ||
      !Number.isFinite(row.min) ||
      !between(row.max, row.min, Infinity) ||
      !between(row.default, row.min, row.max) ||
      !between(row.value, row.min, row.max) ||
      (row.step !== undefined && row.step !== 1) ||
      (row.unit !== undefined && typeof row.unit !== "string")
    )
      return undefined;
    ids.add(row.id);
    rows.push(
      Object.freeze({
        id: row.id,
        name: row.name,
        min: row.min,
        max: row.max,
        default: row.default,
        value: row.value,
        ...(row.step === undefined ? {} : { step: row.step }),
        ...(row.unit === undefined ? {} : { unit: row.unit }),
      }),
    );
  }
  return Object.freeze(rows);
}

/**
 * Describe an app-defined effect. `parameters` lists the numeric parameters a slot carries (IDs unique, not `wet` or `enabled`, no `:`; `min <= default <= max`); `create` builds the
 * `Effect` for one slot. Pass the result in `WorkspaceOptions.effects`, and build the slot with `definition.slot({ id })`.
 */
export function defineEffect(definition: {
  id: string;
  name: string;
  parameters: readonly EffectParameter[];
  create: (context: BaseAudioContext, slot: CustomSlot) => EffectInstance | Promise<EffectInstance>;
}): EffectDefinition {
  if (typeof definition?.id !== "string" || !definition.id.trim() || typeof definition.name !== "string" || !definition.name.trim())
    throw new RangeError("Effect needs a non-empty id and name.");
  const { id } = definition;
  if (typeof definition.create !== "function") throw new TypeError(`Effect "${id}" needs a create function.`);
  const table = normalizeParameterTable(
    Array.isArray(definition.parameters) ? definition.parameters.map((parameter) => ({ ...parameter, value: parameter?.default })) : undefined,
  );
  if (!table)
    throw new RangeError(
      `Effect "${id}" needs parameters with unique IDs (not "wet", "enabled" or containing ":"), a name, and finite min <= default <= max.`,
    );
  const parameters = Object.freeze(table.map(({ value: _value, ...row }) => Object.freeze(row)));
  const create = definition.create;
  return Object.freeze({
    id,
    name: definition.name,
    parameters,
    create: (context, slot) => create(context, slot),
    slot: (options) => {
      const values = options.values ?? {};
      for (const key of Object.keys(values))
        if (!parameters.some((parameter) => parameter.id === key)) throw new RangeError(`Effect "${id}" has no parameter "${key}".`);
      const [slot] = normalizeEffects([
        {
          id: options.id,
          enabled: options.enabled ?? true,
          wet: options.wet ?? 1,
          ...(options.sidechain ? { sidechain: options.sidechain } : {}),
          type: "custom",
          effect: id,
          parameters: parameters.map((parameter) => ({
            ...parameter,
            value: Object.hasOwn(values, parameter.id) ? values[parameter.id] : parameter.default,
          })),
        },
      ]);
      return slot as CustomSlot;
    },
  });
}

/** Validate a complete ordered settings snapshot before changing effects or routing. */
export function normalizeEffects(effects: readonly EffectSlot[]): readonly EffectSlot[] {
  const invalid = () => new RangeError("TrackEffects needs unique slot IDs and valid Filter, Delay, EQ, Compressor, Limiter or Reverb settings.");
  if (!Array.isArray(effects)) throw invalid();
  const ids = new Set<string>();
  return Object.freeze(
    Array.from(effects, (slot: EffectSlot) => {
      if (
        !slot ||
        typeof slot.id !== "string" ||
        !slot.id.trim() ||
        ids.has(slot.id) ||
        typeof slot.enabled !== "boolean" ||
        !between(slot.wet, 0, 1)
      )
        throw invalid();
      ids.add(slot.id);
      const sidechain = normalizeSidechain(slot.sidechain, `TrackEffects slot "${slot.id}"`);
      const base = { id: slot.id, enabled: slot.enabled, wet: slot.wet, ...(sidechain ? { sidechain } : {}) };
      if (
        slot.type === "filter" &&
        (slot.mode === "lowpass" || slot.mode === "highpass") &&
        between(slot.frequency, 20, 20_000) &&
        between(slot.q, 0.1, 20)
      ) {
        return Object.freeze({ ...base, type: slot.type, mode: slot.mode, frequency: slot.frequency, q: slot.q });
      }
      if (slot.type === "delay" && between(slot.delayTime, 0.01, 1) && between(slot.feedback, 0, 0.95)) {
        return Object.freeze({ ...base, type: slot.type, delayTime: slot.delayTime, feedback: slot.feedback });
      }
      if (
        slot.type === "compressor" &&
        between(slot.threshold, -100, 0) &&
        between(slot.ratio, 1, 20) &&
        between(slot.knee, 0, 40) &&
        between(slot.attack, 0, 1) &&
        between(slot.release, 0.001, 5)
      ) {
        return Object.freeze({
          ...base,
          type: slot.type,
          threshold: slot.threshold,
          ratio: slot.ratio,
          knee: slot.knee,
          attack: slot.attack,
          release: slot.release,
        });
      }
      if (slot.type === "limiter" && between(slot.threshold, -100, 0) && between(slot.release, 0.001, 5)) {
        return Object.freeze({ ...base, type: slot.type, threshold: slot.threshold, release: slot.release });
      }
      if (slot.type === "reverb" && between(slot.decay, 0.1, 10) && between(slot.preDelay, 0, 1)) {
        return Object.freeze({ ...base, type: slot.type, decay: slot.decay, preDelay: slot.preDelay });
      }
      if (slot.type === "eq") return Object.freeze({ ...base, type: slot.type, bands: normalizeEqualizerBands(slot.bands) });
      if (slot.type === "custom") {
        const parameters = typeof slot.effect === "string" && slot.effect.trim() ? normalizeParameterTable(slot.parameters) : undefined;
        if (!parameters)
          throw new RangeError(
            `TrackEffects custom effect slot "${slot.id}" needs a non-empty effect ID and a parameter table with unique IDs (not "wet", "enabled" or containing ":") and finite min <= default <= max, value within min..max.`,
          );
        return Object.freeze({ ...base, type: slot.type, effect: slot.effect, parameters });
      }
      if (slot.type === "rack") {
        const state = normalizePatchState(slot.patch, slot.parameters, `TrackEffects rack slot "${slot.id}"`);
        return Object.freeze({ ...base, type: slot.type, patch: state.patch, parameters: state.parameters });
      }
      throw invalid();
    }),
  );
}

/** A rack insert: `patch` and the params it exposes (each row's `value` follows the patch), `enabled` true and `wet` 1 unless given. Throws a RangeError for an invalid patch or rows. */
export function rackSlot(
  options: Readonly<{
    id: string;
    patch: Patch;
    parameters?: readonly DeviceParameterRecord[];
    enabled?: boolean;
    wet?: number;
    /** Where the insert's `"sidechain"` input is fed from; see `EffectSlotBase.sidechain`. Omitted for none. */
    sidechain?: SidechainInputs;
  }>,
): RackSlot {
  const [slot] = normalizeEffects([
    {
      id: options.id,
      enabled: options.enabled ?? true,
      wet: options.wet ?? 1,
      ...(options.sidechain ? { sidechain: options.sidechain } : {}),
      type: "rack",
      patch: options.patch,
      parameters: options.parameters ?? [],
    },
  ]);
  return slot as RackSlot;
}

export const noMacros: readonly EffectMacroSettings[] = Object.freeze([]);
const ranges = {
  filter: { frequency: [20, 20_000], q: [0.1, 20] },
  delay: { delayTime: [0.01, 1], feedback: [0, 0.95] },
  eq: {},
  compressor: { threshold: [-100, 0], ratio: [1, 20], knee: [0, 40], attack: [0, 1], release: [0.001, 5] },
  limiter: { threshold: [-100, 0], release: [0.001, 5] },
  reverb: { preDelay: [0, 1] },
  custom: {},
  rack: {},
} satisfies Record<EffectSlot["type"], Partial<Record<EffectMacroParameter, readonly [number, number]>>>;

/** Only one macro can own a given slot parameter. Removing a slot drops its mappings, and bypassing a slot keeps its macro phase and makes that insert dry. The `[min, max]` a macro can drive for one effect slot's parameter (`wet` is 0 to 1; a custom or rack slot's parameter has the range of its row; Filter `frequency` 20 to 20000 Hz and `q` 0.1 to 20; Delay `delayTime` 0.01 to 1 s and `feedback` 0 to 0.95; Compressor `threshold` -100 to 0 dB, `ratio` 1 to 20, `knee` 0 to 40 dB, `attack` 0 to 1 s and `release` 0.001 to 5 s; Limiter `threshold` -100 to 0 dB and `release` 0.001 to 5 s; Reverb `preDelay` 0 to 1 s, since its `decay` is not audio-rate and has no macro range), or `undefined` when the slot's type has no such parameter. */
export function effectMacroRange(slot: EffectSlot, parameter: EffectMacroParameter): readonly [number, number] | undefined {
  if (parameter === "wet") return [0, 1];
  if (slot.type === "custom" || slot.type === "rack") {
    const row = slot.parameters.find((item) => item.id === parameter);
    return row && [row.min, row.max];
  }
  const parameters: Partial<Record<EffectMacroParameter, readonly [number, number]>> = ranges[slot.type];
  const range = Object.hasOwn(parameters, parameter) ? parameters[parameter] : undefined;
  return range && [range[0], range[1]];
}

function validMapping(effects: readonly EffectSlot[], mapping: EffectMacroSettings["targets"][number]): boolean {
  if (!mapping || typeof mapping.slotId !== "string" || typeof mapping.parameter !== "string") return false;
  const slot = effects.find(({ id }) => id === mapping.slotId);
  const range = slot && effectMacroRange(slot, mapping.parameter);
  return (
    !!range &&
    between(mapping.min, ...range) &&
    between(mapping.max, ...range) &&
    (mapping.scale === undefined ||
      mapping.scale === "linear" ||
      (mapping.scale === "exponential" && Math.fround(mapping.min) > 0 && Math.fround(mapping.max) > 0))
  );
}

/** Drop mappings to removed or replaced slots while retaining unrelated settings. */
export function retainEffectMacroTargets(effects: readonly EffectSlot[], macros: readonly EffectMacroSettings[]): readonly EffectMacroSettings[] {
  if (macros.every(({ targets }) => targets.every((mapping) => validMapping(effects, mapping)))) return macros;
  return Object.freeze(
    macros.map((macro) => {
      const targets = macro.targets.filter((mapping) => validMapping(effects, mapping));
      return targets.length === macro.targets.length ? macro : Object.freeze({ ...macro, targets: Object.freeze(targets) });
    }),
  );
}

/** Validate unique control ownership and copy data before allocating any effect nodes. */
function normalizeEffectMacros(effects: readonly EffectSlot[], macros: readonly EffectMacroSettings[] = noMacros): readonly EffectMacroSettings[] {
  if (macros === noMacros) return noMacros;
  const invalid = () => new RangeError("TrackEffects macros need unique IDs, normalized values, and distinct valid targets.");
  if (!Array.isArray(macros)) throw invalid();
  const ids = new Set<string>();
  const claimed = new Map<string, Set<EffectMacroParameter>>();
  return Object.freeze(
    Array.from(macros, (macro: EffectMacroSettings) => {
      if (
        !macro ||
        typeof macro.id !== "string" ||
        !macro.id.trim() ||
        ids.has(macro.id) ||
        (macro.label !== undefined && typeof macro.label !== "string") ||
        !isMacroValue(macro.value) ||
        !Array.isArray(macro.targets)
      )
        throw invalid();
      ids.add(macro.id);
      const targets = Object.freeze(
        Array.from(macro.targets, (mapping: EffectMacroSettings["targets"][number]) => {
          if (!validMapping(effects, mapping)) throw invalid();
          let parameters = claimed.get(mapping.slotId);
          if (!parameters) claimed.set(mapping.slotId, (parameters = new Set()));
          if (parameters.has(mapping.parameter)) throw invalid();
          parameters.add(mapping.parameter);
          return Object.freeze({
            slotId: mapping.slotId,
            parameter: mapping.parameter,
            min: mapping.min,
            max: mapping.max,
            ...(mapping.scale === undefined ? {} : { scale: mapping.scale }),
          });
        }),
      );
      return Object.freeze({ id: macro.id, ...(macro.label === undefined ? {} : { label: macro.label }), value: macro.value, targets });
    }),
  );
}

export function normalizeEffectPreset(preset: EffectPreset): Required<EffectPreset> {
  if (!preset || (preset.version !== undefined && preset.version !== 1)) throw new RangeError("TrackEffects preset version must be 1.");
  const effects = normalizeEffects(preset.effects);
  return Object.freeze({ version: 1, effects, macros: normalizeEffectMacros(effects, preset.macros) });
}
