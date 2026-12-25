/**
 * Where a guitarist would play a part: a string and a fret for every note, chosen together so that the hand stays in one place.
 *
 * Notes that start together form a group, and a group can be played in a few hand shapes. A shape costs more the less comfortable it is, and
 * getting from one shape to the next costs more the further the hand moves and the less time it has. A cheap way through the whole part is
 * taken (Viterbi). Each shape remembers only the best way to it, so with held notes the result now and then costs more than the cheapest.
 * Pure: notes, a tuning and marks in, positions out.
 */
import { finger, MAX_FRET, type Fret } from "./instruments";
import type { MarksData } from "./marks";
import { TICKS_PER_BEAT } from "./meter";

/** A note to finger: its ID, its sounding pitch and its place in beats. */
export type FingerNote = Readonly<{ id: string; pitch: number; start: number; duration: number }>;

export type FingerOptions = Readonly<{
  /** Positions already chosen, by note ID. One that sounds the note's pitch is kept, and the notes around it follow. */
  fixed?: Readonly<Record<string, Fret>>;
  /** The marks written on the notes (`MarksData.notes`). A slide or a hammer-on stays on its string, and a bent, shaken or slid note is not an open string. */
  marks?: MarksData["notes"];
}>;

/** Frets the hand covers above its first finger: three with the other fingers, one more by stretching. */
const REACH = 3;
const STRETCH = REACH + 1;
/** Shapes of one group that are followed further, best first: enough for every shape of a single note, and it bounds the work on big chords. */
const KEPT = 40;
/** Notes that start closer together than a 64th (ticks) are one chord: the staff writes them at one place. */
const TOGETHER = 3;
/** A note rings on under a later one when it lasts at least this much longer (beats); less is only a legato overlap. */
const RINGS = 0.1;

/**
 * What each inconvenience costs; only the ratios matter. Fitted to the strings that six guitarists chose in GuitarSet (recorded solos and
 * accompaniments), on the condition that common chords, first scales and known solo phrases come out as players know them.
 */
const COST = {
  /** Each fret up the neck. */
  low: 0.02,
  /** Each fret past the twelfth, for each string the note is away from the first: the thick strings are hard to reach and dull up there. */
  thickHigh: 0.4,
  /** Stretching past the hand's reach. */
  stretch: 1.2,
  /** The little finger on a single note, three frets up: a beginner's scale stays where the open strings are. */
  little: 0.2,
  /** Each fret after the first between the lowest and the highest note of a chord. */
  spread: 0.6,
  /** Each string left out between two notes of a chord a fifth or less apart: they fit on neighbouring strings, and the one between would sound. */
  gap: 1.5,
  /** A higher note of a chord on a thicker string than a lower one. */
  crossed: 2,
  /** Each fret a bend is below the fifth, for each semitone it goes up: near the nut a string hardly gives. */
  lowBend: 0.5,
  /** An open string while the hand is up the neck. */
  open: 2.5,
  /** Moving the hand at all, and each fret it moves; less when there is time for it. */
  move: 0.3,
  moveFret: 2,
  /** Each string between one note and the next. */
  string: 0.4,
  /** Cutting off a note that should still ring. */
  cut: 6,
  /** Something the technique on the note does not allow; more than any sum of the others. */
  mark: 30,
};

type Place = Fret | undefined;
type Group = { start: number; end: number; notes: FingerNote[] };
/** One way to play a group. `at` is the fret under the first finger, 0 when every string is open; `string` is the middle of its strings. */
type Shape = { places: Place[]; at: number; string: number | undefined; cost: number };
/** A note that still rings on a string: when it ends, where it is held, and the technique that leads it into the next note on that string. */
type Ringing = { end: number; fret: number; into: "slide" | "legato" | undefined };
/** A shape reached the cheapest way, where the hand is by then (open strings leave it where it was), what still rings on each string, and the way back. */
type Step = Shape & { total: number; hand: number; ringing: ReadonlyMap<number, Ringing>; from: Step | undefined };

