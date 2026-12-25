// engine/scratch.ts: a hand on the record, written as a curve and turned into sound. A gesture says where the needle is at every moment
// and when the fader is shut; `renderGesture` reads the track along it, so forward, backward, slow and still sound as they do on vinyl.
// Pure: no nodes, no app state. engine/hand.ts plays the result on a deck.
//
// The figures follow measurements of DJs (K. F. Hansen, "The basics of scratching", 2002; Hansen, Fabiani and Bresin, Acta Acustica
// 2011): a stroke moves the record 34 to 41 degrees, about 0.19 s of sound at 33 rpm, mostly in eighth and sixteenth notes; the fader
// cuts every 75 to 150 ms; a chirp is silent for about 0.1 s around the far turn.
import { createStft, melFilterbank } from "@audiorective/analysis/dsp";

interface Figure {
  /** strokes of the record hand over one step: share of the step, and how far as a share of the reach (negative = back) */
  strokes: readonly (readonly [length: number, go: number])[];
  /** spans of the step with the fader shut */
  shut: readonly (readonly [from: number, to: number])[];
}
const twice = (f: Figure): Figure => ({
  strokes: [0, 1].flatMap(() => f.strokes.map(([l, g]) => [l / 2, g] as const)),
  shut: [0, 1].flatMap((k) => f.shut.map(([a, b]) => [(a + k) / 2, (b + k) / 2] as const)),
});
/** `n` equal gates, each open for `open` of its time */
const gates = (n: number, open: number) => Array.from({ length: n }, (_, i) => [(i + open) / n, (i + 1) / n] as const);
const there = [0.5, 1] as const;
const back = [0.5, -1] as const;

/** One step each (a beat unless the phrase says otherwise). `drop` is special: the record plays at its own speed, then is pulled back unheard. */
export const FIGURES = {
  drop: { strokes: [], shut: [[0.75, 1]] },
  baby: twice({ strokes: [there, back], shut: [] }),
  stab: twice({ strokes: [there, back], shut: [[0.5, 1]] }),
  chirp: twice({ strokes: [there, back], shut: [[0.36, 0.64]] }),
  tear: {
    strokes: [
      [1 / 3, 1],
      [1 / 3, -0.5],
      [1 / 3, -0.5],
    ],
    shut: [],
  },
  flare: {
    strokes: [
      [0.5, 1.3],
      [0.5, -1.3],
    ],
    shut: [
      [0.23, 0.28],
      [0.73, 0.78],
    ],
  },
  crab: {
    strokes: [
      [0.5, 1.3],
      [0.5, -1.3],
    ],
    shut: [
      [0.115, 0.155],
      [0.235, 0.275],
      [0.355, 0.395],
      [0.5, 1],
    ],
  },
  transform: {
    strokes: [
      [0.5, 1.7],
      [0.5, -1.7],
    ],
    shut: gates(6, 0.6),
  },
  scribble: {
    strokes: Array.from({ length: 8 }, (_, i) => [0.125, i % 2 ? -0.45 : 0.45] as const),
    shut: [],
  },
  rest: { strokes: [[1, 0]], shut: [[0, 1]] },
} satisfies Record<string, Figure>;
export type FigureName = keyof typeof FIGURES;
export const FIGURE_NAMES = Object.keys(FIGURES) as FigureName[];
/** how far a stroke moves the record, in seconds of its sound */
export const REACH = 0.19;

export interface Gesture {
  /** seconds */
  duration: number;
  /** seconds in the track under the needle, `t` seconds after the gesture began */
  positionAt(t: number): number;
  /** spans with the fader shut, in seconds */
  shut: readonly (readonly [number, number])[];
}

