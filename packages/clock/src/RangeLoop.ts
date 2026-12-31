export type LoopRange = Readonly<{
  /** Inclusive source boundary in seconds or sample frames; must be finite and nonnegative. */
  start: number;
  /** Exclusive source boundary in seconds or sample frames; must be finite and greater than start. */
  end: number;
}>;

/** A half-open window on the source range and its matching absolute audio time. */
export type LoopSlice = Readonly<{
  /** Zero-based loop pass; increases as the unwrapped beat axis advances. */
  cycle: number;
  /** Inclusive source boundary of this slice, in the loop's unit. */
  start: number;
  /** Exclusive source boundary of this slice, in the loop's unit. */
  end: number;
  /** Absolute audio-context position of this slice's start, in the loop's unit. */
  when: number;
}>;

/**
 * Map one shared source interval onto a continuously advancing audio clock.
 * `range`, `when` and the `slices()` window share one unit: seconds, or sample frames. Whole frames keep every boundary exact.
 */
export class RangeLoop {
  /** The source interval `[start, end)` that repeats, in seconds or sample frames. */
  readonly range: LoopRange;
  /** Length of `range` (`end - start`), in the loop's unit. */
  readonly duration: number;

  constructor(
    range: LoopRange,
    /** Absolute audio-context position at which `range.start` sounds for the first pass, in the loop's unit. */
    readonly when: number,
  ) {
    this.duration = range.end - range.start;
    if (
      !Number.isFinite(range.start) ||
      range.start < 0 ||
      !Number.isFinite(this.duration) ||
      this.duration <= 0 ||
      !Number.isFinite(when) ||
      when < 0
    ) {
      throw new RangeError("RangeLoop needs increasing finite source seconds and a non-negative audio start.");
    }
    this.range = Object.freeze({ start: range.start, end: range.end });
  }

  /** Split the window `[audioStart, audioEnd)` at repeat boundaries, leaving out what comes before `when`. It does not move the transport. */
  *slices(audioStart: number, audioEnd: number): IterableIterator<LoopSlice> {
    if (!Number.isFinite(audioStart) || !Number.isFinite(audioEnd)) throw new RangeError("RangeLoop window needs finite audio seconds.");
    const from = Math.max(audioStart, this.when);
    if (from >= audioEnd) return;
    const firstCycle = Math.floor((from - this.when) / this.duration);
    for (let cycle = firstCycle; ; cycle++) {
      const cycleStart = this.when + cycle * this.duration;
      const cycleEnd = this.when + (cycle + 1) * this.duration;
      if (cycleStart >= audioEnd) return;
      if (!Number.isSafeInteger(cycle) || cycleEnd <= cycleStart) throw new RangeError("RangeLoop period is below audio time precision.");
      const when = Math.max(from, cycleStart);
      const until = Math.min(audioEnd, cycleEnd);
      if (when >= until) continue;
      yield {
        cycle,
        when,
        start: when === cycleStart ? this.range.start : this.range.start + (when - cycleStart),
        end: until === cycleEnd ? this.range.end : this.range.start + (until - cycleStart),
      };
    }
  }
}
