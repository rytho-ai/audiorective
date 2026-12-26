/**
 * Layering: who owns `note.expression` and `note.velocity`.
 *
 * A note's expression and velocity are the sound that plays, so the note owns them. Score owns only the recipe
 * for the notes it manages, and never overwrites a value it did not write:
 * - On first marking a note, score stores the curve and velocity it found (the base) and what it wrote.
 * - It writes the base composed with the marks: pitch adds, gain multiplies, velocity is the base times the
 *   marks' multiplier, clamped to 0..1.
 * - When the marks go, it hands the base back.
 * - If the note's curve or velocity no longer matches what score wrote, someone else changed it since. Score
 *   leaves that part of the note alone and reports the note as detached.
 * Curve and velocity are layered independently, so a note can be managed in one and not the other.
 *
 * Natural vibrato (a performance default of the instrument, see `vibrato.ts`) is a layer of its own kind: it is the pitch curve of a
 * long note that has nothing else to say about pitch. It goes on a note only when no mark of the note makes a pitch curve and the
 * note carries no curve of its own (the base); an explicit vibrato, bend or slide mark replaces it on that note. A curve someone
 * else writes over it is theirs from then on, and it is not reported as detached.
 */
import {
  addPitch,
  evalAt,
  instancesIn,
  multiplyGain,
  soundOf,
  type Expression,
  type MarkRegistry,
  type MarksData,
  type NoteLike,
  type Point,
} from "./marks";
import { longEnough, naturalVibratoCurve, type Vibrato } from "./vibrato";

export { evalAt };

type Curves = Readonly<{ pitch?: readonly Point[]; gain?: readonly Point[]; timbre?: readonly Point[] }>;

/** The curve score manages on a note: the curve found when it took over, and a hash of the curve it last wrote. */
export type CurveLayer = Readonly<{ manual: Expression | null; wrote: string }>;
/** The velocity score manages on a note: the velocity found when it took over, and the velocity it last wrote. */
export type VelocityLayer = Readonly<{ base: number; wrote: number }>;
/** One managed note. It names the clip that owns the note; either part may be absent. */
export type Layer = Readonly<{ clipId: string; curve?: CurveLayer; velocity?: VelocityLayer }>;
/** The layer records of a song, by note ID. */
export type Layers = Readonly<Record<string, Layer>>;

export type LayerNote = NoteLike;

export type LayerInput = Readonly<{
  clipId: string;
  /** The notes of this clip, with the curves and velocity they carry now. */
  notes: readonly LayerNote[];
  /** The song's marks (marks of notes in other clips are ignored). */
  marks: MarksData;
  registry: MarkRegistry;
  layers: Layers;
  beatsPerSecond: number;
  /** The vibrato this clip's instrument plays by itself on long notes; absent for none. Off when the song's `naturalVibrato` setting is false. */
  vibrato?: Vibrato;
}>;

export type LayerResult = Readonly<{
  /** The expression each changed note should carry; `undefined` means no curve. Notes not listed stay as they are. */
  writes: ReadonlyMap<string, Expression | undefined>;
  /** The velocity each changed note should carry. Notes not listed stay as they are. */
  velocities: ReadonlyMap<string, number>;
  /** The layer records after this pass (the same object when nothing changed). */
  layers: Layers;
  /** Managed notes whose curve or velocity someone else changed after score wrote it; score left them alone. */
  detached: readonly string[];
}>;

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
/** A velocity from a base and a multiplier: kept inside 0..1. */
export const scaleVelocity = (base: number, multiplier: number) => r4(Math.max(0, Math.min(1, base * multiplier)));

/** Base layer and mark layer together: pitch adds (exact for piecewise-linear curves), gain multiplies, timbre stays the base's (no mark makes one). */
export function compose(base: Curves | null | undefined, marks: Curves | undefined): Expression | undefined {
  if (!base) return marks as Expression | undefined;
  if (!marks) return base as Expression;
  const pitch = addPitch([base.pitch, marks.pitch].filter((c): c is readonly Point[] => !!c));
  const gain = multiplyGain([base.gain, marks.gain].filter((c): c is readonly Point[] => !!c));
  const timbre = base.timbre as Point[] | undefined;
  return { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}), ...(timbre ? { timbre } : {}) };
}

