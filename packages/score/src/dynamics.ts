/**
 * Dynamics as two marks: `dynamic` (pp to ff on a note, meaning "from this note on, in this part") and
 * `hairpin` (a crescendo or diminuendo from one note to another). Both read the same level timeline, so a
 * hairpin starts from the level before it and ends at the next dynamic, or one step up or down when none follows.
 *
 * How a level sounds depends on the song's mode:
 * - unset (default): velocity relative to mf, for steps and hairpins across several notes; a hairpin on a single
 *   note keeps the velocity of its start level and swells with a gain curve on that note.
 * - "velocity": velocity only. A single-note hairpin cannot swell inside the note, so it sounds at its start level.
 * - "gain": a gain curve on every note, swelling inside the note where the level changes; velocity untouched.
 * - "both": velocity and gain each take the square root of the factor, so together they make the whole factor.
 */
import { defineMark, type Contribution, type MarkDefinition, type MarkInstance, type NoteLike, type SoundContext } from "./marks";

/** The dynamic levels a `dynamic` mark takes, from softest to loudest. */
export const LEVELS = ["pp", "p", "mp", "mf", "f", "ff"] as const;
export type Level = (typeof LEVELS)[number];
/**
 * Loudness of each level relative to mf (1). A velocity multiplier in velocity mode, a gain in gain mode.
 * With a base velocity near 0.8 the loudest levels reach the top of the velocity range, which is clamped to 1.
 */
export const LEVEL_FACTOR: Readonly<Record<Level, number>> = { pp: 0.45, p: 0.6, mp: 0.8, mf: 1, f: 1.2, ff: 1.4 };

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

type Owner = "dynamic" | "hairpin" | null;
/** The level a note group starts at, and where it ends up (`end`), when something inside the note changes it. */
export type NoteLevel = Readonly<{ owner: Owner; start: number; end: number; single: boolean }>;

/** One step up or down the scale from a factor (the nearest level first). Stays at the ends. */
function step(factor: number, dir: 1 | -1): number {
  const values = LEVELS.map((l) => LEVEL_FACTOR[l]);
  let at = 0;
  values.forEach((v, i) => {
    if (Math.abs(Math.log(v / factor)) < Math.abs(Math.log(values[at] / factor))) at = i;
  });
  return values[Math.max(0, Math.min(values.length - 1, at + dir))];
}

/** The level of every note of a part: what the dynamics and hairpins written there say, by note ID. */
export function dynamicsTimeline(notes: readonly NoteLike[], all: readonly MarkInstance[]): Map<string, NoteLevel> {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const starts: number[] = [];
  const indexOf = new Map<string, number>();
  for (const n of sorted) {
    if (!starts.length || n.start > starts[starts.length - 1] + 1e-6) starts.push(n.start);
    indexOf.set(n.id, starts.length - 1);
  }
  const dyn = new Map<number, number>();
  for (const i of all) {
    const k = indexOf.get(i.note);
    if (i.mark === "dynamic" && k !== undefined && String(i.data.level) in LEVEL_FACTOR) dyn.set(k, LEVEL_FACTOR[i.data.level as Level]);
  }
  const dynIdx = [...dyn.keys()].sort((a, b) => a - b);
  const hairpins = new Map<number, { end: number; dir: 1 | -1 }>();
  for (const i of all) {
    if (i.mark !== "hairpin" || i.to === undefined) continue;
    const x = indexOf.get(i.note);
    const y = indexOf.get(i.to);
    if (x === undefined || y === undefined) continue;
    hairpins.set(Math.min(x, y), { end: Math.max(x, y), dir: i.data.direction === "diminuendo" ? -1 : 1 });
  }

  const m = starts.length;
  const level: number[] = [];
  const endLevel: number[] = [];
  const single: boolean[] = [];
  const owners: Owner[] = [];
  const inRamp: boolean[] = [];
  let cur = 1;
  let owner: Owner = null;
  let active: { a: number; ie: number; from: number; to: number } | null = null;
  for (let k = 0; k < m; k++) {
    if (dyn.has(k)) {
      cur = dyn.get(k)!;
      owner = "dynamic";
    }
    const hp = hairpins.get(k);
    if (hp) {
      const next = dynIdx.find((j) => j > k);
      const to = next !== undefined ? dyn.get(next)! : step(cur, hp.dir);
      active = { a: k, ie: next !== undefined && next <= hp.end ? next : hp.end, from: cur, to };
      owner = "hairpin";
    } else if (active && k > active.a && k <= active.ie) cur = active.from + ((active.to - active.from) * (k - active.a)) / (active.ie - active.a);
    level[k] = cur;
    owners[k] = owner;
    single[k] = false;
    inRamp[k] = !!active && k >= active.a && k < active.ie;
    endLevel[k] = cur;
    if (active && k === active.a && active.ie === k) {
      single[k] = true;
      endLevel[k] = active.to;
      cur = active.to;
    }
  }
  // Inside a multi-note hairpin a note ends where the next one starts.
  for (let k = 0; k + 1 < m; k++) if (inRamp[k]) endLevel[k] = level[k + 1];
  const out = new Map<string, NoteLevel>();
  for (const n of sorted) {
    const k = indexOf.get(n.id)!;
    out.set(n.id, { owner: owners[k], start: level[k], end: endLevel[k], single: single[k] });
  }
  return out;
}

/** What a note at this level contributes in the song's dynamics mode. */
export function levelSound(level: NoteLevel, duration: number, mode: "velocity" | "gain" | "both" | undefined): Contribution | undefined {
  const swell = mode === "gain" || mode === "both" || (mode === undefined && level.single);
  const velocity = mode === "gain" ? 1 : mode === "both" ? Math.sqrt(level.start) : level.start;
  const g0 = level.start / velocity;
  const g1 = (swell ? level.end : level.start) / velocity;
  const out: { velocity?: number; gain?: { time: number; value: number }[] } = {};
  if (!near(velocity, 1)) out.velocity = velocity;
  if (!near(g0, 1) || !near(g1, 1))
    out.gain = [
      { time: 0, value: r3(g0) },
      { time: r3(duration), value: r3(g1) },
    ];
  return out.velocity !== undefined || out.gain ? out : undefined;
}

function soundFor(owner: "dynamic" | "hairpin") {
  return (c: SoundContext<unknown>): Map<string, Contribution> => {
    const timeline = dynamicsTimeline(c.notes, c.all);
    const out = new Map<string, Contribution>();
    for (const n of c.notes) {
      const level = timeline.get(n.id);
      if (!level || level.owner !== owner) continue;
      const s = levelSound(level, n.duration, c.settings.dynamicsMode);
      if (s) out.set(n.id, s);
    }
    return out;
  };
}

export const dynamic = defineMark<{ level: Level }>({
  id: "dynamic",
  attachTo: "note",
  data: { type: "object", properties: { level: { type: "string", enum: LEVELS } }, required: ["level"] },
  sound: soundFor("dynamic"),
  describe: (d) => d.level,
});

export const hairpin = defineMark<{ direction: "crescendo" | "diminuendo" }>({
  id: "hairpin",
  attachTo: "range",
  data: { type: "object", properties: { direction: { type: "string", enum: ["crescendo", "diminuendo"] } }, required: ["direction"] },
  sound: soundFor("hairpin"),
  describe: (d) => d.direction,
});

export const dynamicsMarks: readonly MarkDefinition[] = [dynamic, hairpin];
