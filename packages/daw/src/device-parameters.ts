/** Pure device-parameter data: the one row shape for WebCLAP devices and built-in effects. Loads in Node without Web Audio. */
import type { EffectSlot } from "./effect-preset";
import { withPatchParameter } from "./rack-patch";

/**
 * What a `Project` stores for one parameter of a WebCLAP device (the device's `parameters` table). `id` is the CLAP parameter id as a decimal string; `min`, `max`,
 * `default` and `value` are in the plug-in's own units (the numbers the plug-in's `text` is made from). `step` is 1 when the plug-in marks the parameter stepped
 * (its values are whole numbers): setting a value on such a parameter snaps it to the nearest whole step from `min` (ties up) and reports the value applied. Absent for a continuous one.
 */
export type DeviceParameterRecord = Readonly<{
  /** CLAP parameter ID as a decimal string, or a built-in parameter key. */
  id: string;
  name: string;
  /** Inclusive lower bound in the plug-in or effect parameter units. */
  min: number;
  /** Inclusive upper bound in the plug-in or effect parameter units. */
  max: number;
  /** Initial parameter value in the same units as min and max. */
  default: number;
  /** Current parameter value in its own units, within the inclusive min..max range. */
  value: number;
  /** 1 for integer-valued parameters, which snap a set value to the nearest whole step from `min`; omitted for continuous values. */
  step?: 1;
  /** Unit of the values for a custom effect parameter, such as `"hertz"` or `"seconds"`; omitted for a plain number and for a WebCLAP parameter. */
  unit?: string;
  /**
   * Set on a row read from a file another application wrote with `unit="normalized"`: `value` is then a fraction (0..1, `min` 0 and `max` 1) of the plug-in's real range, which is
   * unknown until the plug-in loads. A running Workspace maps it into the real range at load and stores a plain row; never set on a row a plug-in reported.
   */
  normalized?: true;
}>;

/**
 * One parameter of a device, the same shape for a WebCLAP plug-in (`kind: "webclap"`, `deviceId` is the device's ID) and a built-in effect (`kind: "effect"`, `deviceId`
 * is `effectDeviceId(trackId, slotId)`). `value` is what is heard now; `id` is what `project.setDeviceParameter` and the `setDeviceParameter` edit take. `unit` names the
 * unit of `min`, `max`, `default` and `value` where one is known (`"hertz"`, `"seconds"`, `"decibel"`, `"normalized"`), absent for a plug-in's own scales, which `text` shows instead.
 * `text` is the display string of `value` (`"+15 ct"`, `"lowpass"`), present while the plug-in is running or for an effect.
 * `id` is the CLAP parameter ID as a string (a plug-in) or `enabled`, `wet`, `mode`, `frequency`, `q` (filter), `delayTime`, `feedback` (delay), `band<i>.frequency|gain|q` (equalizer). `min`, `max`, `default` and `value` are in the row's own units: a plug-in's native scale, or an effect's `unit`. `step: 1` means whole numbers only.
 */
export type DeviceParameter = DeviceParameterRecord &
  Readonly<{
    kind: "webclap" | "effect" | "generator" | "patch";
    /** Known value unit such as hertz, seconds, decibel or normalized; omitted for plug-in-specific scales. */
    unit?: string;
    /** Formatted current value from the live plug-in or effect; omitted when no formatter is available. */
    text?: string;
    /**
     * Set on a choice row (a built-in effect's `enabled`: `off`, `on`; a filter's `mode`: `lowpass`, `highpass`): the labels the parameter can take, where `value` is the index
     * into this list (`min` 0, `max` `choices.length - 1`, `step` 1) and `text` is the current label. A set value may be the label itself. Absent on a numeric row.
     */
    choices?: readonly string[];
  }>;

/** The device ID of a built-in effect: slot IDs are unique only within one track, so the ID joins the track and the slot with `:`. */
export function effectDeviceId(trackId: string, slotId: string): string {
  return `${trackId}:${slotId}`;
}

