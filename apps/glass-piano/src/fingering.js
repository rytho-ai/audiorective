// Which finger takes which note, and where the hand stands for it, chosen over a whole piece before it starts. Fingers count from the
// thumb (0) to the little finger (4). A hand's place is the key its middle finger rests on, in white-key widths.
import { isBlack, keyX } from "./score.js";

/** Where a finger rests, in white keys from the middle finger. */
export const spread = (h, f) => (h ? f - 2 : 2 - f);
/** How far a finger still holds its key while the hand moves, in white keys: toward the thumb's side, toward the little finger's side. */
const HOLD = [
  [-1.7, 1.3], // the hand passes over the thumb
  [-1.3, 0.6],
  [-0.8, 0.8],
  [-0.6, 1.2],
  [-0.4, 1.5],
];
/** How much too far finger `f` would have to hold key `n` with the hand at `place`. */
export function overreach(h, f, n, place) {
  const off = (keyX(n) - spread(h, f) - place) * (h ? 1 : -1);
  return Math.max(0, HOLD[f][0] - off, off - HOLD[f][1]);
}

function choices(notes, h) {
  const sets = [];
  const walk = (from, picked) => {
    if (picked.length === notes.length) return sets.push(picked);
    for (let f = from; f < 5; f++) walk(f + 1, [...picked, f]);
  };
  walk(0, []);
  // notes come lowest first: the right hand reaches them thumb first, the left little finger first
  return h ? sets : sets.map((s) => s.map((_, i) => s[s.length - 1 - i]));
}

/** The ways one hand can take these notes together: which fingers, and the hand up to a key beside where they would rest. */
export function ways(notes, h) {
  const list = [];
  for (const fingers of choices(notes, h)) {
    const places = notes.map((a, i) => keyX(a.n) - spread(h, fingers[i])),
      middle = places.reduce((s, v) => s + v, 0) / places.length;
    for (const aside of [0, -0.5, 0.5, -1, 1]) {
      const place = middle + aside;
      let own = 0;
      notes.forEach((a, i) => {
        const off = Math.abs(places[i] - place);
        own += off * 0.9 + off * off * 0.8 + overreach(h, fingers[i], a.n, place) * 6;
        if (isBlack(a.n)) own += [8, 0, 0, 0.5, 5][fingers[i]];
      });
      list.push({ fingers, place, own, notes });
    }
  }
  return list;
}

/** Writes `finger` on every note of one hand and returns its groups (notes struck together) with the place of the hand for each. */
export function finger(score, h) {
  const byStart = new Map();
  for (const a of score)
    if (a.h === h) {
      if (!byStart.has(a.start)) byStart.set(a.start, []);
      byStart.get(a.start).push(a);
    }
  const groups = [...byStart.entries()].sort((a, b) => a[0] - b[0]).map(([start, notes]) => ({ start, notes: notes.sort((a, b) => a.n - b.n) }));
  let states = null,
    before = 0;
  for (const g of groups) {
    const gap = Math.min(2, g.start - before);
    before = g.start;
    states = ways(g.notes, h).map((way) => {
      if (!states) return { ...way, total: way.own, back: null };
      let best = { total: Infinity, back: null };
      for (const s of states) {
        const moved = Math.abs(way.place - s.place);
        let c = s.total + way.own + moved * 0.7 + (moved * moved * 0.35) / gap + (moved > 0.2 ? 0.7 : 0);
        s.notes.forEach((b, j) => {
          // the last notes are held until the next ones are struck
          c += overreach(h, s.fingers[j], b.n, way.place) * 2.5;
          g.notes.forEach((a, i) => {
            if (s.fingers[j] === way.fingers[i] && a.n !== b.n) c += 6;
            if (s.fingers[j] !== way.fingers[i] && a.n === b.n) c += 1.2;
            // no crossing: a higher key wants a finger further to the treble side
            const side = Math.sign(keyX(a.n) - keyX(b.n)),
              to = Math.sign(spread(h, way.fingers[i]) - spread(h, s.fingers[j]));
            if (side && to && side !== to) c += way.fingers[i] && s.fingers[j] ? 9 : 1.2;
          });
        });
        if (c < best.total) best = { total: c, back: s };
      }
      return { ...way, ...best };
    });
  }
  let s = states?.reduce((a, b) => (b.total < a.total ? b : a));
  for (let i = groups.length - 1; i >= 0; i--, s = s.back) {
    groups[i].place = s.place;
    groups[i].black = groups[i].notes.some((a) => isBlack(a.n));
    groups[i].notes.forEach((a, j) => (a.finger = s.fingers[j]));
  }
  return groups;
}
