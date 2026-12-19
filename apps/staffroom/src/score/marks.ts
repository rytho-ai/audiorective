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
export type Point = { time: number; value: number };
export type Expression = { pitch?: Point[]; gain?: Point[] };
export type NoteLike = {
  id: string;
  pitch: number;
  start: number;
  duration: number;
  velocity?: number;
  expression?: Readonly<{ pitch?: readonly Point[]; gain?: readonly Point[] }>;
};

/** How dynamics sound. Unset is the default: velocity for steps and hairpins across notes, a gain curve for a hairpin on one note. */
export type DynamicsMode = "velocity" | "gain" | "both";
/**
 * Song-wide settings that marks may read when they sound. Stored with the marks.
 * `naturalVibrato: false` turns off the vibrato instruments play by themselves on long notes (see `score/vibrato.ts`); unset is on.
 */
export type ScoreSettings = { dynamicsMode?: DynamicsMode; naturalVibrato?: boolean };

export type PropertySchema = Readonly<{
  type: "string" | "integer" | "number" | "boolean" | "array";
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  description?: string;
}>;
/** A small JSON-schema-like description of a mark's data: an object of flat properties (an `array` property is checked for being a list; see `MarkDefinition.check` for its items). Unknown properties are rejected. */
export type DataSchema = Readonly<{ type: "object"; properties?: Readonly<Record<string, PropertySchema>>; required?: readonly string[] }>;

/** A mark as written on the score. A note mark has only `note`; a range mark runs from `note` to `to`. */
export type MarkInstance<D = Record<string, unknown>> = Readonly<{ mark: string; note: string; to?: string; data: D }>;

/** What one mark does to one note's sound. `velocity` is a multiplier. */
export type Contribution = Readonly<{ pitch?: readonly Point[]; gain?: readonly Point[]; velocity?: number }>;

export type SoundContext<D> = Readonly<{
  /** The part's notes in time order (earlier start first; at one start, higher pitch first). */
  notes: readonly NoteLike[];
  /** This mark's instances in this part. */
  instances: readonly MarkInstance<D>[];
  /** Every mark instance in this part, for marks that only make sense together (a hairpin needs the dynamics). */
  all: readonly MarkInstance[];
  beatsPerSecond: number;
  settings: ScoreSettings;
}>;

export type MarkDefinition<D = any> = Readonly<{
  id: string;
  /** `"note"`: keyed by one note. `"range"`: from one note to another in the same part. */
  attachTo: "note" | "range";
  data: DataSchema;
  /** A rule the schema cannot say, such as the shape of a list's items: the reason the data does not fit, or null. Runs after the schema check. */
  check?: (data: D) => string | null;
  /** Per-note contributions, by note ID. Pure: no Project, no audio. Omit for a mark that only reads or draws. */
  sound?: (context: SoundContext<D>) => ReadonlyMap<string, Contribution>;
  /** Short text for agents and for the default drawing. */
  describe: (data: D) => string;
}>;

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
  get(id: string): MarkDefinition | undefined;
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

// ---------------------------------------------------------------- the song's mark data

export type RangeMark = Readonly<{ mark: string; from: string; to: string; data: Readonly<Record<string, unknown>> }>;
/** What a song stores: note marks by note ID then mark ID, range marks, and the song's settings. */
export type MarksData = Readonly<{
  notes: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>>;
  ranges: readonly RangeMark[];
  settings: ScoreSettings;
}>;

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
