/**
 * Measures and positions. Pure functions, no audio and no VexFlow.
 *
 * Notes are stored in beats (quarter notes). The score places things in ticks: 48 per quarter note, so a sixteenth is
 * 12 ticks, a 32nd 6, a 64th note 3, and every triplet down to the 32nd triplet (4 ticks) falls on whole ticks too. A tick position counts from the start of the
 * piece, not from the start of a measure.
 *
 * A measure map lists every measure with its start, length and time signature. It is built from the signature the
 * piece starts in and a list of changes, the shape the daw Project's meter map holds. As in the Project, a change
 * starts a new measure where it sits, so a change inside a measure cuts that measure short.
 */

/** Ticks in one quarter note. */
export const TICKS_PER_BEAT = 48;

/** Ticks in the finest value the score writes: a 64th note. Notes from outside snap to this grid (or a triplet one). */
export const GRID = TICKS_PER_BEAT / 16;

export type Signature = readonly [numerator: number, denominator: number];
/** A time signature that starts at a beat; beat 0 sets the signature the piece starts in. */
export type SignatureChange = Readonly<{
  /** Where it starts, in beats. */
  beat: number;
  /** Beats per measure. */
  numerator: number;
  /** The note value of a beat: 1, 2, 4, 8 or 16. */
  denominator: number;
}>;

export type Measure = Readonly<{
  index: number;
  startBeat: number;
  /** Length in quarter notes. Shorter than the signature's own length when a change cuts the measure. */
  beats: number;
  startTick: number;
  ticks: number;
  numerator: number;
  denominator: number;
  /** Ticks in one beat of the meter: a quarter in 3/4, a dotted quarter in 6/8. */
  beatTicks: number;
  /** Beat is a dotted note that holds three subdivisions (6/8, 9/8, 12/8). */
  compound: boolean;
}>;

export type MeasureMap = Readonly<{ measures: readonly Measure[]; totalBeats: number; totalTicks: number }>;

const EPS = 1e-9;
/** Denominators whose measure length is a whole number of ticks. */
const DENOMINATORS = [1, 2, 4, 8, 16];

/** Beats as whole ticks (48 to a quarter note); a fraction of a tick rounds. */
export const toTicks = (beats: number): number => Math.round(beats * TICKS_PER_BEAT);
/** Ticks as beats (the inverse of `toTicks`). */
export const toBeats = (ticks: number): number => ticks / TICKS_PER_BEAT;

/** Does the score lay out this signature? A positive numerator and a denominator of 1, 2, 4, 8 or 16. */
export function supportedSignature(numerator: number, denominator: number): boolean {
  return Number.isInteger(numerator) && numerator > 0 && DENOMINATORS.includes(denominator);
}

/** Compound meters count dotted notes as the beat: 6/8, 9/8, 12/8 (and 6/16 ...). 3/8 stays simple. */
export const isCompound = (numerator: number, denominator: number): boolean => denominator >= 8 && numerator >= 6 && numerator % 3 === 0;

/** Quarter notes in one full measure of the signature. */
export const beatsOf = (numerator: number, denominator: number): number => (numerator * 4) / denominator;

/** The name people use: "4/4". */
export const signatureName = (numerator: number, denominator: number): string => `${numerator}/${denominator}`;

const sameSignature = (a: Signature, b: Signature) => a[0] === b[0] && a[1] === b[1];

function walk(initial: Signature, changes: readonly SignatureChange[], stop: (index: number, beat: number) => boolean): MeasureMap {
  if (!supportedSignature(initial[0], initial[1])) throw new RangeError(`The score does not lay out ${initial[0]}/${initial[1]}.`);
  const later = changes
    .filter((c) => c.beat > EPS)
    .sort((a, b) => a.beat - b.beat)
    .map((c) => {
      if (!supportedSignature(c.numerator, c.denominator)) throw new RangeError(`The score does not lay out ${c.numerator}/${c.denominator}.`);
      return c;
    });
  const measures: Measure[] = [];
  let sig: Signature = initial;
  let beat = 0;
  let next = 0;
  while (!stop(measures.length, beat)) {
    while (next < later.length && later[next].beat <= beat + EPS) {
      sig = [later[next].numerator, later[next].denominator];
      next++;
    }
    const full = beatsOf(sig[0], sig[1]);
    const cut = next < later.length && later[next].beat < beat + full - EPS ? later[next].beat - beat : full;
    const compound = isCompound(sig[0], sig[1]);
    const unit = TICKS_PER_BEAT * (4 / sig[1]);
    measures.push({
      index: measures.length,
      startBeat: beat,
      beats: cut,
      startTick: toTicks(beat),
      ticks: toTicks(beat + cut) - toTicks(beat),
      numerator: sig[0],
      denominator: sig[1],
      beatTicks: compound ? unit * 3 : unit,
      compound,
    });
    beat += cut;
  }
  return { measures, totalBeats: beat, totalTicks: toTicks(beat) };
}

