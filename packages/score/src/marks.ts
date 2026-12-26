/**
 * The mark socket. A mark is a thing written on the score that is not a note: an articulation, a dynamic,
 * a guitar technique, a chord symbol. `defineMark` describes one: where it attaches, what data it takes,
 * how it changes the sound (optional) and how to say it in words. Built-in marks and an app's own marks go
 * through the same door, and a registry value (not a global) says which marks a song may use.
 *
 * Sound is a pure function over one part. Contributions of all marks combine per note: pitch curves add,
 * gain curves multiply, velocity multipliers multiply.
 */

/** One point of a curve: `time` in beats from the note's start. */
/** One point of a curve. */
export type Point = {
  /** Where the point sits, in beats from the note's start. */
  time: number;
  /** The curve's value there: cents for a pitch curve, a multiplier for a gain curve, 0 to 1 for a timbre curve. */
  value: number;
};
export type Expression = { pitch?: Point[]; gain?: Point[]; timbre?: Point[] };
/** The note data marks and layering read: what a note needs for its sound, structurally the same as a `MidiClip` note. */
export type NoteLike = {
  /** The note's ID; marks and layer records are keyed by it. */
  id: string;
  /** MIDI note number. */
  pitch: number;
  /** Start, in beats. */
  start: number;
  /** Length, in beats. */
  duration: number;
  /** Velocity from 0 to 1; 0.8 when a note has none. */
  velocity?: number;
  /** The note's own curves over its length: `pitch` in cents, `gain` as a multiplier and `timbre` 0 to 1, `time` in beats from the note's start. */
  expression?: Readonly<{
    /** The pitch curve, in cents. */
    pitch?: readonly Point[];
    /** The gain curve, as a multiplier. */
    gain?: readonly Point[];
    /** The timbre curve, 0 to 1. No mark changes it. */
    timbre?: readonly Point[];
  }>;
};

/** How dynamics sound. Unset is the default: velocity for steps and hairpins across notes, a gain curve for a hairpin on one note. */
export type DynamicsMode = "velocity" | "gain" | "both";
/**
 * Song-wide settings that marks may read when they sound. Stored with the marks.
 * `naturalVibrato: false` turns off the vibrato instruments play by themselves on long notes (see `score/vibrato.ts`); unset is on.
 */
export type ScoreSettings = {
  /** How dynamics sound; unset is the default described on `DynamicsMode`. */
  dynamicsMode?: DynamicsMode;
  /** `false` turns off the vibrato instruments play by themselves on long notes; unset is on. */
  naturalVibrato?: boolean;
};

/** One property of a mark's data. */
export type PropertySchema = Readonly<{
  /** The JSON type the value must have; `array` is checked only for being a list. */
  type: "string" | "integer" | "number" | "boolean" | "array";
  /** The values allowed, when the property is a choice. */
  enum?: readonly (string | number)[];
  /** The smallest number allowed. */
  minimum?: number;
  /** The largest number allowed. */
  maximum?: number;
  /** The most characters a string may have. */
  maxLength?: number;
  /** What the property means, for agents reading the schema. */
  description?: string;
}>;
/** A small JSON-schema-like description of a mark's data: an object of flat properties (an `array` property is checked for being a list; see `MarkDefinition.check` for its items). Unknown properties are rejected. */
export type DataSchema = Readonly<{
  /** Always `"object"`: a mark's data is one flat object. */
  type: "object";
  /** The properties the data may have, by name; any other name is rejected. */
  properties?: Readonly<Record<string, PropertySchema>>;
  /** The names of the properties that must be present. */
  required?: readonly string[];
}>;

/** A mark as written on the score. A note mark has only `note`; a range mark runs from `note` to `to`. */
export type MarkInstance<D = Record<string, unknown>> = Readonly<{
  /** The ID of the mark's definition. */
  mark: string;
  /** The note the mark sits on, or where a range mark starts. */
  note: string;
  /** Where a range mark ends; absent for a note mark. */
  to?: string;
  /** The mark's data, checked against its definition's schema. */
  data: D;
}>;

