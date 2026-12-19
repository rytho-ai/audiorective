import type { BeatTiming } from "@audiorective/core";
import { BarMap, clickPoints } from "../bars";
import type { BarLines, Click, ClickOptions, MeterChange } from "../bars";
import type { CoreTickWindow } from "../types";
import { beatsPerBar, gridPoints } from "./Ruler";
import type { GridPoint, Ruler } from "./Ruler";

/** A fixed meter, with the signatures that take over later; or the bar lines of a transport (`clock.bars`), which follow every edit of the clock's meter. */
export type LinearBarRulerOptions =
  | {
      /** Positive meter numerator, counted in denominator note values per bar. */
      numerator: number;
      /** Positive meter denominator; 4 denotes a quarter note. */
      denominator: number;
      /** Later signatures, each at a quarter-note beat above 0; a bar starts where one sits. Default none. */
      changes?: readonly MeterChange[];
    }
  | {
      /** The bar lines to read, or a function that returns them; pass `clock.bars` to follow the clock's meter and its changes. */
      bars: BarLines | (() => BarLines);
    };

export interface LinearBarPoint {
  /** Zero-based bar offset: bar 0 is the first bar. */
  bar: number;
  /** Quarter-note axis beats since the bar began, regardless of the meter denominator. */
  beatInBar: number;
  /** Meter numerator of this bar, counted in denominator note values per bar. */
  numerator: number;
  /** Meter denominator of this bar; 4 denotes a quarter note. */
  denominator: number;
}

export interface LinearBarWindow extends LinearBarPoint {
  /** Grid points at `division` steps per bar, aligned to each bar line (bar 0 at axis beat 0). A bar a signature change cuts short has only the steps that fit. `index` is `bar * division + step`. */
  grid(division: number): Generator<GridPoint>;
  /** The window's pulses of every bar (a metronome): one `Click` each, with `downbeat` on the first of a bar. */
  clicks(options?: ClickOptions): Generator<Click>;
}

/** Bars counted forever from axis beat 0 — the timeline the app is showing. Follows signature changes when given them or a transport's `bars`. */
export class LinearBarRuler implements Ruler<LinearBarWindow, LinearBarPoint> {
  private readonly _numerator: number = 0;
  private readonly _denominator: number = 0;
  private readonly _beatsPerBar: number = 0;
  private readonly _lines: (() => BarLines) | undefined;

  constructor(options: LinearBarRulerOptions) {
    if ("bars" in options) {
      const { bars } = options;
      this._lines = typeof bars === "function" ? bars : () => bars;
      return;
    }
    this._numerator = options.numerator;
    this._denominator = options.denominator;
    this._beatsPerBar = beatsPerBar(options.numerator, options.denominator);
    if (options.changes?.length) {
      const map = new BarMap([options.numerator, options.denominator], options.changes);
      this._lines = () => map;
    }
  }

  /** Zero-based bar and beat-in-bar of axis `beat`, with the signature of that bar. */
  at(beat: number): LinearBarPoint {
    const lines = this._lines?.();
    if (lines) {
      const { bar, beatInBar, numerator, denominator } = lines.barAt(beat);
      return { bar, beatInBar, numerator, denominator };
    }
    const bar = Math.floor(beat / this._beatsPerBar);
    const beatInBar = beat - bar * this._beatsPerBar;
    return { bar, beatInBar, numerator: this._numerator, denominator: this._denominator };
  }

  /** The reading at the window's start beat plus `grid(division)` points and the `clicks()` over its beat range. */
  read(window: Pick<CoreTickWindow, "beat">, timeline: BeatTiming): LinearBarWindow {
    const point = this.at(window.beat.start);
    const lines = this._lines?.();
    return {
      ...point,
      grid: (division: number) =>
        lines
          ? barGrid(lines, window.beat.start, window.beat.end, division, timeline)
          : gridPoints(window.beat.start, window.beat.end, this._beatsPerBar / division, 0, timeline),
      clicks: (options?: ClickOptions) => clickPoints(lines ?? this._fixedLines(), window.beat.start, window.beat.end, timeline, options),
    };
  }

  private _fixedLines(): BarLines {
    return (this._fixed ??= new BarMap([this._numerator, this._denominator]));
  }

  private _fixed: BarMap | undefined;
}

function* barGrid(lines: BarLines, startBeat: number, endBeat: number, division: number, timeline: BeatTiming): Generator<GridPoint> {
  if (!Number.isFinite(division) || division <= 0 || !(endBeat > startBeat)) return;
  let reading = lines.barAt(startBeat);
  while (reading.barStart < endBeat) {
    const step = (reading.numerator * 4) / reading.denominator / division;
    for (let k = 0; ; k++) {
      const beat = reading.barStart + k * step;
      if (beat >= reading.barEnd - 1e-9 || beat >= endBeat) break;
      if (beat >= startBeat) yield { beat, when: timeline.beatToTime(beat), index: reading.bar * division + k };
    }
    if (!(reading.barEnd > reading.barStart)) return;
    reading = lines.barAt(reading.barEnd);
  }
}
