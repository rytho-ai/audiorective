/**
 * Click material for the warped-playback tests. A loop authored at 90 BPM has one 2 ms 3 kHz burst on the grid, at beat `k + 0.25` of every beat; played through the
 * warp markers on a beat grid, each burst lands at a known project beat, so the onset error of the engine is the distance between where a burst is heard and
 * where the tempo map says its beat is.
 */
export const SRC_BPM = 90;
export const LOOP_BEATS = 8;
export const CLICK_BEAT = 0.25;
export const RATE = 48_000;

/** A steady sine of `frequency` Hz and `seconds` length at 0.5 amplitude, mono. */
export function toneAudio(frequency: number, seconds: number): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * frequency * i) / RATE));
}

/** The frequency of a steady tone in `x` between two times, from its rising zero crossings. */
export function frequencyOf(x: Float32Array, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.max(1, Math.round(from * RATE)); i < Math.min(x.length, Math.round(to * RATE)); i++)
    if (x[i - 1]! < 0 && x[i]! >= 0) crossings.push(i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!));
  if (crossings.length < 3) return NaN;
  return ((crossings.length - 1) * RATE) / (crossings.at(-1)! - crossings[0]!);
}

/** One 2 ms, Hann-windowed 3 kHz burst centred at `centre` frames. */
function burst(out: Float32Array, centre: number): void {
  const half = Math.round(0.001 * RATE);
  for (let i = -half; i <= half; i++) {
    const index = Math.round(centre) + i;
    if (index < 0 || index >= out.length) continue;
    const d = i / RATE;
    out[index] += 0.9 * (0.5 + 0.5 * Math.cos((Math.PI * d) / 0.001)) * Math.sin(2 * Math.PI * 3000 * d);
  }
}

/** `loops` repeats of the 8-beat click loop at `bpm` (90 by default), mono; its length in source seconds is `loops * 8 * 60 / bpm`. */
export function clickAudio(loops: number, bpm = SRC_BPM): Float32Array {
  const beat = 60 / bpm;
  const x = new Float32Array(Math.round(loops * LOOP_BEATS * beat * RATE));
  for (let k = 0; k < loops * LOOP_BEATS; k++) burst(x, (k + CLICK_BEAT) * beat * RATE);
  return x;
}

/** A mono recording of `seconds` with one burst centred at each of `times` (seconds): material for a grid that is not even, such as a drummer who drifts. */
export function clicksAt(times: readonly number[], seconds: number): Float32Array {
  const x = new Float32Array(Math.round(seconds * RATE));
  for (const t of times) burst(x, t * RATE);
  return x;
}

export type Click = { t: number; peak: number };

/** Energy-weighted centre (context seconds) of each burst above `threshold`, one per `gap` seconds; `first` is the context frame of `x[0]`. */
export function detectClicks(x: Float32Array, first: number, threshold = 0.15, gap = 0.1): Click[] {
  const out: Click[] = [];
  const near = Math.round(0.002 * RATE);
  let i = 0;
  while (i < x.length) {
    if (Math.abs(x[i]!) <= threshold) {
      i++;
      continue;
    }
    let hi = i;
    for (let j = i; j < Math.min(x.length, hi + near + 1); j++) if (Math.abs(x[j]!) > threshold) hi = j;
    const a = Math.max(0, i - near);
    const b = Math.min(x.length, hi + near);
    let e = 0;
    let m = 0;
    let peak = 0;
    for (let j = a; j < b; j++) {
      const v = x[j]! * x[j]!;
      e += v;
      m += v * j;
      peak = Math.max(peak, Math.abs(x[j]!));
    }
    out.push({ t: (first + m / e) / RATE, peak });
    i = hi + Math.round(gap * RATE);
  }
  return out;
}

export type Match = { ideal: number; heard: number | null; error: number | null };

/** Pairs every ideal onset with the nearest heard one within `window` seconds; `error` is heard minus ideal in milliseconds. */
export function matchClicks(ideal: readonly number[], heard: readonly Click[], window = 0.08): { matches: Match[]; extras: number } {
  const used = new Set<number>();
  const matches = ideal.map((t): Match => {
    let best = -1;
    let distance = window;
    heard.forEach((click, index) => {
      const d = Math.abs(click.t - t);
      if (d < distance && !used.has(index)) {
        distance = d;
        best = index;
      }
    });
    if (best < 0) return { ideal: t, heard: null, error: null };
    used.add(best);
    return { ideal: t, heard: heard[best]!.t, error: (heard[best]!.t - t) * 1000 };
  });
  return { matches, extras: heard.length - used.size };
}

export type Stats = { count: number; missing: number; extras: number; max: number; mean: number; shift: number };

/**
 * Max and mean error in ms (heard minus ideal), the onsets with no match, and `shift`: the mean error of the last quarter of the run minus that of the first
 * quarter, which is zero when the error does not grow with time.
 */
export function stats(matches: readonly Match[], extras: number): Stats {
  const found = matches.filter((m): m is Match & { error: number; heard: number } => m.error !== null);
  const average = (list: readonly { error: number }[]) => list.reduce((sum, m) => sum + m.error, 0) / Math.max(1, list.length);
  const quarter = Math.max(1, Math.floor(found.length / 4));
  return {
    count: found.length,
    missing: matches.length - found.length,
    extras,
    max: found.length ? Math.max(...found.map((m) => Math.abs(m.error))) : NaN,
    mean: average(found),
    shift: found.length >= 8 ? average(found.slice(-quarter)) - average(found.slice(0, quarter)) : 0,
  };
}

export const format = (label: string, s: Stats) =>
  `${label}: ${s.count} onsets, missing ${s.missing}, extra ${s.extras}, max |error| ${s.max.toFixed(2)} ms, mean ${s.mean.toFixed(2)} ms, last-quarter minus first-quarter ${s.shift.toFixed(2)} ms`;
