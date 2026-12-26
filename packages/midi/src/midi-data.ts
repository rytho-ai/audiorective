/** MIDI value types, shared note validation and indexed interval queries. Times are beats (quarter notes), velocity is 0..1. */

/** One point of a note's expression curve: `time` counts from the note's start in the clip's unit (beats, or seconds in a seconds clip), 0 up to the note's duration. */
export type ExpressionPoint = Readonly<{
  /** From the note's start, 0..`duration`, in the unit of the note's times. */
  time: number;
  /** Cents for a `pitch` curve (-4800..4800), a linear multiplier of the note's level (0 or more) for a `gain` curve, 0 to 1 for a `timbre` curve. */
  value: number;
}>;
/** Per-note curves that move while the note sounds. Points are sorted with unique times; the curve is linear between points, holds the first value before the first point and the last value after the last. */
export type NoteExpression = Readonly<{
  /** Cents added to the note's pitch (and its `detune`) over its length. */
  pitch?: readonly ExpressionPoint[];
  /** Linear multiplier of the note's level over its length; 1 leaves it alone. */
  gain?: readonly ExpressionPoint[];
  /** One free value of the note over its length, 0 to 1 (0 without a curve): such as where a stick lands on a drum head, or MPE's third dimension. The instrument decides what it changes. */
  timbre?: readonly ExpressionPoint[];
}>;

/**
 * One MIDI note. Times are in beats (quarter notes), so notes follow the transport's tempo (in a seconds clip, project seconds).
 * `pitch` is a 12-TET integer; a note between the semitones or off the grid has `detune` and `expression.pitch` (cents) on top of it.
 */
export type MidiNote = Readonly<{
  /** Stable identity; generated when a note is added without one. */
  id: string;
  /** MIDI note number 0-127 (60 is middle C). */
  pitch: number;
  /** 0..1 (MIDI velocity / 127). */
  velocity: number;
  /** Beats from the clip's start; 0 is its first beat (beat 2 of bar 1 is 1). */
  start: number;
  /** Length in beats (0.25 is a 16th note in 4/4). */
  duration: number;
  /** MIDI channel 0-15. Default 0. */
  channel: number;
  /** Cents added to `pitch` for the whole note, -1200..1200. Default 0 (absent). */
  detune?: number;
  /** Curves for pitch (cents), level (linear gain) and timbre (0 to 1) over the note's length. Default none (absent). */
  expression?: NoteExpression;
}>;
/** A note to add: `id` and `channel` may be omitted; `detune` and `expression` are optional. */
export type NoteInit = Omit<MidiNote, "id" | "channel"> & Partial<Pick<MidiNote, "id" | "channel">>;
/** A note inside `clip.edit`: every field but `id` is writable. */
export type DraftNote = { -readonly [K in keyof Omit<MidiNote, "id">]: MidiNote[K] } & {
  /** Immutable note identifier; preserved while editable note fields change. */
  readonly id: string;
};
/** The draft array inside `clip.edit`: existing notes keep their `id`; `push` and `unshift` also take a new note without `id` or `channel` (as `NoteInit`), which get a generated id and channel 0. */
export type NoteDraft = DraftNote[] & {
  /** Appends notes and returns the new count; assigns identifiers to initializers without one. */
  push(...notes: (DraftNote | NoteInit)[]): number;
  /** Prepends notes and returns the new count; assigns identifiers to initializers without one. */
  unshift(...notes: (DraftNote | NoteInit)[]): number;
};
/** A beat interval (a selection, a view window). */
export type MidiRange = Readonly<{
  /** Inclusive boundary in quarter-note beats. */
  start: number;
  /** Exclusive boundary in quarter-note beats. */
  end: number;
}>;
/** Notes with the clip length they sit in, in beats. */
export type MidiData = Readonly<{
  /** Immutable note data in quarter-note beats, with normalized 0..1 velocity. */
  notes: readonly MidiNote[];
  /** Content extent in quarter-note beats. */
  duration: number;
}>;

/** A channel message other than a note (controller, pitch bend, program change, pressure), `beat` from the file's start. */
export type MidiFileEvent = Readonly<{
  /** Event position in quarter-note beats from the file's origin. */
  beat: number;
  /** Raw MIDI message bytes, preserving wire-level channel and controller encoding. */
  data: Uint8Array;
}>;
/** One track chunk of a standard MIDI file. */
export type ParsedMidiTrack = Readonly<{
  /** Position of the chunk in the file (0 is the first, often a tempo-only conductor track). */
  index: number;
  /** The track-name meta event; absent when the track has none. */
  name?: string;
  /** This track's notes (the same objects as in `ParsedMidi.notes`), channels kept. */
  notes: readonly MidiNote[];
  /** This track's controller, pitch-bend, program-change and pressure messages as raw bytes, in file order. */
  events: readonly MidiFileEvent[];
  /** Beats to this track's end-of-track. */
  end: number;
}>;