/** What one mark does to one note's sound. `velocity` is a multiplier. */
export type Contribution = Readonly<{
  /** A pitch curve in cents; contributions of several marks add. */
  pitch?: readonly Point[];
  /** A gain curve as a multiplier; contributions of several marks multiply. */
  gain?: readonly Point[];
  /** A multiplier for the note's velocity; contributions of several marks multiply. */
  velocity?: number;
}>;

/**
 * Something a mark does to the playback, not to a note's own curve: a controller move in the part, or a shape of the tempo
 * for the whole piece. Beats are the beats of the notes the context holds (the playback timeline, repeats already unrolled).
 * The written notes and the written tempo are never changed; a playback project is built from these (see `playedTempo`).
 */
export type PlaybackEvent = ControllerEvent | TempoRampEvent | TempoDipEvent | TempoResetEvent;

/** The controller `controller` (0 to 119) of the part goes to `value` (0 to 127) at `beat`. Sustain is controller 64: 127 is down, 0 is up. */
export type ControllerEvent = Readonly<{
  /** Always `"controller"`. */
  kind: "controller";
  /** Where it happens, in beats. */
  beat: number;
  /** The MIDI controller number, 0 to 119. */
  controller: number;
  /** The new value, 0 to 127. */
  value: number;
}>;
/** From `from` to `to` the tempo moves in a straight line to `factor` times the tempo in force at `from`, and stays there until a `tempo-reset` or a written tempo change. */
export type TempoRampEvent = Readonly<{
  /** Always `"tempo-ramp"`. */
  kind: "tempo-ramp";
  /** Where the ramp starts, in beats. */
  from: number;
  /** Where the ramp ends, in beats. */
  to: number;
  /** The tempo at the end as a multiple of the tempo in force at the start (below 1 slows down). */
  factor: number;
}>;
/** From `from` to `to` the tempo is `factor` times the tempo in force (a hold is below 1), then returns. Overlapping dips do not stack: the slowest wins. */
export type TempoDipEvent = Readonly<{
  /** Always `"tempo-dip"`. */
  kind: "tempo-dip";
  /** Where the dip starts, in beats. */
  from: number;
  /** Where the dip ends, in beats. */
  to: number;
  /** The tempo during the dip as a multiple of the tempo in force. */
  factor: number;
}>;
/** At `beat` the tempo returns to the written tempo in force. */
export type TempoResetEvent = Readonly<{
  /** Always `"tempo-reset"`. */
  kind: "tempo-reset";
  /** Where the written tempo returns, in beats. */
  beat: number;
}>;

/** What a mark's `playback` function reads: one part's notes and this mark's instances in it. */
export type PlaybackContext<D> = Readonly<{
  /** The part's notes in time order (earlier start first; at one start, higher pitch first). */
  notes: readonly NoteLike[];
  /** This mark's instances in this part. */
  instances: readonly MarkInstance<D>[];
  /** Every mark instance in this part. */
  all: readonly MarkInstance[];
  /** The song's settings. */
  settings: ScoreSettings;
}>;

export type SoundContext<D> = Readonly<{
  /** The part's notes in time order (earlier start first; at one start, higher pitch first). */
  notes: readonly NoteLike[];
  /** This mark's instances in this part. */
  instances: readonly MarkInstance<D>[];
  /** Every mark instance in this part, for marks that only make sense together (a hairpin needs the dynamics). */
  all: readonly MarkInstance[];
  /** The tempo, for marks that sound in time (a vibrato's speed). */
  beatsPerSecond: number;
  /** The song's settings. */
  settings: ScoreSettings;
}>;

export type MarkDefinition<D = any> = Readonly<{
  id: string;
  /** `"note"`: keyed by one note. `"range"`: from one note to another in the same part. */
  attachTo: "note" | "range";
  /** The shape of the mark's data. */
  data: DataSchema;
  /** A rule the schema cannot say, such as the shape of a list's items: the reason the data does not fit, or null. Runs after the schema check. */
  check?: (data: D) => string | null;
  /** Per-note contributions, by note ID. Pure: no Project, no audio. Omit for a mark that only reads or draws. */
  sound?: (context: SoundContext<D>) => ReadonlyMap<string, Contribution>;
  /**
   * What the mark does to the playback beyond the notes' own curves: controller moves for the part (a sustain pedal) and shapes of the
   * tempo (a hold, a ritardando). Pure: it returns events and never touches a Project; the binding applies them to the playback copy only.
   * Omit for a mark that does not need them.
   */
  playback?: (context: PlaybackContext<D>) => readonly PlaybackEvent[];
  /** Short text for agents and for the default drawing. */
  describe: (data: D) => string;
}>;

