import type { BeatTiming } from "@audiorective/core";
import type { SongFold } from "./song-clock";
import type { TimeSignature } from "./types";

/** A time signature that takes over at a beat of the quarter-note axis. A change starts a new bar where it sits, so a change inside a bar cuts that bar short. */
export type MeterChange = Readonly<{
  /** Quarter-note beat where the signature starts; greater than 0 (the starting signature is `clock.meter`). */
  beat: number;
  /** Positive integer count of denominator notes per bar. */
  numerator: number;
  /** Positive integer note value of one counted beat; 4 is a quarter note, 8 an eighth. */
  denominator: number;
}>;

/** The bar that holds a beat. Bars count from 0 here, as `LinearBarRuler` does; add 1 to display them. */
export type BarReading = Readonly<{
  /** Zero-based bar number, counted through every signature change. Negative before beat 0 (a count-in). */
  bar: number;
  /** Quarter-note beat where this bar starts. */
  barStart: number;
  /** Quarter-note beat where this bar ends: the next bar line, or the beat of a signature change that cuts the bar short. */
  barEnd: number;
  /** Quarter-note beats since `barStart`. */
  beatInBar: number;
  /** Counted beats in this bar's signature. */
  numerator: number;
  /** Note value of one counted beat in this bar's signature. */
  denominator: number;
}>;

/**
 * Where the bar lines of a transport are, on its quarter-note beat axis. `Clock.bars` is one; `BarMap` makes one from a starting signature and its changes.
 * Anything that thinks in bars (a ruler, a quantized launch, a metronome) asks this and never assumes a fixed bar length.
 */
export interface BarLines {
  /** The bar holding `beat`: its number, its start and end, and the signature in force there. */
  barAt(beat: number): BarReading;
  /** The first bar line at or after `beat`. With `every` above 1, only a line that starts a bar whose number is a multiple of `every` counts (`every: 2` is "2m"). Default 1. */
  ceilToBar(beat: number, every?: number): number;
  /** The beat `bars` whole bars after `beat`, keeping `beat`'s place in its bar: a length of `bars` bars measured where it starts. `bars` is a non-negative integer. */
  advanceBars(beat: number, bars: number): number;
}

const EPS = 1e-9;

type Segment = Readonly<{ beat: number; numerator: number; denominator: number; startBar: number; barBeats: number }>;

const validPart = (value: number) => Number.isInteger(value) && value >= 1;

/**
 * Bar arithmetic over a starting signature and its changes, on the quarter-note axis. Every `Clock` builds one from `clock.meter` and `clock.meterChanges`
 * (`clock.meterMap`). Before beat 0 the starting signature continues backwards, so a count-in has bars too. Bars and beats do not depend on the tempo.
 */
export class BarMap implements BarLines {
  /** The signature in force from beat 0. */
  readonly initial: TimeSignature;
  /** The changes in beat order, frozen. */
  readonly changes: readonly MeterChange[];
  private readonly segments: readonly Segment[];

  constructor(initial: TimeSignature, changes: readonly MeterChange[] = []) {
    if (!validPart(initial[0]) || !validPart(initial[1])) {
      throw new RangeError(`Meter must be [numerator, denominator] positive integers, got [${initial[0]}, ${initial[1]}].`);
    }
    const ordered = changes
      .map(({ beat, numerator, denominator }) => Object.freeze({ beat, numerator, denominator }))
      .sort((a, b) => a.beat - b.beat);
    ordered.forEach((step, index) => {
      if (!Number.isFinite(step.beat) || step.beat <= 0 || !validPart(step.numerator) || !validPart(step.denominator)) {
        throw new RangeError("Meter changes need a beat above 0 and positive integer numerators and denominators.");
      }
      if (index > 0 && step.beat === ordered[index - 1]!.beat) throw new RangeError("Meter changes need unique beats.");
    });
    this.initial = Object.freeze([initial[0], initial[1]] as const) as TimeSignature;
    this.changes = Object.freeze(ordered);
    const segments: Segment[] = [
      Object.freeze({ beat: 0, numerator: initial[0], denominator: initial[1], startBar: 0, barBeats: (initial[0] * 4) / initial[1] }),
    ];
    for (const change of ordered) {
      const last = segments[segments.length - 1]!;
      const bars = Math.ceil((change.beat - last.beat) / last.barBeats - EPS);
      segments.push(Object.freeze({ ...change, startBar: last.startBar + bars, barBeats: (change.numerator * 4) / change.denominator }));
    }
    this.segments = Object.freeze(segments);
  }

  private segmentAt(beat: number): { segment: Segment; index: number } {
    let index = 0;
    for (let i = 1; i < this.segments.length; i++) {
      if (this.segments[i]!.beat <= beat + EPS) index = i;
      else break;
    }
    return { segment: this.segments[index]!, index };
  }