/** A standard MIDI file. */
export type ParsedMidi = Readonly<{
  /** Every note of every track, in beats from the file's start (ticks / ppq): the file's own tempo is not applied, so the notes follow the transport. */
  notes: readonly MidiNote[];
  /** Beats to the end of the last note or end-of-track. */
  duration: number;
  /** Ticks per quarter note. */
  ppq: number;
  /** The file's tempo map, for display: BPM from a beat on. */
  tempos: readonly Readonly<{
    /** Quarter-note beat position at which this tempo takes effect. */
    beat: number;
    /** Positive tempo in quarter-note beats per minute. */
    bpm: number;
  }>[];
  /** The file's time signatures from a beat on. */
  signatures: readonly Readonly<{
    /** Quarter-note beat position at which this meter takes effect. */
    beat: number;
    /** Number of denominator note values per bar. */
    numerator: number;
    /** Meter note-value denominator; 4 denotes a quarter note. */
    denominator: number;
  }>[];
  /** Every track chunk in file order, each with its name, notes and non-note channel messages. */
  tracks: readonly ParsedMidiTrack[];
}>;

/** What notes play into: a `Sampler` or `WebClapHost` is one; for your own synth, pass an object with these two methods. */
export interface Instrument {
  /**
   * Start `note` (0-127) at audio-context time `options.when` (default now) with `options.velocity` 0..1 (default 1) on `options.channel` 0-15 (default 0).
   * `when` is absolute AudioContext seconds. When the call returns an object with `cancel()` (a `Sampler` voice event, a `WebClapEvent`, a `MidiToCvNote`), a `MidiClip` uses it to revoke a note that has not started.
   */
  noteOn(
    note: number,
    options?: Readonly<{
      /** Normalized strike strength, 0..1; defaults to 1. */
      velocity?: number;
      /** Absolute AudioContext seconds; omitted to start immediately. */
      when?: number;
      /** Zero-based MIDI channel, 0..15; defaults to 0. */
      channel?: number;
      /** Cents added to `note` for the whole hit (a note's `detune`); default 0. */
      detune?: number;
      /** The note's curves with `time` in seconds from `when`: pitch in cents (added to `detune`), gain as a linear multiplier of the level, timbre from 0 to 1. */
      expression?: HitExpression;
    }>,
  ): unknown;
  /**
   * Release `note` at audio-context time `when` (default now). `since` is when the note-on this release answers started: an instrument that tracks its voices releases only the voices that began at or before it, so a note of the same pitch another clip started later keeps sounding.
   */
  noteOff(note: number, when?: number, since?: number): unknown;
  /**
   * Optional: one raw MIDI message (a controller, pitch bend, program change or pressure) at audio-context time `when`. A `MidiClip` with `messages` sends them here; an instrument without it never hears them.
   * Return a `{ cancel(time?) }` event when the message can be withdrawn.
   */
  scheduleMidi?(data: Uint8Array, when: number): unknown;
  /**
   * True when `noteOn` applies `detune` and `expression` itself (`Sampler` and `MidiToCv` do). A `MidiClip` then passes them to `noteOn`; for an instrument without it that has `scheduleMidi`,
   * a note with `detune` or `expression` is sent as MPE-style MIDI messages (see `mpeNoteMessages`) on a channel from 2 to 16.
   * The device must honor RPN 0, because the bend range is set to 48 semitones either side of centre; a `timbre` curve is sent as controller 74 on the note's channel (0 for the other such notes of a clip that has one) and `gain` curves are not sent. An instrument of your own that wants the curves sets this to true and reads them from `noteOn`.
   */
  readonly appliesExpression?: boolean;
}

/** A note's curves as an instrument hears them: points with `time` in seconds from the note's start. */
export type HitExpression = Readonly<{
  /** Cents added to the note's pitch and detune over its length. */
  pitch?: readonly ExpressionPoint[];
  /** Linear multiplier of the note's level over its length. */
  gain?: readonly ExpressionPoint[];
  /** The note's free value over its length, 0 to 1. */
  timbre?: readonly ExpressionPoint[];
}>;

