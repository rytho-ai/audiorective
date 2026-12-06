/** Pure patch data of a track: a rack insert's and a patch instrument's saved patch, and the parameters it exposes. Loads in Node without Web Audio. */
import { splitRef, validatePatch, type Patch } from "@audiorective/rack";
import { freezeJson } from "./extensions";
import { snapParameterValue, type DeviceParameterRecord } from "./device-parameters";

const PATCH_SUFFIX = "::patch";

/**
 * The device ID of a track's patch instrument, the target of the automation lanes of its exposed parameters (`setParameterAutomation`) and of `setDeviceParameter` on them: the track ID and `::patch`.
 * A track has at most one patch instrument, so the ID needs no slot. A rack insert is addressed as any effect, `effectDeviceId(trackId, slotId)`.
 */
export function patchDeviceId(trackId: string): string {
  return `${trackId}${PATCH_SUFFIX}`;
}

/** The track a `patchDeviceId` names, or `undefined` when `deviceId` is not one (a Project track ID never contains `:`). */
export function splitPatchDeviceId(deviceId: string): Readonly<{ trackId: string }> | undefined {
  if (typeof deviceId !== "string" || !deviceId.endsWith(PATCH_SUFFIX)) return undefined;
  const trackId = deviceId.slice(0, -PATCH_SUFFIX.length);
  return trackId && !trackId.includes(":") ? { trackId } : undefined;
}

/**
 * A patch with the parameters it exposes as device parameters: what a rack insert (`RackSlot`) and a track's patch instrument (`TrackPatch`) save. `patch` is the complete state of the modules,
 * their params and their cables. `parameters` lists the chosen params, one row per `"moduleId.paramName"` (the row `id`), with the range, unit and default the module type gave when the param was exposed;
 * a row's `value` is always the patch's value for that param (the patch is the one place a value is stored).
 */
export type PatchState = Readonly<{
  /** The modules, their params and their cables. */
  patch: Patch;
  /** The exposed params, one row per `"moduleId.paramName"`. */
  parameters: readonly DeviceParameterRecord[];
}>;

/** What `setTrackPatch` takes. */
export type TrackPatchInput = Readonly<{
  /** The patch; see `Patch` in `@audiorective/rack`. A patch instrument needs a `midi-to-cv` module for the notes and an `audio-out` module for the sound. */
  patch: Patch;
  /** The exposed parameters; omitted for none. A row's `value` is replaced by the patch's value. */
  parameters?: readonly DeviceParameterRecord[];
  /** How many voices the modules carry, 1 to 16; default 8. */
  voices?: number;
}>;

/** The patch instrument of a MIDI track: a patch, its exposed parameters and the voices the modules carry. Frozen. Set with `setTrackPatch`. */
export type TrackPatch = PatchState &
  Readonly<{
    /** How many voices the modules carry, 1 to 16. */
    voices: number;
  }>;

/** The voices a patch instrument has when `setTrackPatch` is not told. */
export const DEFAULT_PATCH_VOICES = 8;

/** The most voices a patch instrument can carry (a module's own limit). */
export const MAX_PATCH_VOICES = 16;

const sameRef = (id: string) => splitRef(id);

/** The number the patch states for the param `ref`, or `undefined` when the module is there but the param is left at its default; throws when the module is not in the patch or the value is not a number. */
function patchValue(patch: Patch, ref: string, what: string): number | undefined {
  const at = sameRef(ref)!;
  const module = patch.modules.find((m) => m.id === at.module);
  if (!module) throw new RangeError(`${what} exposes "${ref}", but the patch has no module "${at.module}".`);
  const value = module.params?.[at.name];
  if (value === undefined) return undefined;
  if (typeof value !== "number")
    throw new RangeError(`${what} exposes "${ref}", which is not a number param (a patch value ${JSON.stringify(value)}).`);
  return value;
}

/**
 * Checks `patch` with `validatePatch` and `parameters` (unique `"moduleId.paramName"` ids of modules the patch has, finite ranges, a default inside the range, no `wet` or `enabled`),
 * and returns frozen copies whose row values are the patch's values (a param the patch leaves out takes the row's default). Throws a RangeError naming `what` and the first problem.
 */