  /** The bar holding `beat` (finite; negative beats extend the starting signature backwards). */
  barAt(beat: number): BarReading {
    if (!Number.isFinite(beat)) throw new RangeError(`Bar lookup needs a finite beat, got ${beat}.`);
    const { segment, index } = this.segmentAt(beat);
    const whole = Math.floor((beat - segment.beat) / segment.barBeats + EPS);
    const barStart = segment.beat + whole * segment.barBeats;
    const next = this.segments[index + 1];
    const barEnd = next && next.beat < barStart + segment.barBeats - EPS ? next.beat : barStart + segment.barBeats;
    return {
      bar: segment.startBar + whole,
      barStart,
      barEnd,
      beatInBar: Math.max(0, beat - barStart),
      numerator: segment.numerator,
      denominator: segment.denominator,
    };
  }

  /** The first bar line at or after `beat`; see {@link BarLines.ceilToBar}. */
  ceilToBar(beat: number, every = 1): number {
    if (!Number.isInteger(every) || every < 1) throw new RangeError(`Bar quantization needs a whole number of bars, got ${every}.`);
    const first = this.barAt(beat);
    let line = first.beatInBar > EPS ? first.barEnd : first.barStart;
    for (let guard = 0; guard < every; guard++) {
      const reading = this.barAt(line);
      if (((reading.bar % every) + every) % every === 0) return reading.barStart;
      line = reading.barEnd;
    }
    return line;
  }

  /** The beat `bars` whole bars after `beat`; see {@link BarLines.advanceBars}. */
  advanceBars(beat: number, bars: number): number {
    if (!Number.isInteger(bars) || bars < 0) throw new RangeError(`Bar length needs a non-negative whole number of bars, got ${bars}.`);
    const start = this.barAt(beat);
    let line = start.barStart;
    for (let i = 0; i < bars; i++) line = this.barAt(line).barEnd;
    return bars === 0 ? beat : Math.min(line + start.beatInBar, this.barAt(line).barEnd);
  }
}

/** Searches the folded axis in windows this long (in beats), widening until a bar line turns up. */
const SEARCH_WINDOW = 256;

/**
 * Bar lines of a transport whose beats are mapped onto song beats by `fold` (a looped arrangement: the transport runs on past the loop end while the song position wraps back).
 * The bar number and place in the bar at a transport beat are those of the song beat it plays; a bar is cut where the loop wraps, and a quantized line is the first transport beat that
 * plays a bar line of the song. Without a fold (`fold()` returns `undefined`) it is `lines` itself.
 */
export function foldBars(lines: BarLines, fold: () => SongFold | undefined): BarLines {
  return {
    barAt(beat) {
      const folded = fold();
      const segments = folded?.segments(beat, beat + 1);
      let first = segments?.[0];
      if (!folded || !first) return lines.barAt(beat);
      // A beat a rounding error short of a wrap is the wrap: read the segment after it. Otherwise the last song beat before the loop end rounds up
      // to a bar line past it, and the wrap's downbeat is counted twice, once at `beat` and once at the wrap itself.
      if (segments![1] && first.transportEnd - beat < EPS) first = segments![1];
      const at = Math.max(beat, first.transportStart);
      const song = first.beatStart;
      const reading = lines.barAt(song);
      const length = reading.barEnd - song;
      const cut = folded.segments(at, at + length)[0];
      return {
        ...reading,
        barStart: at - reading.beatInBar,
        barEnd: cut && cut.transportEnd < at + length ? cut.transportEnd : at + length,
      };
    },
    ceilToBar(beat, every = 1) {
      const folded = fold();
      if (!folded) return lines.ceilToBar(beat, every);
      for (let size = SEARCH_WINDOW; size <= SEARCH_WINDOW * 4 ** 6; size *= 4) {
        let last: { beatStart: number; beatEnd: number } | undefined;
        for (const segment of folded.segments(beat, beat + size)) {
          const line = lines.ceilToBar(segment.beatStart, every);
          if (line < segment.beatEnd) return segment.transportStart + (line - segment.beatStart);
          // The same stretch of the song again: a loop that holds no such line, however often it plays.
          if (last && Math.abs(segment.beatStart - last.beatStart) < EPS && Math.abs(segment.beatEnd - last.beatEnd) < EPS)
            return lines.ceilToBar(beat, every);
          last = segment;
        }
      }
      return lines.ceilToBar(beat, every);
    },
    advanceBars(beat, bars) {
      const folded = fold();
      const song = folded?.segments(beat, beat + 1)[0]?.beatStart ?? beat;
      return beat + (lines.advanceBars(song, bars) - song);
    },
  };
}

/** Which note value counts as one pulse of a bar. `"beat"` is one denominator note (6/8 pulses on every eighth); `"compound"` groups a compound meter in threes (6/8 pulses on the dotted quarter); a number is a pulse length in quarter-note beats. */
export type ClickPulse = "beat" | "compound" | number;

/** Options of {@link clickPoints}, `Clock.clicks`, `LinearBarWindow.clicks` and {@link countInClicks}. */
export interface ClickOptions {
  /** What one pulse is; default `"beat"`. */
  pulse?: ClickPulse;
}