/** The track and slot a `effectDeviceId` names, or `undefined` when `deviceId` has no `:` (a Project track ID never contains one, so the first `:` splits it). */
export function splitEffectDeviceId(deviceId: string): Readonly<{ trackId: string; slotId: string }> | undefined {
  const at = deviceId.indexOf(":");
  return at > 0 ? { trackId: deviceId.slice(0, at), slotId: deviceId.slice(at + 1) } : undefined;
}

const MIXER_SUFFIX = "::mixer";

/**
 * The device ID of a track's mixer strip, the target of the automation lanes of its `pan` and of each send level (`send:<busId>`): the track ID and `::mixer`. A track's volume
 * has its own curve (`setVolumeAutomation`); `workspace.suspendAutomation` takes this ID with the parameter `volume`.
 */
export function mixerDeviceId(trackId: string): string {
  return `${trackId}${MIXER_SUFFIX}`;
}

const GENERATOR_SUFFIX = "::generator";

/**
 * The device ID of a track's generator, the target of the automation lanes of its parameters (`setParameterAutomation`) and of `setDeviceParameter` on them: the track ID and `::generator`.
 * A track has at most one generator, so the ID needs no slot.
 */
export function generatorDeviceId(trackId: string): string {
  return `${trackId}${GENERATOR_SUFFIX}`;
}

/** The track a `generatorDeviceId` names, or `undefined` when `deviceId` is not one (a Project track ID never contains `:`, so it cannot be the effect slot of another track's ID). */
export function splitGeneratorDeviceId(deviceId: string): Readonly<{ trackId: string }> | undefined {
  if (typeof deviceId !== "string" || !deviceId.endsWith(GENERATOR_SUFFIX)) return undefined;
  const trackId = deviceId.slice(0, -GENERATOR_SUFFIX.length);
  return trackId && !trackId.includes(":") ? { trackId } : undefined;
}

/** The track a `mixerDeviceId` names, or `undefined` when `deviceId` is not one (a Project track ID never contains `:`, so `::mixer` cannot be a slot of another track's ID). */
export function splitMixerDeviceId(deviceId: string): Readonly<{ trackId: string }> | undefined {
  if (typeof deviceId !== "string" || !deviceId.endsWith(MIXER_SUFFIX)) return undefined;
  const trackId = deviceId.slice(0, -MIXER_SUFFIX.length);
  return trackId && !trackId.includes(":") ? { trackId } : undefined;
}

/** The parameters of a track's generator as device-parameter rows (`kind: "generator"`): the table the track stores, with the values the song sets. */
export function generatorParameters(table: readonly DeviceParameterRecord[]): readonly DeviceParameter[] {
  return table.map((row) => Object.freeze({ ...row, kind: "generator" as const }));
}

/** The exposed parameters of a track's patch instrument as device-parameter rows (`kind: "patch"`): the rows the track stores, whose values are the patch's. */
export function patchParameters(table: readonly DeviceParameterRecord[]): readonly DeviceParameter[] {
  return table.map((row) => Object.freeze({ ...row, kind: "patch" as const }));
}

type Spec = Readonly<{
  name: string;
  min: number;
  max: number;
  default: number;
  step?: 1;
  unit?: string;
  /** Labels of a choice row, in value order (`min` 0, `max` the last index). */
  choices?: readonly string[];
  read(slot: EffectSlot): number;
  text?(value: number): string;
}>;

const onOff = (value: number) => (value ? "on" : "off");
const ON_OFF = Object.freeze(["off", "on"]);
const FILTER_MODES = Object.freeze(["lowpass", "highpass"]);
/** The reader of a numeric setting a built-in slot stores under `key`. */
const own = (key: string) => (slot: EffectSlot) => ((slot as unknown as Record<string, number>)[key] as number | undefined) ?? 0;
const band = (slot: EffectSlot, index: number) => (slot.type === "eq" ? slot.bands[index] : undefined);

