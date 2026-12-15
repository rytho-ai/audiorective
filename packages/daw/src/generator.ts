/** Pure data and helpers of generated tracks: `defineGenerator`, a track's generator settings and the rules a generated note follows. Loads in Node without Web Audio. */
import { hash01 } from "@audiorective/core";
import type { DeviceParameterRecord } from "./device-parameters";
import { normalizeParameterTable } from "./effect-preset";
import type { TempoMap } from "./tempo-map";

/** Beats in one generator window: the generator is asked for `[k, k + 1)` for whole `k`, in arrangement beats, whatever the tick or loop. */
export const GENERATOR_WINDOW_BEATS = 1;
/** The longest a generated note may last, in beats; a longer one is refused (the generator is asked again for earlier windows to find where a note ends, so the span is bounded). */
export const GENERATOR_MAX_NOTE_BEATS = 16;

/** One parameter of a generator as its definition declares it; `step: 1` marks a whole-number parameter. Same fields as `EffectParameter`. */
export type GeneratorParameter = Readonly<{
  /** Key of the value in `request.values`; not containing `:`. */
  id: string;
  name: string;
  /** Inclusive lower bound in the parameter's units. */
  min: number;
  /** Inclusive upper bound in the parameter's units. */
  max: number;
  /** Value a new track generator starts with, within `min` to `max`. */
  default: number;
  /** 1 for a whole-number parameter, which snaps a set value to the nearest whole step from `min`; omitted for a continuous one. */
  step?: 1;
  /** Unit of the values such as `"hertz"` or `"seconds"`; omitted for a plain number. */
  unit?: string;
}>;

/**
 * A MIDI track's generator as the Project stores it: `generator` names a `GeneratorDefinition` the app gives the Workspace (`WorkspaceOptions.generators`), `seed` makes its
 * randomness repeatable, and `parameters` is the table of its numeric parameters with the song's current values. Build one with `definition.settings(...)`.
 * Its parameters are automatable (`setParameterAutomation(generatorDeviceId(trackId), parameterId, points)`) and `project.setDeviceParameter(generatorDeviceId(trackId), ...)` sets their values.
 */
export type TrackGenerator = Readonly<{
  /** ID of the `GeneratorDefinition` that makes this track's notes; non-empty. */
  generator: string;
  /** Finite number that `request.random` mixes into every random value. */
  seed: number;
  /** The generator's parameters in definition order; IDs are unique and each value lies within its row's `min` to `max`. */
  parameters: readonly DeviceParameterRecord[];
}>;

/** A note of a MIDI clip on another track as a generator sees it: project beats, all of the note (not cut to the window). */
export type GeneratorSongNote = Readonly<{
  /** ID of the track whose clip holds the note. */
  trackId: string;
  /** MIDI note number 0-127. */
  pitch: number;
  /** 0..1. */
  velocity: number;
  /** Project beat where the note starts. */
  start: number;
  /** Length in beats. */
  duration: number;
}>;

/** What a generator may read of the song. Read-only; the same song and window always give the same view. */
export type GeneratorSong = Readonly<{
  /** ID of the track the notes are for. */
  trackId: string;
  /** The song's tempo map: `bpmAtBeat`, `beatToSeconds`, `secondsToBeat`. */
  tempoMap: TempoMap;
  /** Tempo in beats per minute at a project beat. */
  bpmAt(beat: number): number;
  /**
   * The notes of the Arrangement MIDI clips of the song's other tracks that sound at any time in the window, sorted by start then pitch: what a generated part follows (chords, a bass line).
   * A track that has a generator of its own and the Session grid add nothing, and this track's own clips are left out.
   */
  notes: readonly GeneratorSongNote[];
}>;

/** What `generate` is asked: one window of arrangement beats. */
export type GeneratorRequest = Readonly<{
  /** First arrangement beat of the window, a whole number. */
  fromBeat: number;
  /** End of the window, exclusive: `fromBeat + 1`. */
  toBeat: number;
  /** The track generator's seed. */
  seed: number;
  /** Each parameter's value by ID at `fromBeat`: the stored value, or its automation lane sampled at the window start; a stepped parameter is snapped. */
  values: Readonly<Record<string, number>>;
  /** A repeatable number from 0 up to but not including 1, a function of `seed` and `key` alone (`hash01(seed, key)` from `@audiorective/core`). Include the beat in the key for a value that differs per beat. */
  random(key: string | number): number;
  /** The song around the window. */
  song: GeneratorSong;
}>;