/**
 * The curve cut to a note's length: a curve may only have points from 0 to the note's duration. Points past the end
 * are dropped and the value the curve has at the end is kept. Returns the same object when it already fits.
 * `duration` is the note's length in beats.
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
  const timbre = fit(expression.timbre);
  if (pitch === expression.pitch && gain === expression.gain && timbre === expression.timbre) return expression;
  return { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}), ...(timbre ? { timbre } : {}) } as T;
}

/** A short fingerprint of a curve, to tell whether someone else changed it. */
export function curveHash(e: unknown): string {
  const s = JSON.stringify(e ?? null);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Work out the curve and velocity each note of one clip should carry. Pure: nothing is written here. */
export function layerClip(input: LayerInput): LayerResult {
  const { clipId, notes, beatsPerSecond } = input;
  const ids = new Set(notes.map((n) => n.id));
  const derived = soundOf(input.registry, notes, instancesIn(input.marks, ids), beatsPerSecond, input.marks.settings);
  const layers: Record<string, Layer> = { ...input.layers };
  const writes = new Map<string, Expression | undefined>();
  const velocities = new Map<string, number>();
  const detached = new Set<string>();
  let changed = false;
  for (const n of notes) {
    const d = derived.get(n.id);
    const layer = layers[n.id];
    if (layer && layer.clipId !== clipId) continue; // another clip owns this record
    const marked = d?.expression;
    const base = layer?.curve ? layer.curve.manual : ((n.expression as Expression | undefined) ?? null);
    const natural =
      input.vibrato && !marked?.pitch && !base && longEnough(n.duration, beatsPerSecond)
        ? naturalVibratoCurve(n.duration, beatsPerSecond, input.vibrato)
        : undefined;
    if (!layer && !d && !natural) continue; // never managed and nothing to add: not ours
    let curve = layer?.curve;
    let velocity = layer?.velocity;
    let touched = false;

    // Curve.
    const wantCurve: Expression | undefined = natural ? { pitch: natural, ...(marked?.gain ? { gain: marked.gain } : {}) } : marked; // pitch first: curveHash reads the keys in order
    // Only the default wants a curve here: if someone else rewrote the note's curve, it is theirs, not a conflict to report.
    const onlyNatural = !!natural && !marked;
    if (!curve) {
      if (wantCurve) {
        const manual = (n.expression as Expression | undefined) ?? null;
        const result = fitToDuration(compose(manual, wantCurve), n.duration);
        curve = { manual, wrote: curveHash(result) };
        writes.set(n.id, result);
        touched = true;
      }
    } else if (curveHash(n.expression) !== curve.wrote) {
      // Someone else wrote this curve since. With no marks left there is nothing to protect: the curve is theirs now.
      if (wantCurve && !onlyNatural) detached.add(n.id);
      else {
        curve = undefined;
        touched = true;
      }
    } else if (!wantCurve) {
      writes.set(n.id, fitToDuration(curve.manual ?? undefined, n.duration)); // no marks left: hand the manual curve back
      curve = undefined;
      touched = true;
    } else {
      const result = fitToDuration(compose(curve.manual, wantCurve), n.duration);
      const wrote = curveHash(result);
      if (wrote !== curve.wrote) {
        curve = { manual: curve.manual, wrote };
        writes.set(n.id, result);
        touched = true;
      }
    }

    // Velocity, the same way.
    const wantVelocity = d?.velocity;
    const current = n.velocity ?? 0.8;
    if (!velocity) {
      if (wantVelocity !== undefined) {
        const wrote = scaleVelocity(current, wantVelocity);
        velocity = { base: current, wrote };
        if (wrote !== n.velocity) velocities.set(n.id, wrote);
        touched = true;
      }
    } else if (current !== velocity.wrote) {
      if (wantVelocity !== undefined) detached.add(n.id);
      else {
        velocity = undefined;
        touched = true;
      }
    } else if (wantVelocity === undefined) {
      velocities.set(n.id, velocity.base); // no marks left: hand the base velocity back
      velocity = undefined;
      touched = true;
    } else {
      const wrote = scaleVelocity(velocity.base, wantVelocity);
      if (wrote !== velocity.wrote) {
        velocity = { base: velocity.base, wrote };
        velocities.set(n.id, wrote);
        touched = true;
      }
    }

    if (!touched) continue;
    changed = true;
    if (curve || velocity) layers[n.id] = { clipId, ...(curve ? { curve } : {}), ...(velocity ? { velocity } : {}) };
    else delete layers[n.id];
  }
  return { writes, velocities, layers: changed ? layers : input.layers, detached: [...detached] };
}