/** Describe a mark for a registry: where it attaches, what data it takes, how it sounds and how to say it in words. Returns the definition unchanged, typed. */
export function defineMark<D = any>(definition: MarkDefinition<D>): MarkDefinition<D> {
  if (!/^[a-z][\w.-]*$/i.test(definition.id)) throw new RangeError(`Mark id "${definition.id}" must be a word such as "staccato" or "app.chord".`);
  if (definition.attachTo !== "note" && definition.attachTo !== "range")
    throw new RangeError(`Mark "${definition.id}" attaches to "note" or "range".`);
  if (definition.data?.type !== "object") throw new RangeError(`Mark "${definition.id}" needs a data schema of type "object".`);
  if (typeof definition.describe !== "function") throw new TypeError(`Mark "${definition.id}" needs a describe function.`);
  return Object.freeze({ ...definition });
}

/** The marks a song may use. A value, so an app adds its own without touching module state. */
export type MarkRegistry = Readonly<{
  /** The definition with this ID, if the registry has it. */
  get(id: string): MarkDefinition | undefined;
  /** Every definition, in the order they were added. */
  list(): readonly MarkDefinition[];
  /** A new registry that also holds these marks. */
  with(...definitions: readonly MarkDefinition[]): MarkRegistry;
}>;

export function createMarkRegistry(definitions: readonly MarkDefinition[] = []): MarkRegistry {
  const map = new Map<string, MarkDefinition>();
  for (const d of definitions) {
    if (map.has(d.id)) throw new RangeError(`Mark "${d.id}" is defined twice.`);
    map.set(d.id, d);
  }
  return {
    get: (id) => map.get(id),
    list: () => [...map.values()],
    with: (...more) => createMarkRegistry([...map.values(), ...more]),
  };
}

/** Why `value` does not fit the schema, or null when it does. */
export function validateData(schema: DataSchema, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "data must be an object";
  const props = schema.properties ?? {};
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!(key in props)) return `unknown property "${key}"`;
  for (const key of schema.required ?? []) if (record[key] === undefined) return `"${key}" is required`;
  for (const [key, spec] of Object.entries(props)) {
    const v = record[key];
    if (v === undefined) continue;
    const okType =
      spec.type === "string"
        ? typeof v === "string"
        : spec.type === "boolean"
          ? typeof v === "boolean"
          : spec.type === "array"
            ? Array.isArray(v)
            : spec.type === "integer"
              ? Number.isInteger(v)
              : typeof v === "number" && Number.isFinite(v);
    if (!okType) return `"${key}" must be ${spec.type === "integer" || spec.type === "array" ? `an ${spec.type}` : `a ${spec.type}`}`;
    if (spec.enum && !spec.enum.includes(v as string | number)) return `"${key}" must be one of ${spec.enum.join(", ")}`;
    if (typeof v === "number" && spec.minimum !== undefined && v < spec.minimum) return `"${key}" must be at least ${spec.minimum}`;
    if (typeof v === "number" && spec.maximum !== undefined && v > spec.maximum) return `"${key}" must be at most ${spec.maximum}`;
    if (typeof v === "string" && spec.maxLength !== undefined && v.length > spec.maxLength)
      return `"${key}" must be at most ${spec.maxLength} characters`;
  }
  return null;
}

/** A value the property accepts: the first choice, the smallest allowed number, or a placeholder of the right type. */
function sampleOf(spec: PropertySchema): unknown {
  if (spec.enum) return spec.enum[0];
  if (spec.type === "string") return "text";
  if (spec.type === "boolean") return true;
  if (spec.type === "array") return [];
  return spec.minimum !== undefined && spec.minimum > 0 ? spec.minimum : 1;
}