/** a phrase of figures on one sound that begins at `from` */
export function scratchGesture(from: number, phrase: readonly FigureName[], stepSeconds: number, reach = REACH, speed = 1): Gesture {
  const parts: { t: number; length: number; from: number; go: number; even: boolean }[] = [];
  const shut: [number, number][] = [];
  phrase.forEach((name, i) => {
    const t = i * stepSeconds;
    const figure: Figure = FIGURES[name];
    for (const [a, b] of figure.shut) {
      const last = shut[shut.length - 1];
      if (last && Math.abs(last[1] - (t + a * stepSeconds)) < 1e-6) last[1] = t + b * stepSeconds;
      else shut.push([t + a * stepSeconds, t + b * stepSeconds]);
    }
    if (name === "drop") {
      const heard = 0.75 * stepSeconds;
      parts.push({ t, length: heard, from: 0, go: heard * speed, even: true });
      parts.push({ t: t + heard, length: stepSeconds - heard, from: heard * speed, go: -heard * speed, even: false });
      return;
    }
    let at = t;
    let pos = 0;
    // no two strokes of a hand are the same length: a few percent, the same every time the phrase is played
    const loose = 1 + 0.06 * Math.sin(i * 2.4 + 1);
    for (const [length, go] of figure.strokes) {
      const move = go * reach * loose;
      parts.push({ t: at, length: length * stepSeconds, from: pos, go: move, even: false });
      at += length * stepSeconds;
      pos += move;
    }
  });
  const duration = phrase.length * stepSeconds;
  return {
    duration,
    shut,
    positionAt(t) {
      let lo = 0;
      let hi = parts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (parts[mid]!.t <= t) lo = mid;
        else hi = mid - 1;
      }
      const p = parts[lo]!;
      const u = Math.min(1, Math.max(0, (t - p.t) / p.length));
      return from + p.from + p.go * (p.even ? u : (1 - Math.cos(Math.PI * u)) / 2);
    },
  };
}

/** the record thrown back: up to `FLING` times its speed in a tenth of the time, then it runs out */
export function backspinGesture(from: number, seconds: number, speed = 1): Gesture {
  const FLING = 7;
  const turn = seconds * 0.1;
  const rest = seconds - turn;
  const turned = speed * turn - ((speed + FLING) * turn) / 2;
  return {
    duration: seconds,
    shut: [],
    positionAt(t) {
      if (t < turn) return from + speed * t - ((speed + FLING) * t * t) / (2 * turn);
      const u = Math.min(1, (t - turn) / rest);
      return from + turned - ((FLING * rest) / 3) * (1 - (1 - u) ** 3);
    },
  };
}

/** the motor switched off: the record runs down to a standstill */
export function brakeGesture(from: number, seconds: number, speed = 1): Gesture {
  return {
    duration: seconds,
    shut: [],
    positionAt(t) {
      const u = Math.min(seconds, t);
      return from + speed * (u - (u * u) / (2 * seconds));
    },
  };
}

// ---------- sound
/** zero crossings of the windowed sinc on either side, and table steps per crossing */
const WINGS = 8;
const FINE = 256;
const SINC = Float32Array.from({ length: WINGS * FINE + 2 }, (_, i) => {
  const x = i / FINE;
  if (x === 0) return 1;
  if (x >= WINGS) return 0;
  return (Math.sin(Math.PI * x) / (Math.PI * x)) * 0.5 * (1 + Math.cos((Math.PI * x) / WINGS));
});
/** seconds a fader cut takes */
const CUT = 0.0015;

/** Read `track` along the gesture, one output sample at a time, band-limited to the speed of the record. */
export function renderGesture(track: readonly Float32Array[], sampleRate: number, g: Gesture): Float32Array<ArrayBuffer>[] {
  const n = Math.ceil(g.duration * sampleRate);
  const out = track.map(() => new Float32Array(n));
  const length = track[0]?.length ?? 0;
  let next = g.positionAt(0) * sampleRate;
  let cut = 0;
  for (let i = 0; i < n; i++) {
    const p = next;
    next = g.positionAt((i + 1) / sampleRate) * sampleRate;
    const speed = next - p;
    const t = i / sampleRate;
    // a cartridge gives a voltage for the speed of the groove: nothing at the turn, and upside down on the way back
    let gain = Math.max(-1.25, Math.min(1.25, speed));
    while (cut < g.shut.length && g.shut[cut]![1] <= t) cut++;
    const shut = g.shut[cut];
    if (shut) gain *= t < shut[0] ? Math.min(1, (shut[0] - t) / CUT) : 0;
    const opened = cut > 0 ? g.shut[cut - 1]![1] : 0;
    gain *= Math.min(1, (t - opened) / CUT, (g.duration - t) / CUT);
    if (Math.abs(gain) < 1e-4) continue;
    const scale = Math.min(1, 1 / Math.max(1e-6, Math.abs(speed)));
    const wing = WINGS / scale;
    const first = Math.max(0, Math.ceil(p - wing));
    const last = Math.min(length - 1, Math.floor(p + wing));
    for (let c = 0; c < track.length; c++) {
      const x = track[c]!;
      let sum = 0;
      for (let k = first; k <= last; k++) sum += x[k]! * SINC[(Math.abs(k - p) * scale * FINE + 0.5) | 0]!;
      out[c]![i] = sum * scale * gain;
    }
  }
  return out;
}