function groupsOf(notes: readonly FingerNote[]): Group[] {
  const groups: Group[] = [];
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const end = n.start + n.duration;
    const last = groups[groups.length - 1];
    if (last && Math.round((n.start - last.start) * TICKS_PER_BEAT * 100) / 100 < TOGETHER) {
      last.notes.push(n);
      last.end = Math.max(last.end, end);
    } else groups.push({ start: n.start, end, notes: [n] });
  }
  for (const g of groups) g.notes.sort((a, b) => b.pitch - a.pitch || a.duration - b.duration || (a.id < b.id ? -1 : 1));
  return groups;
}

type NoteMarks = MarksData["notes"][string] | undefined;
const into = (marks: NoteMarks): Ringing["into"] => (marks?.["guitar.slide"] ? "slide" : marks?.["guitar.legato"] ? "legato" : undefined);
/** What the technique on a note makes of playing it at `fret`. */
function techniqueCost(marks: NoteMarks, fret: number): number {
  const bend = marks?.["guitar.bend"];
  if (!fret) return bend || marks?.["guitar.vibrato"] || marks?.["guitar.slide"] ? COST.mark : 0;
  return bend ? Math.max(0, 5 - fret) * (Number(bend.semitones) || 1) * COST.lowBend : 0;
}

/** The ways to put the notes of a group on strings of their own within one hand's reach, best first. */
function shapesOf(notes: readonly FingerNote[], tuning: readonly number[], { fixed, marks }: FingerOptions): Shape[] {
  const chosen = notes.map((n): Place => {
    const f = fixed?.[n.id];
    return f && f.fret >= 0 && tuning[f.string - 1] + f.fret === n.pitch ? f : undefined;
  });
  const shapes: Shape[] = [];
  const add = (places: Place[], anyReach = false) => {
    const set = places.filter((f) => f !== undefined);
    const fretted = set.map((f) => f.fret).filter((fret) => fret > 0);
    const low = Math.min(...fretted);
    const high = Math.max(...fretted);
    if (high - low > STRETCH && !anyReach) return;
    let cost = 0;
    places.forEach((f, i) => {
      if (!f) return;
      cost += techniqueCost(marks?.[notes[i].id], f.fret);
      const above = places[i - 1];
      if (!above) return;
      const apart = notes[i - 1].pitch - notes[i].pitch;
      if (apart && f.string < above.string) cost += COST.crossed;
      if (apart <= 7) cost += Math.max(0, Math.abs(f.string - above.string) - 1) * COST.gap;
    });
    for (const f of set) cost += Math.max(0, f.fret - 12) * (f.string - 1) * COST.thickHigh;
    const string = set.length ? set.reduce((sum, f) => sum + f.string, 0) / set.length : undefined;
    if (!fretted.length) return void shapes.push({ places, at: 0, string, cost });
    cost += Math.max(0, high - low - 1) * COST.spread;
    // The first finger is on the lowest note or, for a note the hand reaches from further down, below it.
    for (let at = Math.min(low, Math.max(1, high - STRETCH)); at <= low; at++) {
      const reach = Math.max(0, high - at - REACH) * COST.stretch + (set.length === 1 && high - at >= REACH ? COST.little : 0);
      const open = at > REACH ? (set.length - fretted.length) * COST.open : 0;
      shapes.push({ places, at, string, cost: cost + reach + open + at * COST.low });
    }
  };
  const used = new Set(chosen.flatMap((f) => (f ? [f.string] : [])));
  const place = (i: number, places: Place[]) => {
    if (i === notes.length)
      return add(
        places,
        places.every((f, k) => f === chosen[k]),
      );
    if (chosen[i]) return place(i + 1, [...places, chosen[i]]);
    let reached = false;
    tuning.forEach((open, s) => {
      const fret = notes[i].pitch - open;
      if (fret < 0 || fret > MAX_FRET) return;
      reached = true;
      if (used.has(s + 1)) return;
      used.add(s + 1);
      place(i + 1, [...places, { string: s + 1, fret }]);
      used.delete(s + 1);
    });
    if (!reached) place(i + 1, [...places, undefined]);
  };
  place(0, []);
  // More notes than there are strings, or than the hand can hold: each at its lowest fret, as far as the strings go.
  if (!shapes.length) {
    const kept = new Map(chosen.flatMap((f, i) => (f ? [[i, f] as const] : [])));
    add(
      finger(
        notes.map((n) => n.pitch),
        tuning,
        kept,
      ),
      true,
    );
  }
  return shapes.sort((a, b) => a.cost - b.cost).slice(0, KEPT);
}