/** A message other than a note, at a beat from the take's start. */
export type MidiTakeEvent = Readonly<{
  /** Take event position in quarter-note beats. */
  beat: number;
  /** Raw non-note MIDI message bytes, including controllers, pitch bend and program changes. */
  data: Uint8Array;
}>;
/** One recorded take. */
export type MidiTake = Readonly<{
  /** Notes in beats from the take's start (at the clock's tempo; 120 BPM when no clock is attached), velocity 0..1. Overlapping note-ons of one channel and pitch pair with note-offs first in, first out; a note-off with no note-on yields no note. Notes still held at the end are closed there; anything played before the start or after the end is left out. Ready for `new MidiClip(take.notes)`. */
  notes: readonly MidiNote[];
  /** Take length in beats. */
  duration: number;
  /** The clock beat at `startTime` when the recorder was attached to a playing clock at the start, else null. */
  startBeat: number | null;
  /** AudioContext seconds of the take's start. */
  startTime: number;
  /** AudioContext seconds of the take's end. */
  endTime: number;
  /** Every other accepted message (controllers, pitch bend, program change) with its beat from the take's start. */
  events: readonly MidiTakeEvent[];
}>;

/** A beat length: "2m" two bars of `barBeats`, "4n" one beat (a quarter note), "8n" half a beat. */
export function noteBeats(value: string, barBeats: number): number {
  const m = /^(\d+(?:\.\d+)?)([mn])$/.exec(value);
  if (!m || !(Number(m[1]) > 0)) throw new RangeError(`MIDI needs a note value such as "4n" or "1m", got "${value}".`);
  return m[2] === "m" ? Number(m[1]) * barBeats : 4 / Number(m[1]);
}

/**
 * Why `note` cannot be a note, or `undefined` when it can: the first failed rule as a short message with no prefix (for example `"pitch must be an integer 0-127"`).
 * Checks the same rules as `MidiClip` and `addNotes`, including `detune` and `expression` against the note's `duration`. Never throws.
 */
export function validateNote(note: NoteInit): string | undefined {
  return noteProblem(note) ?? undefined;
}

/** Why a note is invalid, or null. Callers keep their own error prefix. */
export function noteProblem(note: NoteInit): string | null {
  if (!Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) return "pitch must be an integer 0-127";
  if (!Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) return "velocity must be 0..1";
  if (!Number.isFinite(note.start) || note.start < 0) return "start must be finite beats >= 0";
  if (!Number.isFinite(note.duration) || note.duration < 0) return "duration must be finite beats >= 0";
  if (note.channel !== undefined && (!Number.isInteger(note.channel) || note.channel < 0 || note.channel > 15))
    return "channel must be an integer 0-15";
  if (note.id !== undefined && (typeof note.id !== "string" || !note.id)) return "id must be a non-empty string";
  if (note.detune !== undefined && (typeof note.detune !== "number" || !Number.isFinite(note.detune) || note.detune < -1200 || note.detune > 1200))
    return "detune must be finite cents from -1200 to 1200";
  if (note.expression !== undefined) return expressionProblem(note.expression, note.duration);
  return null;
}

const EXPRESSION_LIMITS = { pitch: [-4800, 4800], gain: [0, Infinity], timbre: [0, 1] } as const;
function expressionProblem(expression: unknown, duration: number): string | null {
  if (typeof expression !== "object" || expression === null || Array.isArray(expression))
    return "expression must be an object with pitch, gain and timbre points";
  for (const [name, points] of Object.entries(expression)) {
    if (name !== "pitch" && name !== "gain" && name !== "timbre") return `expression has an unknown curve "${name}" (use pitch, gain or timbre)`;
    if (points === undefined) continue;
    if (!Array.isArray(points)) return `expression.${name} must be a list of { time, value } points`;
    const [low, high] = EXPRESSION_LIMITS[name];
    let last = -Infinity;
    for (const point of points as unknown[]) {
      if (typeof point !== "object" || point === null || Array.isArray(point)) return `expression.${name} points must be { time, value } objects`;
      const { time, value, ...rest } = point as Record<string, unknown>;
      if (Object.keys(rest).length) return `expression.${name} points hold only time and value`;
      if (typeof time !== "number" || !Number.isFinite(time) || time < 0 || time > duration)
        return `expression.${name} point time must be finite and from 0 to the note's duration`;
      if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high)
        return name === "pitch"
          ? "expression.pitch point value must be finite cents from -4800 to 4800"
          : name === "gain"
            ? "expression.gain point value must be a finite gain of 0 or more"
            : "expression.timbre point value must be from 0 to 1";
      if (!(time > last)) return `expression.${name} point times must be sorted and unique`;
      last = time;
    }
  }
  return null;
}

/**
 * The value of a curve `time` after the note's start: linear between points, the first value before the first point and the last after the last; `fallback` for no points.
 * @param time Time from the note's start, in the same unit as the points (beats, or seconds in a seconds clip).
 */
export function expressionValue(points: readonly ExpressionPoint[] | undefined, time: number, fallback: number): number {
  if (!points || points.length === 0) return fallback;
  if (time <= points[0]!.time) return points[0]!.value;
  const last = points[points.length - 1]!;
  if (time >= last.time) return last.value;
  let i = 1;
  while (points[i]!.time < time) i++;
  const a = points[i - 1]!,
    b = points[i]!;
  return a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time);
}