/** A note a generator returns. */
export type GeneratedNote = Readonly<{
  /** MIDI note number, an integer 0-127. */
  pitch: number;
  /** Greater than 0 and at most 1. */
  velocity: number;
  /** Project beat where the note starts, from `fromBeat` up to but not including `toBeat`. */
  start: number;
  /** Length in beats: greater than 0, at most 16. */
  duration: number;
}>;

/** An app-defined note generator: what `defineGenerator` returns. Give it to `WorkspaceOptions.generators`; put it on a track with `definition.settings(...)` and `project.setTrackGenerator`. */
export type GeneratorDefinition = Readonly<{
  /** Unique name saved in the song as the track generator's `generator`. */
  id: string;
  /** Display name. */
  name: string;
  /** The parameters a track generator of this definition carries. */
  parameters: readonly GeneratorParameter[];
  /** The notes that start in the window. Must be deterministic: the same request always returns the same notes. */
  generate(request: GeneratorRequest): readonly GeneratedNote[];
  /** Valid track generator settings: every parameter at its default unless `values` names it; `seed` defaults to 0. */
  settings(
    options?: Readonly<{
      /** Finite number mixed into `request.random`; default 0. */
      seed?: number;
      /** Parameter values by ID, each within its range; omitted parameters take their defaults. */
      values?: Readonly<Record<string, number>>;
    }>,
  ): TrackGenerator;
}>;

const reservedId = (id: string) => id.includes(":");

/**
 * Describe an app-defined note generator. `parameters` lists the numeric parameters a track generator carries (IDs unique and without `:`; `min <= default <= max`); `generate` returns the
 * notes that start in one window of arrangement beats. Pass the result in `WorkspaceOptions.generators`, and build the track's settings with `definition.settings({ seed, values })`.
 * `generate` must be deterministic for the same request: use `request.random(key)` for randomness and read nothing else that changes (no `Math.random`, clock or outside state), so the live
 * song, every offline render and a reopened file hear the same notes. Take randomness only from `request.random(key)` and read nothing that can differ between runs: no `Math.random`, `Date.now`, `performance.now`, counters or state kept between calls, and no reading of the Project other than through `request.song`. Two windows are asked independently and in any order.
 * A window is asked once and kept until playback jumps (a start or a seek), so the same window gives the same notes however many ticks or loop passes reach it; a loop wrap asks again for the loop's beats, a seek asks for the beats of its new position, and a tick that spans two beats asks for both.
 * A note that breaks the note rules is dropped with one warning in `workspace.cells.warnings`; a `generate` that throws plays nothing for that window and warns once. Note-offs, stops, seeks and loop ends follow the MIDI clip rules: a note ends at its own end, a loop region's end ends a note still held there, and a stop or seek releases every held note.
 * A generator makes notes, not controllers or pitch bend. The Session view does not use generators (a Session clip plays its own notes, and a track playing a Session clip is not given generated notes). `song` shows clips of the Arrangement only, as they are now: a chord edited while the song plays reaches the windows after the playhead.
 * A parameter change while the song plays is heard from the next beat: notes already started keep their note-off, and the windows after the playhead are asked again. Replacing or removing the generator releases its held notes at once. `renderSession` plays Session scenes, not the Arrangement, so it leaves generators out.
 */
export function defineGenerator(definition: {
  id: string;
  name: string;
  parameters: readonly GeneratorParameter[];
  generate: (request: GeneratorRequest) => readonly GeneratedNote[];
}): GeneratorDefinition {
  if (typeof definition?.id !== "string" || !definition.id.trim() || typeof definition.name !== "string" || !definition.name.trim())
    throw new RangeError("Generator needs a non-empty id and name.");
  const { id } = definition;
  if (typeof definition.generate !== "function") throw new TypeError(`Generator "${id}" needs a generate function.`);
  const table = normalizeParameterTable(
    Array.isArray(definition.parameters) ? definition.parameters.map((parameter) => ({ ...parameter, value: parameter?.default })) : undefined,
    reservedId,
  );
  if (!table)
    throw new RangeError(`Generator "${id}" needs parameters with unique IDs (not containing ":"), a name, and finite min <= default <= max.`);
  const parameters = Object.freeze(table.map(({ value: _value, ...row }) => Object.freeze(row)));
  const generate = definition.generate;
  return Object.freeze({
    id,
    name: definition.name,
    parameters,
    generate: (request) => generate(request),
    settings: (options = {}) => {
      const values = options.values ?? {};
      for (const key of Object.keys(values))
        if (!parameters.some((parameter) => parameter.id === key)) throw new RangeError(`Generator "${id}" has no parameter "${key}".`);
      return normalizeTrackGenerator({
        generator: id,
        seed: options.seed ?? 0,
        parameters: parameters.map((parameter) => ({
          ...parameter,
          value: Object.hasOwn(values, parameter.id) ? values[parameter.id] : parameter.default,
        })),
      });
    },
  });
}