function specs(slot: EffectSlot): ReadonlyMap<string, Spec> {
  const list: [string, Spec][] = [
    ["enabled", { name: "enabled", min: 0, max: 1, default: 1, step: 1, choices: ON_OFF, read: (s) => (s.enabled ? 1 : 0), text: onOff }],
    ["wet", { name: "wet", min: 0, max: 1, default: 1, unit: "normalized", read: (s) => s.wet }],
  ];
  if (slot.type === "filter") {
    list.push(
      [
        "mode",
        {
          name: "mode",
          min: 0,
          max: 1,
          default: 0,
          step: 1,
          choices: FILTER_MODES,
          read: (s) => (s.type === "filter" && s.mode === "highpass" ? 1 : 0),
          text: (v) => (v ? "highpass" : "lowpass"),
        },
      ],
      ["frequency", { name: "frequency", min: 20, max: 20_000, default: 350, unit: "hertz", read: (s) => (s.type === "filter" ? s.frequency : 0) }],
      ["q", { name: "q", min: 0.1, max: 20, default: 1, read: (s) => (s.type === "filter" ? s.q : 0) }],
    );
  } else if (slot.type === "delay") {
    list.push(
      ["delayTime", { name: "delay time", min: 0.01, max: 1, default: 0.25, unit: "seconds", read: (s) => (s.type === "delay" ? s.delayTime : 0) }],
      ["feedback", { name: "feedback", min: 0, max: 0.95, default: 0.2, read: (s) => (s.type === "delay" ? s.feedback : 0) }],
    );
  } else if (slot.type === "compressor") {
    list.push(
      ["threshold", { name: "threshold", min: -100, max: 0, default: -24, unit: "decibel", read: own("threshold") }],
      ["ratio", { name: "ratio", min: 1, max: 20, default: 4, read: own("ratio") }],
      ["knee", { name: "knee", min: 0, max: 40, default: 6, unit: "decibel", read: own("knee") }],
      ["attack", { name: "attack", min: 0, max: 1, default: 0.003, unit: "seconds", read: own("attack") }],
      ["release", { name: "release", min: 0.001, max: 5, default: 0.25, unit: "seconds", read: own("release") }],
    );
  } else if (slot.type === "limiter") {
    list.push(
      ["threshold", { name: "threshold", min: -100, max: 0, default: -1, unit: "decibel", read: own("threshold") }],
      ["release", { name: "release", min: 0.001, max: 5, default: 0.05, unit: "seconds", read: own("release") }],
    );
  } else if (slot.type === "reverb") {
    list.push(
      ["decay", { name: "decay", min: 0.1, max: 10, default: 1.5, unit: "seconds", read: own("decay") }],
      ["preDelay", { name: "pre-delay", min: 0, max: 1, default: 0.01, unit: "seconds", read: own("preDelay") }],
    );
  } else if (slot.type === "custom" || slot.type === "rack") {
    for (const row of slot.parameters) {
      list.push([
        row.id,
        {
          name: row.name,
          min: row.min,
          max: row.max,
          default: row.default,
          ...(row.step === undefined ? {} : { step: row.step }),
          ...(row.unit === undefined ? {} : { unit: row.unit }),
          read: (s) => (s.type === "custom" || s.type === "rack" ? (s.parameters.find((item) => item.id === row.id)?.value ?? 0) : 0),
        },
      ]);
    }
  } else {
    for (let index = 0; index < slot.bands.length; index++) {
      list.push(
        [
          `band${index}.frequency`,
          { name: `band ${index} frequency`, min: 20, max: 20_000, default: 1000, unit: "hertz", read: (s) => band(s, index)?.frequency ?? 0 },
        ],
        [`band${index}.gain`, { name: `band ${index} gain`, min: -24, max: 24, default: 0, unit: "decibel", read: (s) => band(s, index)?.gain ?? 0 }],
        [`band${index}.q`, { name: `band ${index} q`, min: 0.1, max: 20, default: 1, read: (s) => band(s, index)?.q ?? 0 }],
      );
    }
  }
  return new Map(list);
}