export interface Sound {
  /** where it begins, seconds in the track */
  at: number;
  /** how long until it has died down or the next one begins */
  seconds: number;
  /** its level against the loudest of the list, dB */
  db: number;
  /** where most of it lies: a kick is low, a voice or a snare mid, a hat high */
  range: "low" | "mid" | "high";
}
const FFT = 1024;
const HOP = 128;
const BANDS = 32;
/**
 * The sounds with a clear start between two moments of a track: what a hand can hold on to. A new sound shows as a rise in some bands
 * even while others go on, so a word over a beat is found as well. Times are good to about 5 ms.
 */
export function findSounds(track: readonly Float32Array[], sampleRate: number, from: number, to: number): Sound[] {
  const start = Math.max(0, Math.floor((from - 0.2) * sampleRate));
  const end = Math.min(track[0]!.length, Math.ceil((to + 0.4) * sampleRate));
  const mono = new Float32Array(Math.max(0, end - start));
  for (const x of track) for (let i = 0; i < mono.length; i++) mono[i]! += x[start + i]! / track.length;
  const stft = createStft(FFT, HOP, "hann");
  const mel = melFilterbank({ sampleRate, fftSize: FFT, bands: BANDS, fMin: 60, fMax: Math.min(14000, sampleRate / 2) });
  const frames = stft.frameCount(mono.length);
  const spectrum = new Float64Array(stft.bins);
  const levels: Float32Array[] = [];
  const power: number[] = [];
  for (let n = 0; n < frames; n++) {
    stft.magnitudes(mono, n, spectrum);
    const e = mel.apply(spectrum);
    power.push(10 * Math.log10(e.reduce((sum, v) => sum + v * v, 1e-6)));
    levels.push(e.map((v) => Math.log10(1 + 10 * v)));
  }
  const ms = (t: number) => Math.round(((t / 1000) * sampleRate) / HOP);
  const LAG = ms(11);
  // how much louder each band is than it or its neighbours were 11 ms ago (vibrato and sliding notes stay out)
  const rise = levels.map((now, n) => {
    const was = levels[n - LAG];
    if (!was) return 0;
    let sum = 0;
    for (let b = 0; b < BANDS; b++) sum += Math.max(0, now[b]! - Math.max(was[b]!, was[b - 1] ?? 0, was[b + 1] ?? 0));
    return sum / BANDS;
  });
  const found: number[] = [];
  for (let n = LAG; n < frames; n++) {
    const near = rise.slice(Math.max(0, n - ms(35)), n + ms(35) + 1);
    const wide = rise.slice(Math.max(0, n - ms(150)), n + ms(150) + 1);
    const usual = wide.reduce((a, b) => a + b, 0) / wide.length;
    if (rise[n]! < Math.max(...near) || rise[n]! < usual * 1.6 + 0.03) continue;
    if (found.length && n - found[found.length - 1]! < ms(50)) continue;
    found.push(n);
  }
  const loud = (n: number) => Math.max(...power.slice(n, n + ms(40)));
  const top = Math.max(...found.map(loud));
  return found
    .map((n, k): Sound => {
      const peak = loud(n);
      const stop = found[k + 1] ?? frames;
      let last = n + ms(20);
      while (last < stop && power[last]! > peak - 18) last++;
      // which bands came in: the middle of the rise
      const now = levels[Math.min(frames - 1, n + LAG)]!;
      const was = levels[Math.max(0, n - LAG)]!;
      const up = Array.from(now, (v, b) => Math.max(0, v - was[b]!));
      const half = up.reduce((a, b) => a + b, 0) / 2;
      let sum = 0;
      const hz = mel.centres[up.findIndex((v) => (sum += v) >= half)] ?? 0;
      return {
        at: (start + n * HOP) / sampleRate,
        seconds: ((last - n) * HOP) / sampleRate,
        db: peak - top,
        range: hz < 350 ? "low" : hz < 5000 ? "mid" : "high",
      };
    })
    .filter((s) => s.at >= from && s.at <= to && s.db > -24);
}