/** A pulse of a bar (a metronome click): where it falls and how strong it is. */
export interface Click {
  /** Quarter-note beat of the click on the transport axis. */
  beat: number;
  /** Absolute AudioContext seconds: pass directly to `start(when)` or `trigger({ when })`. */
  when: number;
  /** Zero-based bar number, as `BarReading.bar`. Negative in a count-in. */
  bar: number;
  /** Zero-based index of this pulse in its bar. */
  pulse: number;
  /** How many pulses this bar has (fewer when a signature change cuts the bar short). */
  pulses: number;
  /** True for the first pulse of a bar: the accent. */
  downbeat: boolean;
  /** The bar's signature. */
  numerator: number;
  /** The bar's signature. */
  denominator: number;
}

/** Length of one pulse, in quarter-note beats, for a bar of `numerator`/`denominator`. */
export function pulseBeats(numerator: number, denominator: number, pulse: ClickPulse = "beat"): number {
  if (typeof pulse === "number") {
    if (!Number.isFinite(pulse) || pulse <= 0) throw new RangeError(`Click pulse must be a finite number > 0 or "beat" or "compound", got ${pulse}.`);
    return pulse;
  }
  if (pulse !== "beat" && pulse !== "compound")
    throw new RangeError(`Click pulse must be "beat", "compound" or a length in beats, got ${String(pulse)}.`);
  const unit = 4 / denominator;
  return pulse === "compound" && denominator >= 8 && numerator > 3 && numerator % 3 === 0 ? unit * 3 : unit;
}

/**
 * The clicks (pulses of every bar) in the half-open beat range `[startBeat, endBeat)`, in order, each at the audio time `timeline.beatToTime(beat)` gives, so a tempo change is followed.
 * A pulse falls every `pulse` beats from each bar line while the bar lasts; the first is the downbeat. Like `gridPoints`, a click belongs to exactly one window of a transport,
 * so iterate it per tick window and nothing is scheduled twice. `timeline` is any `BeatTiming`: a clock's `timeline`, or the `timing` a scheduler receives.
 */
export function* clickPoints(
  lines: BarLines,
  startBeat: number,
  endBeat: number,
  timeline: BeatTiming,
  options: ClickOptions = {},
): Generator<Click> {
  if (!Number.isFinite(startBeat) || !Number.isFinite(endBeat) || endBeat <= startBeat) return;
  let reading = lines.barAt(startBeat);
  while (reading.barStart < endBeat) {
    const step = pulseBeats(reading.numerator, reading.denominator, options.pulse);
    const pulses = Math.max(1, Math.ceil((reading.barEnd - reading.barStart) / step - EPS));
    for (let pulse = 0; pulse < pulses; pulse++) {
      const beat = reading.barStart + pulse * step;
      if (beat >= endBeat) break;
      if (beat >= startBeat) {
        yield {
          beat,
          when: timeline.beatToTime(beat),
          bar: reading.bar,
          pulse,
          pulses,
          downbeat: pulse === 0,
          numerator: reading.numerator,
          denominator: reading.denominator,
        };
      }
    }
    if (!(reading.barEnd > reading.barStart)) return;
    reading = lines.barAt(reading.barEnd);
  }
}

/** What {@link countInClicks} needs besides the bar lines. */
export interface CountInOptions extends ClickOptions {
  /** Audio-context time, in seconds, at which `startBeat` sounds: the count-in ends exactly here. */
  when: number;
  /** Tempo of the count-in in quarter-note beats per minute: the song's tempo at `startBeat`. */
  bpm: number;
  /** Whole bars to count. Default 1. */
  bars?: number;
}

/**
 * The clicks of a count-in that ends on `startBeat`: `bars` bars of the signature in force at `startBeat`, at a steady `bpm`, the last pulse one pulse before `when`. Bar numbers are -`bars` to -1.
 * It is independent of the transport, so start the transport at `when`. A count-in placed on the transport itself (`clock.start(when, -4)`) is read with `clickPoints` and counts in the starting signature.
 */
export function countInClicks(lines: BarLines, startBeat: number, options: CountInOptions): Click[] {
  const { when, bpm } = options;
  const bars = options.bars ?? 1;
  if (!Number.isFinite(when) || !Number.isFinite(bpm) || bpm <= 0)
    throw new RangeError(`Count-in needs a finite start time and a tempo above 0, got when ${when} and bpm ${bpm}.`);
  if (!Number.isInteger(bars) || bars < 1) throw new RangeError(`Count-in needs a whole number of bars, got ${bars}.`);
  const { numerator, denominator } = lines.barAt(startBeat);
  const barBeats = (numerator * 4) / denominator;
  const step = pulseBeats(numerator, denominator, options.pulse);
  const pulses = Math.max(1, Math.ceil(barBeats / step - EPS));
  const clicks: Click[] = [];
  for (let bar = -bars; bar < 0; bar++) {
    for (let pulse = 0; pulse < pulses; pulse++) {
      const beat = startBeat + bar * barBeats + pulse * step;
      clicks.push({ beat, when: when + ((beat - startBeat) * 60) / bpm, bar, pulse, pulses, downbeat: pulse === 0, numerator, denominator });
    }
  }
  return clicks;
}
