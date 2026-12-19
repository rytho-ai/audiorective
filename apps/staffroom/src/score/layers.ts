/**
 * Curve layering: who owns `note.expression`.
 *
 * A note's expression is the sound that plays, so the note owns it. Score owns only the recipe for the
 * notes it manages, and never overwrites a curve it did not write:
 * - On first marking a note, score stores the curve it found (the base) and a hash of what it wrote.
 * - It writes base composed with the marks: pitch adds, gain multiplies.
 * - When the marks go, it hands the base back.
 * - If the note's curve no longer matches the stored hash, someone else wrote it since. Score leaves the
 *   note alone and reports it as detached.
 */
import { expressionFor, type Expression, type NoteLike, type Point, type Technique } from "./technique";

type Curves = Readonly<{ pitch?: readonly Point[]; gain?: readonly Point[] }>;

/** One managed note: the curve found when score took it over, and a hash of the curve score last wrote. */
export type Layer = Readonly<{ clipId: string; manual: Expression | null; wrote: string }>;
/** The layer records of a song, by note ID. Each one names the clip that owns its note. */
export type Layers = Readonly<Record<string, Layer>>;

export type LayerNote = NoteLike;

export type LayerInput = Readonly<{
  clipId: string;
  /** The notes of this clip, with the curves they carry now. */
  notes: readonly LayerNote[];
  /** Technique marks by note ID (marks of notes in other clips are ignored). */
  marks: Readonly<Record<string, Technique>>;
  layers: Layers;
  beatsPerSecond: number;
}>;

export type LayerResult = Readonly<{
  /** The expression each changed note should carry; `undefined` means no curve. Notes not listed stay as they are. */
  writes: ReadonlyMap<string, Expression | undefined>;
  /** The layer records after this pass (the same object when nothing changed). */
  layers: Layers;
  /** Managed notes whose curve someone else changed after score wrote it; score left them alone. */
  detached: readonly string[];
}>;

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

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Times where either curve bends; `mid` adds midpoints, for a product, which curves between breakpoints. */
function grid(a: readonly Point[] | undefined, b: readonly Point[] | undefined, mid: boolean): number[] {
  const times = [...new Set([...(a ?? []), ...(b ?? [])].map((p) => r3(p.time)))].sort((x, y) => x - y);
  if (!mid) return times;
  const out: number[] = [];
  times.forEach((t, i) => {
    out.push(t);
    if (i + 1 < times.length && times[i + 1] - t > 0.004) out.push(r3((t + times[i + 1]) / 2));
  });
  return out;
}

/** Base layer and mark layer together: pitch adds (exact for piecewise-linear curves), gain multiplies. */
export function compose(base: Curves | null | undefined, marks: Curves | undefined): Expression | undefined {
  if (!base) return marks as Expression | undefined;
  if (!marks) return base as Expression;
  const out: Expression = {};
  if (base.pitch || marks.pitch)
    out.pitch = grid(base.pitch, marks.pitch, false).map((t) => ({
      time: t,
      value: Math.round(evalAt(base.pitch, t, 0) + evalAt(marks.pitch, t, 0)),
    }));
  if (base.gain || marks.gain)
    out.gain = grid(base.gain, marks.gain, true).map((t) => ({ time: t, value: r3(evalAt(base.gain, t, 1) * evalAt(marks.gain, t, 1)) }));
  return out;
}

/**
 * The curve cut to a note's length: a curve may only have points from 0 to the note's duration. Points past the end
 * are dropped and the value the curve has at the end is kept. Returns the same object when it already fits.
 */
export function fitToDuration<T extends Curves | undefined>(expression: T, duration: number): T {
  if (!expression) return expression;
  const fit = (points: readonly Point[] | undefined): Point[] | undefined => {
    if (!points || points.every((p) => p.time <= duration + 1e-9)) return points as Point[] | undefined;
    const kept = points.filter((p) => p.time <= duration + 1e-9);
    return kept.at(-1) && kept.at(-1)!.time >= duration - 1e-9 ? kept : [...kept, { time: r3(duration), value: evalAt(points, duration, 0) }];
  };
  const pitch = fit(expression.pitch);
  const gain = fit(expression.gain);
  if (pitch === expression.pitch && gain === expression.gain) return expression;
  return { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}) } as T;
}

/** A short fingerprint of a curve, to tell whether someone else changed it. */
export function curveHash(e: unknown): string {
  const s = JSON.stringify(e ?? null);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** What the marks alone say each note should sound like, including the slide into the next attack and a legato landing. */
function derive(notes: readonly LayerNote[], marks: Readonly<Record<string, Technique>>, bps: number): Map<string, Expression | undefined> {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  const landed = new Set<string>();
  const nextOf = new Map<string, LayerNote>();
  sorted.forEach((n, i) => {
    const next = sorted.slice(i + 1).find((m) => m.start > n.start + 1e-6);
    if (next) nextOf.set(n.id, next);
    if (next && marks[n.id]?.legato) landed.add(next.id);
  });
  return new Map(sorted.map((n) => [n.id, expressionFor(n, marks[n.id], nextOf.get(n.id), landed.has(n.id), bps)]));
}

/** Work out the curve each note of one clip should carry. Pure: nothing is written here. */
export function layerClip(input: LayerInput): LayerResult {
  const { clipId, notes, marks, beatsPerSecond } = input;
  const layers: Record<string, Layer> = { ...input.layers };
  const derived = derive(notes, marks, beatsPerSecond);
  const writes = new Map<string, Expression | undefined>();
  const detached: string[] = [];
  let changed = false;
  for (const n of notes) {
    const d = derived.get(n.id);
    const layer = layers[n.id];
    if (!layer) {
      if (!d) continue; // never managed and nothing to add: not ours
      const manual = (n.expression as Expression | undefined) ?? null;
      const result = fitToDuration(compose(manual, d), n.duration);
      layers[n.id] = { clipId, manual, wrote: curveHash(result) };
      writes.set(n.id, result);
      changed = true;
      continue;
    }
    if (layer.clipId !== clipId) continue; // another clip owns this record
    if (curveHash(n.expression) !== layer.wrote) {
      // Someone else wrote this curve since. With no marks left there is nothing to protect: the curve is theirs now.
      if (d) detached.push(n.id);
      else {
        delete layers[n.id];
        changed = true;
      }
      continue;
    }
    if (!d) {
      writes.set(n.id, fitToDuration(layer.manual ?? undefined, n.duration)); // no marks left: hand the manual curve back
      delete layers[n.id];
      changed = true;
      continue;
    }
    const result = fitToDuration(compose(layer.manual, d), n.duration);
    const wrote = curveHash(result);
    if (wrote !== layer.wrote) {
      layers[n.id] = { clipId, manual: layer.manual, wrote };
      writes.set(n.id, result);
      changed = true;
    }
  }
  return { writes, layers: changed ? layers : input.layers, detached };
}
