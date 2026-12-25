// engine/scratch.ts: a hand on the record, written as a curve and turned into sound. A gesture says where the needle is at every moment
// and when the fader is shut; `renderGesture` reads the track along it, so forward, backward, slow and still sound as they do on vinyl.
// Pure: no nodes, no app state. engine/hand.ts plays the result on a deck.
//
// The figures follow measurements of DJs (K. F. Hansen, "The basics of scratching", 2002; Hansen, Fabiani and Bresin, Acta Acustica
// 2011): a stroke moves the record 34 to 41 degrees, about 0.19 s of sound at 33 rpm, mostly in eighth and sixteenth notes; the fader
// cuts every 75 to 150 ms; a chirp is silent for about 0.1 s around the far turn.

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
}
/** The sounds with a clear start between two moments of a track: what a hand can hold on to. Times are good to about 3 ms. */
export function findSounds(track: readonly Float32Array[], sampleRate: number, from: number, to: number): Sound[] {
  const hop = Math.round(sampleRate * 0.0025);
  const start = Math.max(1, Math.floor(from * sampleRate) - hop * 40);
  const end = Math.min(track[0]!.length, Math.ceil(to * sampleRate) + hop * 80);
  const env: number[] = [];
  for (let i = start; i + hop <= end; i += hop) {
    let e = 0;
    // the difference between samples brings out attacks over a held bass
    for (let k = i; k < i + hop; k++) for (const x of track) e += (x[k]! - 0.85 * x[k - 1]!) ** 2;
    env.push(10 * Math.log10(e / hop + 1e-9));
  }
  const time = (i: number) => (start + i * hop) / sampleRate;
  const found: { i: number; peak: number }[] = [];
  for (let i = 12; i < env.length - 12; i++) {
    const quiet = Math.max(...env.slice(i - 10, i - 1));
    const peak = Math.max(...env.slice(i, i + 8));
    if (env[i]! - quiet < 4 || peak - quiet < 8) continue;
    found.push({ i, peak });
    i += 20; // 50 ms until the next one counts
  }
  const top = Math.max(...found.map((f) => f.peak));
  return found
    .map((f, k) => {
      const stop = found[k + 1]?.i ?? env.length;
      let last = f.i + 1;
      while (last < stop && Math.max(...env.slice(last, last + 8)) > f.peak - 18) last++;
      return { at: time(f.i), seconds: (last - f.i) * (hop / sampleRate), db: f.peak - top };
    })
    .filter((s) => s.at >= from && s.at <= to && s.db > -24);
}