/**
 * The parameters of a built-in effect slot as device-parameter rows: `enabled` (0 or 1) and `wet` (0 to 1) on every effect; `mode` (0 lowpass, 1 highpass), `frequency` (20 to 20000 Hz) and `q`
 * (0.1 to 20) on a filter; `delayTime` (0.01 to 1 s) and `feedback` (0 to 0.95) on a delay; `threshold` (-100 to 0 dB), `ratio` (1 to 20), `knee` (0 to 40 dB), `attack` (0 to 1 s) and `release` (0.001 to 5 s) on a compressor; `threshold` (-100 to 0 dB) and `release` on a limiter; `decay` (0.1 to 10 s) and `preDelay` (0 to 1 s) on a reverb; `band<i>.frequency`, `band<i>.gain` (dB, -24 to 24) and `band<i>.q` on an equalizer; a custom or rack effect lists the rows of its parameter table after `enabled` and `wet`.
 * `default` is the value a new effect of that type starts with.
 */
export function effectSlotParameters(slot: EffectSlot): readonly DeviceParameter[] {
  return [...specs(slot)].map(([id, spec]) => {
    const value = spec.read(slot);
    return Object.freeze({
      id,
      name: spec.name,
      kind: "effect" as const,
      min: spec.min,
      max: spec.max,
      default: spec.default,
      value,
      ...(spec.step === undefined ? {} : { step: spec.step }),
      ...(spec.unit === undefined ? {} : { unit: spec.unit }),
      ...(spec.text ? { text: spec.text(value) } : {}),
      ...(spec.choices ? { choices: spec.choices } : {}),
    });
  });
}

/**
 * Whether an automation lane can drive the effect slot's parameter `parameterId`: every row of `effectSlotParameters` except the switches `enabled` and a filter's `mode`, and a reverb's `decay`,
 * which regenerates the impulse response when it changes and so is not audio-rate.
 */
export function isEffectLaneParameter(slot: EffectSlot, parameterId: string): boolean {
  return parameterId !== "enabled" && !(slot.type === "filter" && parameterId === "mode") && !(slot.type === "reverb" && parameterId === "decay");
}

/**
 * The value a parameter takes when set to `value`: a number from `min` to `max` (inclusive) or a RangeError naming the range. A `step: 1` parameter snaps to the nearest whole step counted
 * from `min` (a tie goes up: 2.5 from 0 is 3), so `53.9` on a stepped parameter from 0 to 127 applies as 54. A value outside the range throws instead of clamping, so a wrong unit stays visible.
 */
export function snapParameterValue(parameter: Pick<DeviceParameterRecord, "id" | "min" | "max" | "step">, value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < parameter.min || value > parameter.max)
    throw new RangeError(`Project device parameter "${parameter.id}" needs a number from ${parameter.min} to ${parameter.max}.`);
  if (parameter.step !== 1) return value;
  const snapped = parameter.min + Math.round(value - parameter.min);
  return snapped > parameter.max ? snapped - 1 : snapped;
}

/**
 * The index of the choice `label` names in a choice row's `choices`, or a RangeError that names the parameter and lists the choices. A number is not a label: the caller
 * checks the type first.
 */
export function choiceIndex(parameterId: string, choices: readonly string[], label: string): number {
  const index = choices.indexOf(label);
  if (index < 0)
    throw new RangeError(`Project device parameter "${parameterId}" takes one of the choices: ${choices.join(", ")}; got ${JSON.stringify(label)}.`);
  return index;
}

/**
 * The slot with one parameter set to `value`, validated like `setTrackEffects` would; a stepped parameter snaps like `snapParameterValue`. On a choice row (`enabled`, a filter's `mode`)
 * `value` may be one of its `choices` labels instead of an index. Throws for a parameter the slot's type does not have (the message lists the ones it has), a value outside its range
 * or a label that is not one of the choices (the message lists them).
 */