/** `curve` for the part of a note that starts `offset` into it and lasts `length`: points outside the part are dropped, the value at the new start is inserted, and times count from it. */
function sliceCurve(curve: readonly ExpressionPoint[], offset: number, length: number): readonly ExpressionPoint[] {
  if (offset === 0 && curve[curve.length - 1]!.time <= length) return curve;
  const out: ExpressionPoint[] = [];
  const first = expressionValue(curve, offset, 0);
  if (!curve.some((point) => Math.abs(point.time - offset) < 1e-12)) out.push({ time: 0, value: first });
  for (const point of curve) {
    const time = point.time - offset;
    if (time < -1e-12 || time > length + 1e-12) continue;
    out.push({ time: Math.max(0, Math.min(length, time)), value: point.value });
  }
  return out;
}

/**
 * The expression of the part of a note from `offset` to `offset + length`: what a cut or trimmed note keeps, with the curve value inserted at the new start. `undefined` when the note has none.
 * @param offset Where the part starts, from the note's start, in the unit of the curve times (beats, or seconds in a seconds clip); negative for a part that starts earlier.
 * @param length How long the part is, in the same unit.
 */
export function sliceExpression(expression: NoteExpression | undefined, offset: number, length: number): NoteExpression | undefined {
  if (!expression) return undefined;
  const out: { pitch?: readonly ExpressionPoint[]; gain?: readonly ExpressionPoint[]; timbre?: readonly ExpressionPoint[] } = {};
  if (expression.pitch?.length) out.pitch = sliceCurve(expression.pitch, offset, length);
  if (expression.gain?.length) out.gain = sliceCurve(expression.gain, offset, length);
  if (expression.timbre?.length) out.timbre = sliceCurve(expression.timbre, offset, length);
  return out.pitch || out.gain || out.timbre ? out : undefined;
}

function freezeExpression(expression: NoteExpression): NoteExpression | undefined {
  const curve = (points: readonly ExpressionPoint[] | undefined) =>
    points?.length ? Object.freeze(points.map(({ time, value }) => Object.freeze({ time, value }))) : undefined;
  const pitch = curve(expression.pitch),
    gain = curve(expression.gain),
    timbre = curve(expression.timbre);
  if (!pitch && !gain && !timbre) return undefined;
  return Object.freeze({ ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}), ...(timbre ? { timbre } : {}) });
}

let generated = 0;
/** Validates `notes`, fills ids and channels, and returns them frozen and sorted by start then pitch. */
export function normalizeNotes(notes: readonly NoteInit[], owner: string): readonly MidiNote[] {
  const ids = new Set<string>();
  for (const n of notes) if (typeof n.id === "string" && n.id) ids.add(n.id);
  const seen = new Set<string>();
  const out = notes.map((n) => {
    const problem = noteProblem(n);
    if (problem) throw new RangeError(`${owner} note ${problem}.`);
    let id = n.id;
    if (!id) {
      do id = `note-${++generated}`;
      while (ids.has(id));
      ids.add(id);
    }
    if (seen.has(id)) throw new RangeError(`${owner} notes need unique ids.`);
    seen.add(id);
    const expression = n.expression ? freezeExpression(n.expression) : undefined;
    return Object.freeze({
      id,
      pitch: n.pitch,
      velocity: n.velocity,
      start: n.start,
      duration: n.duration,
      channel: n.channel ?? 0,
      ...(n.detune ? { detune: n.detune } : {}),
      ...(expression ? { expression } : {}),
    });
  });
  out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return Object.freeze(out);
}

const prefixes = new WeakMap<readonly MidiNote[], number[]>();
/** The notes that intersect the inclusive beat interval `range`, including a sustained note that starts before it, for display. `pitches` limits the result to `{ low, high }`, inclusive. Notes must be sorted by start and immutable. */
export function visibleMidiNotes(
  notes: readonly MidiNote[],
  range: MidiRange,
  pitches?: Readonly<{ low: number; high: number }>,
): readonly MidiNote[] {
  let ends = prefixes.get(notes);
  if (!ends) {
    let end = -Infinity;
    ends = notes.map((n) => (end = Math.max(end, n.start + n.duration)));
    prefixes.set(notes, ends);
  }
  const first = (past: (i: number) => boolean) => {
    let lo = 0,
      hi = notes.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (past(m)) hi = m;
      else lo = m + 1;
    }
    return lo;
  };
  const start = first((i) => ends![i] >= range.start),
    stop = first((i) => notes[i].start > range.end),
    out: MidiNote[] = [];
  for (let i = start; i < stop; i++) {
    const n = notes[i];
    if (n.start + n.duration >= range.start && (!pitches || (n.pitch >= pitches.low && n.pitch <= pitches.high))) out.push(n);
  }
  return out;
}