/**
 * What a caller needs to correct a wrong data object for `def`: the properties it accepts (each with its type, choices and whether it is required)
 * and one valid data object. Pure; the binding appends it to the errors of `score.setMark`.
 */
export function describeMarkData(def: MarkDefinition): { accepted: string; example: Record<string, unknown> } {
  const props = Object.entries(def.data.properties ?? {});
  if (!props.length) return { accepted: "no data (leave data out)", example: {} };
  const required = new Set(def.data.required ?? []);
  const accepted = props
    .map(
      ([name, spec]) =>
        `${name} (${[spec.enum ? `one of ${spec.enum.join(", ")}` : spec.type, required.has(name) ? "required" : "optional"].join("; ")})`,
    )
    .join(", ");
  const example = Object.fromEntries(props.filter(([name]) => required.has(name)).map(([name, spec]) => [name, sampleOf(spec)]));
  return { accepted, example };
}

// ---------------------------------------------------------------- the song's mark data

export type RangeMark = Readonly<{ mark: string; from: string; to: string; data: Readonly<Record<string, unknown>> }>;
/** What a song stores: note marks by note ID then mark ID, range marks, and the song's settings. */
export type MarksData = Readonly<{
  notes: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>>;
  ranges: readonly RangeMark[];
  settings: ScoreSettings;
}>;

/** A song's marks with nothing on it. */
export const emptyMarks = (): MarksData => ({ notes: {}, ranges: [], settings: {} });

/** Set (`data`) or clear (`null`) a note mark on several notes. */
export function withNoteMark(marks: MarksData, noteIds: readonly string[], mark: string, data: Readonly<Record<string, unknown>> | null): MarksData {
  const notes: Record<string, Record<string, Readonly<Record<string, unknown>>>> = {};
  for (const [id, m] of Object.entries(marks.notes)) notes[id] = { ...m };
  for (const id of noteIds) {
    const own = notes[id] ?? {};
    if (data) own[mark] = { ...data };
    else delete own[mark];
    if (Object.keys(own).length) notes[id] = own;
    else delete notes[id];
  }
  return { ...marks, notes };
}

/** Set or clear a range mark from one note to another. The same mark on the same two notes is replaced. */
export function withRangeMark(marks: MarksData, mark: string, from: string, to: string, data: Readonly<Record<string, unknown>> | null): MarksData {
  const ranges = marks.ranges.filter((r) => !(r.mark === mark && r.from === from && r.to === to));
  if (data) ranges.push({ mark, from, to, data: { ...data } });
  return { ...marks, ranges };
}

/** Drop marks whose note is gone; a range goes when either end goes. Returns the same object when nothing is dropped. */
export function sweepMarks(marks: MarksData, alive: (noteId: string) => boolean): { marks: MarksData; dropped: number } {
  const gone = Object.keys(marks.notes).filter((id) => !alive(id));
  const ranges = marks.ranges.filter((r) => alive(r.from) && alive(r.to));
  const dropped = gone.length + (marks.ranges.length - ranges.length);
  if (!dropped) return { marks, dropped };
  const notes: Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>> = {};
  for (const [id, m] of Object.entries(marks.notes)) if (alive(id)) notes[id] = m;
  return { marks: { ...marks, notes, ranges }, dropped };
}

/** Every mark instance whose note (both ends, for a range) is among `ids`. */
export function instancesIn(marks: MarksData, ids: ReadonlySet<string>): MarkInstance[] {
  const out: MarkInstance[] = [];
  for (const [note, byMark] of Object.entries(marks.notes))
    if (ids.has(note)) for (const [mark, data] of Object.entries(byMark)) out.push({ mark, note, data });
  for (const r of marks.ranges) if (ids.has(r.from) && ids.has(r.to)) out.push({ mark: r.mark, note: r.from, to: r.to, data: r.data });
  return out;
}

// ---------------------------------------------------------------- combining sound