export function normalizePatchState(patch: unknown, parameters: unknown, what: string): PatchState {
  const checked = validatePatch(patch);
  if (!checked.ok) throw new RangeError(`${what} has an invalid patch: ${checked.problems[0].message}`);
  const frozen = freezeJson(checked.patch, `${what} patch`) as unknown as Patch;
  const table = parameters === undefined ? [] : parameters;
  if (!Array.isArray(table)) throw new RangeError(`${what} needs parameters as a list of rows.`);
  const ids = new Set<string>();
  const rows = (table as readonly DeviceParameterRecord[]).map((row) => {
    const valid =
      row &&
      typeof row.id === "string" &&
      sameRef(row.id) &&
      typeof row.name === "string" &&
      row.name &&
      Number.isFinite(row.min) &&
      Number.isFinite(row.max) &&
      row.min <= row.max &&
      Number.isFinite(row.default) &&
      row.default >= row.min &&
      row.default <= row.max &&
      (row.step === undefined || row.step === 1) &&
      (row.unit === undefined || typeof row.unit === "string");
    if (!valid)
      throw new RangeError(
        `${what} parameter rows need an id "moduleId.paramName", a name, finite min <= default <= max and a unit that is text when given; found ${JSON.stringify(row)}.`,
      );
    if (ids.has(row.id)) throw new RangeError(`${what} exposes "${row.id}" twice.`);
    ids.add(row.id);
    const value = patchValue(frozen, row.id, what) ?? row.default;
    if (value < row.min || value > row.max)
      throw new RangeError(`${what} parameter "${row.id}" is ${value} in the patch, outside its range ${row.min} to ${row.max}.`);
    return Object.freeze({
      id: row.id,
      name: row.name,
      min: row.min,
      max: row.max,
      default: row.default,
      value,
      ...(row.step === undefined ? {} : { step: row.step }),
      ...(row.unit === undefined ? {} : { unit: row.unit }),
    });
  });
  return Object.freeze({ patch: frozen, parameters: Object.freeze(rows) });
}

/** `state` with the exposed parameter `parameterId` set to `value` in the patch and its row (a stepped parameter snaps like `snapParameterValue`). Throws for a parameter that is not exposed, or a value outside its range. */
export function withPatchParameter(state: PatchState, parameterId: string, value: number): PatchState {
  const row = state.parameters.find((item) => item.id === parameterId);
  if (!row)
    throw new Error(
      `Project patch has no exposed parameter "${parameterId}"; it exposes ${state.parameters.map(({ id }) => `"${id}"`).join(", ") || "none"}.`,
    );
  const applied = snapParameterValue(row, value);
  const at = sameRef(parameterId)!;
  const modules = state.patch.modules.map((module) =>
    module.id === at.module ? Object.freeze({ ...module, params: Object.freeze({ ...module.params, [at.name]: applied }) }) : module,
  );
  return Object.freeze({
    patch: Object.freeze({ ...state.patch, modules: Object.freeze(modules) as unknown as Patch["modules"] }),
    parameters: Object.freeze(state.parameters.map((item) => (item === row ? Object.freeze({ ...item, value: applied }) : item))),
  });
}

/**
 * The state after an edit: `patch` replaces the patch, `parameters` (when given) replaces the rows, and a row whose module the new patch no longer has is dropped; the values of the rows
 * follow the new patch. Throws like `normalizePatchState` for an invalid patch or rows.
 */
export function replacePatch(state: PatchState, patch: unknown, parameters: readonly DeviceParameterRecord[] | undefined, what: string): PatchState {
  const next = validatePatch(patch);
  if (!next.ok) throw new RangeError(`${what} has an invalid patch: ${next.problems[0].message}`);
  const modules = new Set(next.patch.modules.map((module) => module.id));
  const rows = (parameters ?? state.parameters).filter((row) => modules.has(splitRef(row.id)?.module ?? ""));
  return normalizePatchState(next.patch, rows, what);
}

/** Validates what `setTrackPatch` takes into a `TrackPatch`. */
export function normalizeTrackPatch(input: TrackPatchInput): TrackPatch {
  if (!input || typeof input !== "object") throw new RangeError("Project track patch needs { patch, parameters?, voices? }.");
  const voices = input.voices ?? DEFAULT_PATCH_VOICES;
  if (!Number.isInteger(voices) || voices < 1 || voices > MAX_PATCH_VOICES)
    throw new RangeError(`Project track patch voices must be a whole number from 1 to ${MAX_PATCH_VOICES}; got ${voices}.`);
  const state = normalizePatchState(input.patch, input.parameters, "Project track patch");
  return Object.freeze({ ...state, voices });
}