/** A frozen copy of `settings`, or a RangeError naming the problem: a non-empty generator ID, a finite seed and a valid parameter table. */
export function normalizeTrackGenerator(settings: TrackGenerator): TrackGenerator {
  if (
    !settings ||
    typeof settings.generator !== "string" ||
    !settings.generator.trim() ||
    typeof settings.seed !== "number" ||
    !Number.isFinite(settings.seed)
  )
    throw new RangeError("Project track generator needs a non-empty generator ID, a finite seed and a parameter table.");
  const parameters = normalizeParameterTable(settings.parameters, reservedId);
  if (!parameters)
    throw new RangeError(
      `Project track generator "${settings.generator}" needs a parameter table with unique IDs (not containing ":"), a name, finite min <= default <= max and each value within min..max.`,
    );
  return Object.freeze({ generator: settings.generator, seed: settings.seed, parameters });
}

/** The value `parameter` takes for `value`, which an automation lane may have interpolated: kept in its range, and a stepped parameter snapped to the nearest whole step from `min` (a tie goes up). */
export function generatorValue(parameter: Pick<DeviceParameterRecord, "min" | "max" | "step">, value: number): number {
  const kept = Math.min(parameter.max, Math.max(parameter.min, value));
  if (parameter.step !== 1) return kept;
  const snapped = parameter.min + Math.round(kept - parameter.min);
  return snapped > parameter.max ? snapped - 1 : snapped;
}

/** `request.random` for `seed`: `hash01(seed, key)`. */
export const generatorRandom = (seed: number) => (key: string | number) => hash01(seed, key);

/** A generated note that passed the rules, with the beat it ends at. */
export type CheckedNote = Readonly<{ pitch: number; velocity: number; start: number; duration: number }>;

/**
 * The notes a window may hold and what was wrong with the rest: every note needs an integer `pitch` 0-127, a `velocity` above 0 up to 1, a finite `start` from `fromBeat` up to (not including) `toBeat`
 * and a `duration` above 0 up to 16 beats. A note that breaks a rule is dropped and named in `problems`; the other notes of the window are kept. Notes are ordered by start, then pitch.
 */
export function checkGeneratedNotes(
  notes: unknown,
  fromBeat: number,
  toBeat: number,
): Readonly<{ notes: readonly CheckedNote[]; problems: readonly string[] }> {
  if (!Array.isArray(notes))
    return { notes: [], problems: [`generate must return an array of notes, not ${notes === null ? "null" : typeof notes}`] };
  const kept: CheckedNote[] = [];
  const problems: string[] = [];
  notes.forEach((note: GeneratedNote, index) => {
    const bad = (why: string) => problems.push(`note ${index} ${why}`);
    if (!note || typeof note !== "object") return bad("is not an object");
    if (!Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) return bad("needs an integer pitch from 0 to 127");
    if (!Number.isFinite(note.velocity) || note.velocity <= 0 || note.velocity > 1) return bad("needs a velocity above 0 and up to 1");
    if (!Number.isFinite(note.start) || note.start < fromBeat || note.start >= toBeat)
      return bad(`needs a start from ${fromBeat} up to but not including ${toBeat}`);
    if (!Number.isFinite(note.duration) || note.duration <= 0 || note.duration > GENERATOR_MAX_NOTE_BEATS)
      return bad(`needs a duration above 0 and at most ${GENERATOR_MAX_NOTE_BEATS} beats`);
    kept.push(Object.freeze({ pitch: note.pitch, velocity: note.velocity, start: note.start, duration: note.duration }));
  });
  kept.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return { notes: Object.freeze(kept), problems: Object.freeze(problems) };
}