/**
 * A string and a fret for every note of a part, by note ID, chosen so that the hand moves as little as the music allows: a run stays in one
 * position, and a move falls where there is time for it. A pitch that no string reaches has no entry, nor has a note of a chord that finds no
 * free string. `tuning` is the sounding pitch of each open string, first string first (the `tab` of a staff in `INSTRUMENTS`).
 */
export function fingerNotes(notes: readonly FingerNote[], tuning: readonly number[], options: FingerOptions = {}): Map<string, Fret> {
  const groups = groupsOf(notes);
  let steps: Step[] = [];
  groups.forEach((group, g) => {
    const before = groups[g - 1];
    // How much of a move is felt: all of it between fast notes, little of it after a long note or a rest.
    const hurry = before ? 1 / (1 + 0.15 * (group.start - before.start) + 0.7 * Math.max(0, group.start - before.end)) : 0;
    const moving = (from: Step, to: Shape) => {
      let cost = 0;
      let far = Math.abs(from.hand - to.at);
      if (from.string !== undefined && to.string !== undefined) cost += Math.abs(from.string - to.string) * COST.string;
      // A slide or a hammer-on that ends here goes on on its string, and a slide not to the open string. A slide can take the hand along for free.
      for (const [string, r] of from.ringing) {
        if (!r.into || r.end > group.start + RINGS) continue;
        const landing = to.places.find((f) => f?.string === string);
        if (!landing || (r.into === "slide" && !landing.fret)) cost += COST.mark;
        else if (r.into === "slide") far = Math.min(far, Math.abs(from.hand + landing.fret - r.fret - to.at));
      }
      if (!to.at) cost += 0.25 * COST.open * Math.max(0, from.at - REACH);
      else if (far) cost += (COST.move + far * COST.moveFret) * hurry;
      for (const f of to.places) {
        const rings = f && from.ringing.get(f.string);
        if (rings && rings.end > group.start + RINGS && rings.fret !== f.fret) cost += COST.cut;
      }
      return cost;
    };
    steps = shapesOf(group.notes, tuning, options).map((shape) => {
      let from: Step | undefined;
      let total = shape.cost;
      for (const s of steps) {
        const cost = s.total + moving(s, shape) + shape.cost;
        if (!from || cost < total) [from, total] = [s, cost];
      }
      const ringing = new Map([...(from?.ringing ?? [])].filter(([, r]) => r.end > group.start + RINGS));
      shape.places.forEach((f, i) => {
        const n = group.notes[i];
        if (f) ringing.set(f.string, { end: n.start + n.duration, fret: f.fret, into: into(options.marks?.[n.id]) });
      });
      return { ...shape, total, hand: shape.at || (from?.hand ?? 1), ringing, from };
    });
  });
  const out = new Map<string, Fret>();
  let step = steps.length ? steps.reduce((best, s) => (s.total < best.total ? s : best)) : undefined;
  for (let g = groups.length - 1; step; g--, step = step.from) {
    const { places } = step;
    groups[g].notes.forEach((n, i) => places[i] && out.set(n.id, places[i]));
  }
  return out;
}
