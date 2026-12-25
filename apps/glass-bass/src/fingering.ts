/** Where a bassist puts the hands: string, fret, fretting finger and plucking finger for a line of notes. Pure; no audio, no drawing. */
import { FRETS, OPEN, nextFinger } from "./bass-model.js";

export interface Note {
  /** When the note sounds (any one time unit; the page uses seconds). */
  at: number;
  midi: number;
  length: number;
  velocity: number;
  /** Arrive here by sliding along the string from the note before, without plucking. */
  slide?: boolean;
  /** Hammer this note on the string that still rings, without plucking. */
  hammer?: boolean;
}

export interface Fingered {
  string: number;
  fret: number;
  /** Fretting finger 1 index .. 4 little; 0 on an open string. */
  finger: number;
  /** The fret under the index finger: where the hand is. */
  position: number;
  /** Plucking finger: 0 index, 1 middle, null when the note is slid or hammered. */
  pluck: 0 | 1 | null;
}

type State = { string: number; fret: number; finger: number; position: number };
const MAX_POSITION = 17;

function states(midi: number, position: number | null): State[] {
  const out: State[] = [];
  OPEN.forEach((open, string) => {
    const fret = midi - open;
    if (fret < 0 || fret > FRETS) return;
    if (fret === 0) {
      for (let p = 1; p <= MAX_POSITION; p++) out.push({ string, fret, finger: 0, position: p });
    } else
      for (let finger = 1; finger <= 4; finger++) {
        const p = fret - finger + 1;
        if (p >= 1 && p <= MAX_POSITION) out.push({ string, fret, finger, position: p });
      }
  });
  if (!out.length) throw new RangeError(`MIDI ${midi} is not on a four-string bass (28 to 63).`);
  return position === null ? out : out.filter((s) => s.position === position);
}

/** What one note costs by itself. */
function stance(s: State): number {
  if (s.fret === 0) return s.position <= 3 ? 0.15 : 0.9;
  // the little finger is the weak one; playing high on the neck is possible but not where a bass line lives
  return (s.finger === 4 ? 0.3 : s.finger === 3 ? 0.12 : 0) + Math.max(0, s.position - 5) * 0.07 + 0.02 * s.fret;
}

function move(a: State, b: State, gap: number, note: Note): number {
  if (note.slide) {
    if (a.string !== b.string || !a.fret || !b.fret || a.finger !== b.finger) return Infinity;
    return Math.abs(b.position - a.position) * 0.05;
  }
  if (note.hammer && (a.string !== b.string || b.fret === a.fret)) return Infinity;
  const shift = Math.abs(b.position - a.position);
  const open = a.fret === 0 || b.fret === 0;
  let cost = shift ? (1.2 + 0.45 * shift) * (0.4 + 0.6 / (1 + 3 * gap)) * (open ? 0.5 : 1) : 0;
  if (note.hammer && shift) cost += 8;
  cost += Math.abs(b.string - a.string) * 0.3;
  // one finger cannot jump between two strings without a gap (a flat barre at the same fret is the exception)
  if (a.fret && b.fret && a.finger === b.finger && a.string !== b.string && a.fret !== b.fret && gap < 0.6) cost += 0.8;
  return cost;
}

/** Dynamic programming over the whole line, so the hand shifts early and then stays. */
export function fingering(notes: readonly Note[]): Fingered[] {
  if (!notes.length) return [];
  const layers = notes.map((n) => states(n.midi, null));
  let cost = layers[0]!.map((s) => stance(s) + s.position * 0.05);
  const back: number[][] = [];
  for (let i = 1; i < notes.length; i++) {
    const gap = Math.max(0, notes[i]!.at - notes[i - 1]!.at);
    const from: number[] = [];
    cost = layers[i]!.map((b, k) => {
      let best = Infinity;
      let arg = -1;
      layers[i - 1]!.forEach((a, j) => {
        const c = cost[j]! + move(a, b, gap, notes[i]!);
        if (c < best) {
          best = c;
          arg = j;
        }
      });
      from[k] = arg;
      return best + stance(b);
    });
    if (!cost.some(Number.isFinite)) throw new RangeError(`Note ${i} (MIDI ${notes[i]!.midi}) cannot be slid or hammered from the note before.`);
    back.push(from);
  }
  let k = cost.indexOf(Math.min(...cost));
  const path: State[] = [];
  for (let i = notes.length - 1; i >= 0; i--) {
    path[i] = layers[i]![k]!;
    if (i) k = back[i - 1]![k]!;
  }
  let last: { finger: 0 | 1; string: number; at: number } | null = null;
  return path.map((s, i) => {
    const n = notes[i]!;
    if (n.slide || n.hammer) return { ...s, pluck: null };
    const pluck: 0 | 1 = nextFinger(last, s.string, last ? n.at - last.at : 9);
    last = { finger: pluck, string: s.string, at: n.at };
    return { ...s, pluck };
  });
}

/** One note played live: the string and fret nearest to where the hand already is. */
export function place(midi: number, position: number, busy: ReadonlySet<number> = new Set()): State {
  const all = states(Math.min(63, Math.max(28, midi)), null);
  let best = all[0]!;
  let cost = Infinity;
  for (const s of all) {
    const c = (s.fret ? Math.abs(s.position - position) : position <= 3 ? 0 : 2) + stance(s) + (busy.has(s.string) ? 5 : 0);
    if (c < cost) {
      cost = c;
      best = s;
    }
  }
  return best;
}