export function withEffectParameter(slot: EffectSlot, parameterId: string, value: number | string): EffectSlot {
  const spec = specs(slot).get(parameterId);
  if (!spec)
    throw new Error(
      `Project effect "${slot.id}" has no parameter "${parameterId}"; it has ${[...specs(slot).keys()].map((id) => `"${id}"`).join(", ")}.`,
    );
  if (typeof value === "string" && spec.choices) value = choiceIndex(parameterId, spec.choices, value);
  value = snapParameterValue({ id: parameterId, min: spec.min, max: spec.max, step: spec.step }, value as number);
  if (parameterId === "enabled") return Object.freeze({ ...slot, enabled: value === 1 });
  if (parameterId === "wet") return Object.freeze({ ...slot, wet: value });
  if (slot.type === "filter")
    return Object.freeze({ ...slot, ...(parameterId === "mode" ? { mode: value === 1 ? "highpass" : "lowpass" } : { [parameterId]: value }) });
  if (slot.type === "delay" || slot.type === "compressor" || slot.type === "limiter" || slot.type === "reverb")
    return Object.freeze({ ...slot, [parameterId]: value });
  if (slot.type === "custom")
    return Object.freeze({
      ...slot,
      parameters: Object.freeze(slot.parameters.map((row) => (row.id === parameterId ? Object.freeze({ ...row, value }) : row))),
    });
  if (slot.type === "rack") return Object.freeze({ ...slot, ...withPatchParameter(slot, parameterId, value) });
  const [, index, field] = /^band(\d+)\.(frequency|gain|q)$/.exec(parameterId)!;
  const bands = slot.bands.map((item, at) => (at === Number(index) ? Object.freeze({ ...item, [field]: value }) : item));
  return Object.freeze({ ...slot, bands: Object.freeze(bands) });
}

/** The rows of a WebCLAP device's parameter table as device-parameter rows (no live text); `parameterText` gives the display string of a value when the plug-in is running. */
export function tableParameters(
  table: readonly DeviceParameterRecord[],
  parameterText?: (id: string) => string | undefined,
): readonly DeviceParameter[] {
  return table.map((record) => {
    const text = parameterText?.(record.id);
    const { normalized, ...row } = record;
    return Object.freeze({
      ...row,
      kind: "webclap" as const,
      ...(normalized ? { unit: "normalized" } : {}),
      ...(text === undefined ? {} : { text }),
    });
  });
}

/** Whether two parameter tables hold the same parameters in the same order with the same values (name, range and default included). */
export function sameParameterTables(a: readonly DeviceParameterRecord[], b: readonly DeviceParameterRecord[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((item, index) => {
        const other = b[index];
        return (
          item === other ||
          (item.id === other.id &&
            item.name === other.name &&
            item.min === other.min &&
            item.max === other.max &&
            item.default === other.default &&
            item.value === other.value &&
            item.step === other.step &&
            item.unit === other.unit &&
            item.normalized === other.normalized)
        );
      }))
  );
}

/**
 * `now` with the values of the parameters in `ids` taken from `side`; every other parameter keeps the value it has in `now`. Returns `now` itself when nothing differs.
 * Undo and Redo use it so a step puts back only the parameters it changed, not a value the plug-in moved by itself since.
 */
export function mergeParameterValues(
  now: readonly DeviceParameterRecord[],
  side: readonly DeviceParameterRecord[],
  ids: readonly string[],
): readonly DeviceParameterRecord[] {
  if (!ids.length) return now;
  let changed = false;
  const next = now.map((record) => {
    if (!ids.includes(record.id)) return record;
    const wanted = side.find((item) => item.id === record.id);
    if (!wanted || wanted.value === record.value) return record;
    changed = true;
    return Object.freeze({ ...record, value: wanted.value });
  });
  return changed ? Object.freeze(next) : now;
}
