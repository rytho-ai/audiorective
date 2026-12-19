import type { BeatTiming } from "@audiorective/core";
import type { BarLines } from "../bars";
import type { CoreTickWindow } from "../types";
import { assertFiniteOffset, assertPositiveLength, beatsPerBar, cycleGridPoints } from "./Ruler";
import type { CycleGridPoint, Ruler } from "./Ruler";

export interface CycleBarRulerOptions {
  /** Positive meter numerator, counted in denominator note values per bar. */
  numerator: number;
  /** Positive meter denominator; 4 denotes a quarter note. */
  denominator: number;
  /** Cycle length, in bars. */
  bars: number;
  /** Axis beat where the cycle region starts. Default 0. */
  from?: number;
  /**
   * The bar lines to measure the cycle in, or a function that returns them; pass `clock.bars` to follow the clock's signature changes. The cycle is `bars` bars long counted from `from`, so its length in beats
   * is read at `from` on every reading. `numerator` and `denominator` are then unused. Default: every bar is `numerator`/`denominator`.
   */
  lines?: BarLines | (() => BarLines);
}

export interface CycleBarPoint {
  /** Zero-based repetition: cycle 0 is the first pass. */
  cycle: number;
  /** Zero-based bar offset within the cycle. */
  barInCycle: number;
  /** Quarter-note axis beats since this bar began, regardless of the meter denominator. */
  beatInBar: number;
  /** Position within the cycle, in [0, 1). */
  phase: number;
}

export interface CycleSpan {
  /** Inclusive cycle-relative boundary in quarter-note beats. */
  fromCycle: number;
  /** Exclusive cycle-relative boundary in quarter-note beats. */
  toCycle: number;
  /** Converts a cycle-relative position back to absolute audio-clock time for this pass. */
  toTime(cyclePosition: number): number;
}

export interface CycleBarWindow extends CycleBarPoint {
  /**
   * Grid points at `division` steps per cycle. Crossing the wrap needs no
   * special case.
   *
   * Each point's `step` is cycle-relative — pass a pattern's length as
   * `division` and `step` indexes it directly. This is the one place a cycle
   * ruler's grid differs from a linear ruler's, which counts forever.
   */
  grid(division: number): Generator<CycleGridPoint>;
  /**
   * The window's beat range mapped to cycle-relative sub-ranges — usually
   * one, two if the window crosses the loop boundary. For non-grid content
   * (e.g. notes stored at a cycle-relative position): the same cycle
   * position converts to a different absolute time on each pass, which is
   * why each span carries its own `toTime`.
   */
  spans: CycleSpan[];
}

/**
 * A repeating N-bar region [from, from + bars*beatsPerBar) — the Link-style
 * quantum/phase reading, and how looping is expressed: the beat axis never
 * jumps, this ruler just reads it modulo the region length.
 */
export class CycleBarRuler implements Ruler<CycleBarWindow, CycleBarPoint> {
  private readonly _beatsPerBar: number;
  private _regionLength: number;
  private readonly _bars: number;
  private readonly _from: number;
  private readonly _lines: (() => BarLines) | undefined;

  constructor(options: CycleBarRulerOptions) {
    assertPositiveLength(options.bars, "bars");
    assertFiniteOffset(options.from ?? 0, "from");
    this._beatsPerBar = beatsPerBar(options.numerator, options.denominator);
    this._regionLength = options.bars * this._beatsPerBar;
    this._bars = options.bars;
    this._from = options.from ?? 0;
    const lines = options.lines;
    this._lines = lines === undefined ? undefined : typeof lines === "function" ? lines : () => lines;
  }

  /** The region's length in beats: fixed, or `bars` bars measured on the current bar lines from `from`. */
  private _syncLength(): void {
    const lines = this._lines?.();
    if (!lines) return;
    const length = lines.advanceBars(this._from, this._bars) - this._from;
    if (length > 0) this._regionLength = length;
  }

  /** Cycle, bar, beat-in-bar and phase (0 up to 1) at absolute `beat`; reads the beat modulo the region length. */
  at(beat: number): CycleBarPoint {
    this._syncLength();
    const rel = beat - this._from;
    const cycle = Math.floor(rel / this._regionLength);
    const cyclePosition = rel - cycle * this._regionLength;
    const lines = this._lines?.();
    if (lines) {
      const origin = this._from + cycle * this._regionLength;
      const here = lines.barAt(origin + cyclePosition);
      return { cycle, barInCycle: here.bar - lines.barAt(origin).bar, beatInBar: here.beatInBar, phase: cyclePosition / this._regionLength };
    }
    const barInCycle = Math.floor(cyclePosition / this._beatsPerBar);
    const beatInBar = cyclePosition - barInCycle * this._beatsPerBar;
    const phase = cyclePosition / this._regionLength;
    return { cycle, barInCycle, beatInBar, phase };
  }

  /** The window's start reading plus `grid(division)` points and the cycle-relative `spans` of its beat range. */
  read(window: Pick<CoreTickWindow, "beat">, timeline: BeatTiming): CycleBarWindow {
    this._syncLength();
    const point = this.at(window.beat.start);
    return {
      ...point,
      grid: (division: number) => cycleGridPoints(window.beat.start, window.beat.end, this._regionLength / division, this._from, division, timeline),
      spans: this._spans(window.beat.start, window.beat.end, timeline),
    };
  }

  private _spans(startBeat: number, endBeat: number, timeline: BeatTiming): CycleSpan[] {
    const spans: CycleSpan[] = [];
    let cursor = startBeat;
    while (cursor < endBeat) {
      const cyclesSinceFrom = Math.floor((cursor - this._from) / this._regionLength);
      const passStart = this._from + cyclesSinceFrom * this._regionLength;
      const passEnd = passStart + this._regionLength;
      const segEnd = Math.min(endBeat, passEnd);
      spans.push({
        fromCycle: cursor - passStart,
        toCycle: segEnd - passStart,
        toTime: (cyclePosition: number) => timeline.beatToTime(passStart + cyclePosition),
      });
      cursor = segEnd;
    }
    return spans;
  }
}
