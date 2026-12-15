// The tap-counting half of a calibration run: which click or flash each tap belongs to, the offsets, and the verdict on
// whether the platform clock held still while they were made. It reads no clock itself: the engine hands it `heardAt`
// (page time to heard time) and `watch` (the library's `engine.time.watch`), so a test can feed it taps and a stub.
import type { TimeWatchStats } from "@audiorective/core";

/** clicks (or flashes) the player only listens to before the counted taps */
export const COUNT_IN = 4;
/** counted taps in a run */
export const TAPS = 8;
/** a tap farther than this from every click or flash is ignored */
export const MAX_TAP_DISTANCE_S = 0.25;

/** what a calibration run found: the offsets, and whether the platform timestamp held still while the counted taps were made */
export type CalResult = { medianMs: number; spreadMs: number; stable: boolean; reason: string; stats: TimeWatchStats };

export type CalSink = {
  status(text: string): void;
  tap(index: number, offsetMs: number): void;
  result(r: CalResult): void;
  flashAt?(t: number): void;
};

/** the part of `TimeWatch` a run reads */
export type StabilityWatch = { stable: boolean; reason: string; stats: TimeWatchStats; dispose(): void };

export function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
export function spread(xs: number[]) {
  const mu = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mu) ** 2, 0) / xs.length);
}

export type TapRunOptions = {
  kind: "audio" | "visual";
  /** click or flash times (context time, heard axis), ascending; the caller appends to it while the run goes on */
  times: number[];
  sink: CalSink;
  /** page time (an event's `timeStamp`) to heard context time */
  heardAt: (pageTime: number) => number;
  /** the stability window, from page time `since` to now */
  watch: (since: number) => StabilityWatch;
  /** stops what makes the clicks or flashes */
  stop: () => void;
};

/** One calibration run: feed it the page time of every Space press. */
export function createTapRun(o: TapRunOptions) {
  const offsets: number[] = [];
  let firstTapAt: number | undefined;
  return {
    kind: o.kind,
    times: o.times,
    offsets,
    stop: o.stop,
    get done() {
      return offsets.length >= TAPS;
    },
    tap(pageTime: number) {
      if (offsets.length >= TAPS) return;
      const t = o.heardAt(pageTime);
      let best = -1;
      for (let i = 0; i < o.times.length; i++) if (best < 0 || Math.abs(o.times[i]! - t) < Math.abs(o.times[best]! - t)) best = i;
      if (best < 0 || Math.abs(o.times[best]! - t) > MAX_TAP_DISTANCE_S) return o.sink.status("Too far from the beat, try again");
      if (best < COUNT_IN) return o.sink.status(`Listen to ${COUNT_IN} clicks, then tap Space along`);
      const off = (t - o.times[best]!) * 1000;
      firstTapAt ??= pageTime;
      offsets.push(off);
      o.sink.tap(offsets.length - 1, off);
      o.sink.status(`Tap ${offsets.length} / ${TAPS}`);
      if (offsets.length === TAPS) {
        // Steady since the first counted tap? A step before it (the stream restart) is over and does not count.
        const watch = o.watch(firstTapAt);
        const { stable, reason, stats } = watch;
        watch.dispose();
        const result: CalResult = { medianMs: median(offsets), spreadMs: spread(offsets), stable, reason, stats };
        o.stop();
        o.sink.result(result);
      }
    },
  };
}
export type TapRun = ReturnType<typeof createTapRun>;