/** A map of exactly `count` measures (at least one). */
export function buildMeasureMap(initial: Signature, changes: readonly SignatureChange[], count: number): MeasureMap {
  return walk(initial, changes, (index) => index >= Math.max(1, count));
}

/** A map of the measures that begin before `totalBeats`; the last one may run past it. At least one measure. */
export function buildMeasureMapFor(initial: Signature, changes: readonly SignatureChange[], totalBeats: number): MeasureMap {
  return walk(initial, changes, (index, beat) => index >= 1 && beat >= totalBeats - EPS);
}

/** `count` measures of one signature. */
export const uniformMap = (initial: Signature, count: number): MeasureMap => buildMeasureMap(initial, [], count);

/** The measure holding a beat; the last measure for a beat at or past the end, undefined before the start. */
export function measureAtBeat(map: MeasureMap, beat: number): Measure | undefined {
  if (!(beat >= -EPS)) return undefined;
  const list = map.measures;
  let found = list[0];
  for (const m of list) {
    if (m.startBeat <= beat + EPS) found = m;
    else break;
  }
  return found;
}

/** The measure holding a tick position; the last measure past the end, undefined before the start. */
export function measureAtTick(map: MeasureMap, tick: number): Measure | undefined {
  if (tick < 0) return undefined;
  const list = map.measures;
  let found = list[0];
  for (const m of list) {
    if (m.startTick <= tick) found = m;
    else break;
  }
  return found;
}

/** Start beat of every measure: the `measureStarts` the repeat helpers take. */
export const measureStarts = (map: MeasureMap): number[] => map.measures.map((m) => m.startBeat);

/** `[from, to)` in beats of a measure. */
export function measureSpan(map: MeasureMap, index: number): readonly [number, number] {
  const m = map.measures[index];
  if (!m) throw new RangeError(`No measure ${index + 1}.`);
  return [m.startBeat, m.startBeat + m.beats];
}

/** `[from, to)` in beats of measures `first` to `last`, both included. */
export function measuresSpan(map: MeasureMap, first: number, last: number): readonly [number, number] {
  return [measureSpan(map, first)[0], measureSpan(map, last)[1]];
}

/** Where a beat sits: its measure and the beats into it, counted in the meter's own beats (dotted quarters in 6/8). */
export function locate(map: MeasureMap, beat: number): { measure: Measure; beatInMeasure: number; meterBeat: number } | undefined {
  const measure = measureAtBeat(map, beat);
  if (!measure) return undefined;
  const beatInMeasure = Math.max(0, beat - measure.startBeat);
  return { measure, beatInMeasure, meterBeat: beatInMeasure / (measure.beatTicks / TICKS_PER_BEAT) };
}

/** The same piece described by the fewest changes: the signature it starts in and where it changes. */
export function describeMeter(map: MeasureMap): { initial: Signature; changes: SignatureChange[] } {
  const first = map.measures[0];
  const initial: Signature = [first.numerator, first.denominator];
  const changes: SignatureChange[] = [];
  let sig = initial;
  for (const m of map.measures.slice(1)) {
    const now: Signature = [m.numerator, m.denominator];
    if (!sameSignature(now, sig)) changes.push({ beat: m.startBeat, numerator: m.numerator, denominator: m.denominator });
    sig = now;
  }
  return { initial, changes };
}

/** Is every measure of the map in this signature? */
export const isThroughout = (map: MeasureMap, numerator: number, denominator: number): boolean =>
  map.measures.every((m) => m.numerator === numerator && m.denominator === denominator && m.beats === beatsOf(numerator, denominator));

/** "4/4" or "4/4, then 6/8 from bar 5" for people and agents. */
export function meterText(map: MeasureMap): string {
  const { initial, changes } = describeMeter(map);
  const parts = [signatureName(initial[0], initial[1])];
  for (const c of changes) parts.push(`${signatureName(c.numerator, c.denominator)} from bar ${measureAtBeat(map, c.beat)!.index + 1}`);
  return parts.join(", ");
}