/** What the marks of one part ask of the playback: every `playback` event of every mark instance, in the order the marks were added. */
export function playbackOf(
  registry: MarkRegistry,
  notes: readonly NoteLike[],
  instances: readonly MarkInstance[],
  settings: ScoreSettings = {},
): PlaybackEvent[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  const out: PlaybackEvent[] = [];
  const byMark = new Map<string, MarkInstance[]>();
  for (const inst of instances) byMark.set(inst.mark, [...(byMark.get(inst.mark) ?? []), inst]);
  for (const [id, list] of byMark) {
    const def = registry.get(id);
    if (def?.playback) out.push(...def.playback({ notes: sorted, instances: list, all: instances, settings }));
  }
  return out;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The value of a piecewise-linear curve at `t`, or `neutral` when there is no curve. */
export function evalAt(points: readonly Point[] | undefined, t: number, neutral: number): number {
  if (!points?.length) return neutral;
  if (t <= points[0].time) return points[0].value;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].time <= t) {
      const a = points[i];
      const b = points[i + 1];
      return b ? a.value + ((t - a.time) / (b.time - a.time)) * (b.value - a.value) : a.value;
    }
  }
  return neutral;
}

/** Times where any curve bends; `mid` adds midpoints, for a product, which curves between breakpoints. */
function grid(curves: readonly (readonly Point[])[], mid: boolean): number[] {
  const times = [...new Set(curves.flatMap((c) => c.map((p) => r3(p.time))))].sort((x, y) => x - y);
  if (!mid) return times;
  const out: number[] = [];
  times.forEach((t, i) => {
    out.push(t);
    if (i + 1 < times.length && times[i + 1] - t > 0.004) out.push(r3((t + times[i + 1]) / 2));
  });
  return out;
}

/** Pitch curves add (exact for piecewise-linear curves). One curve is returned as it is. */
export function addPitch(curves: readonly (readonly Point[])[]): Point[] | undefined {
  if (curves.length < 2) return curves[0] ? [...curves[0]] : undefined;
  return grid(curves, false).map((t) => ({ time: t, value: Math.round(curves.reduce((sum, c) => sum + evalAt(c, t, 0), 0)) }));
}

/** Gain curves multiply. One curve is returned as it is. */
export function multiplyGain(curves: readonly (readonly Point[])[]): Point[] | undefined {
  if (curves.length < 2) return curves[0] ? [...curves[0]] : undefined;
  return grid(curves, true).map((t) => ({ time: t, value: r3(curves.reduce((product, c) => product * evalAt(c, t, 1), 1)) }));
}

/** What the marks together say one note should sound like. */
export type Sound = Readonly<{ expression?: Expression; velocity?: number }>;

/**
 * What the marks of one part say each note should sound like: every mark's contributions, combined
 * (pitch adds, gain multiplies, velocity multiplies). Only notes some mark touches are in the result.
 */
export function soundOf(
  registry: MarkRegistry,
  notes: readonly NoteLike[],
  instances: readonly MarkInstance[],
  beatsPerSecond: number,
  settings: ScoreSettings = {},
): Map<string, Sound> {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  const pitch = new Map<string, Point[][]>();
  const gain = new Map<string, Point[][]>();
  const velocity = new Map<string, number>();
  const byMark = new Map<string, MarkInstance[]>();
  for (const inst of instances) byMark.set(inst.mark, [...(byMark.get(inst.mark) ?? []), inst]);
  for (const [id, list] of byMark) {
    const def = registry.get(id);
    if (!def?.sound) continue;
    const result = def.sound({ notes: sorted, instances: list, all: instances, beatsPerSecond, settings });
    for (const [note, c] of result) {
      if (c.pitch?.length) pitch.set(note, [...(pitch.get(note) ?? []), [...c.pitch]]);
      if (c.gain?.length) gain.set(note, [...(gain.get(note) ?? []), [...c.gain]]);
      if (c.velocity !== undefined) velocity.set(note, (velocity.get(note) ?? 1) * c.velocity);
    }
  }
  const out = new Map<string, Sound>();
  for (const n of sorted) {
    const p = addPitch(pitch.get(n.id) ?? []);
    const g = multiplyGain(gain.get(n.id) ?? []);
    const v = velocity.get(n.id);
    if (!p && !g && v === undefined) continue;
    out.set(n.id, {
      ...(p || g ? { expression: { ...(p ? { pitch: p } : {}), ...(g ? { gain: g } : {}) } } : {}),
      ...(v !== undefined ? { velocity: v } : {}),
    });
  }
  return out;
}
