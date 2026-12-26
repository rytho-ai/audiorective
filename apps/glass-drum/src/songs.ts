import type { Hit, PieceName } from "./pieces";

export interface Note {
  /** Quarter-note beats from the top of the piece. */
  beat: number;
  piece: PieceName;
  velocity: number;
  spot?: number;
}
export interface Song {
  id: string;
  name: string;
  /** The tempo the piece is written at; `seconds` and the picture use this scale. */
  bpm: number;
  /** Length in beats, ring-out included. */
  beats: number;
  notes: readonly Note[];
}

const KEEPS_TIME = new Set<PieceName>(["hat", "ride", "bell"]);
/** A drummer has two hands: a crash takes the place of the time-keeping stroke under it, and so does a fill that needs both. */
export function twoHands(notes: Note[], bpm: number): Note[] {
  notes.sort((a, b) => a.beat - b.beat);
  const together = (a: Note, b: Note) => (Math.abs(a.beat - b.beat) * 60) / bpm < 0.02;
  const feet = new Set<PieceName>(["kick", "pedal"]);
  const kept = notes.filter((n, i) => {
    // two strokes on one piece at one instant are one stroke: the louder
    if (notes.some((m, k) => k !== i && m.piece === n.piece && together(m, n) && (m.velocity > n.velocity || (m.velocity === n.velocity && k < i))))
      return false;
    if (!KEEPS_TIME.has(n.piece)) return true;
    const hands = notes.filter((m) => m !== n && m.piece !== "kick" && m.piece !== "pedal" && together(m, n));
    return hands.length < 2 && !hands.some((m) => m.piece === "crash");
  });
  // of more than two strokes at one instant the two loudest are played
  const louder = (a: Note, b: Note) => a.velocity > b.velocity || (a.velocity === b.velocity && kept.indexOf(a) < kept.indexOf(b));
  return kept.filter((n) => feet.has(n.piece) || kept.filter((m) => m !== n && !feet.has(m.piece) && together(m, n) && louder(m, n)).length < 2);
}

/** The drum part of "When the Saints Go Marching In" as arranged for the whole band: late sixteenths, a slow hip-hop beat. */
function saints(): Song {
  const bpm = 92;
  const S = (b: number) => (b * 60) / bpm;
  const swung = (b: number) => {
    const q = Math.round((b % 1) * 4);
    return S(q === 1 || q === 3 ? b + 0.075 : b);
  };
  let seed = 5;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const notes: Note[] = [];
  const hit = (b: number, piece: PieceName | "ghost", velocity: number, late = 0) => {
    const at = Math.max(0, swung(b) + late + r() * 0.004);
    const v = Math.min(1, velocity * (1 + 0.06 * r()));
    notes.push({ beat: (at * bpm) / 60, piece: piece === "ghost" ? "snare" : piece, velocity: piece === "ghost" ? v * 0.5 : v });
  };
  for (let i = 0; i < 4; i++) hit(i, "sticks", 0.8);
  hit(3.75, "kick", 0.5);
  for (let bar = 1; bar < 8; bar++) {
    const o = bar * 4,
      cut = bar === 6 ? 2 : 4;
    const kicks: [number, number][] =
      bar % 2
        ? [
            [0, 0.9],
            [0.75, 0.5],
            [2.5, 0.8],
          ]
        : [
            [0, 0.9],
            [1.75, 0.45],
            [2.5, 0.8],
            [3.25, 0.4],
          ];
    for (const [b, v] of kicks) if (b < cut) hit(o + b, "kick", v);
    for (const b of [1, 3]) if (b < cut) hit(o + b, "snare", 0.8, 0.008);
    if (cut === 4) hit(o + 3.75, "ghost", 0.3);
    hit(o + 1.75, "ghost", 0.22);
    for (let b = 0; b < cut; b += 0.5) hit(o + b, bar === 3 && b === 3.5 ? "open" : "hat", b % 1 ? 0.42 : 0.7);
    if (bar % 2 === 0 && cut === 4) hit(o + 2.75, "hat", 0.3);
  }
  hit(4, "crash", 0.55);
  hit(18.5, "tomHi", 0.5);
  hit(19, "tomHi", 0.6);
  hit(19.5, "tomLo", 0.65);
  hit(20, "crash", 0.45);
  hit(26, "kick", 0.9);
  hit(28, "crash", 0.75);
  hit(31.5, "snare", 0.6);
  hit(31.75, "snare", 0.7);
  hit(32, "kick", 1);
  hit(32, "crash", 0.8);
  return { id: "saints", name: "When the Saints", bpm, beats: 38.5, notes: twoHands(notes, bpm) };
}

/** A quiet bossa: rim clicks against the ride, the left foot on two and four, then the hi-hat opening and closing. */
function bossa(): Song {
  const notes: Note[] = [];
  let seed = 11;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const hit = (beat: number, piece: PieceName, velocity: number, spot?: number) =>
    notes.push({ beat: Math.max(0, beat + r() * 0.008), piece, velocity: velocity * (1 + 0.07 * r()), spot });
  for (let bar = 0; bar < 11; bar++) {
    const o = bar * 4,
      onHat = bar >= 4 && bar < 8,
      fill = bar === 10;
    for (const [b, v] of [
      [0, 0.56],
      [1.5, 0.34],
      [2, 0.5],
      [3.5, 0.32],
    ] as const)
      if (!(fill && b > 2)) hit(o + b, "kick", v);
    // under the crash that opens bar nine the rim is left out: the left hand is up at the cymbal
    for (const b of bar % 2 ? [1, 2.5] : [0, 1.5, 3]) if (!(fill && b >= 2) && !(bar === 8 && b === 0)) hit(o + b, "sidestick", 0.62);
    for (let b = 0; b < (fill ? 2 : 4); b += 0.5) {
      const v = b % 1 ? 0.3 : 0.5;
      if (onHat) hit(o + b, b === 3.5 && bar % 2 ? "open" : "hat", v * 0.85);
      else hit(o + b, bar >= 8 && b === 0 ? "bell" : "ride", bar >= 8 && b === 0 ? 0.55 : v);
    }
    if (!onHat) for (const b of [1, 3]) if (!(fill && b > 2)) hit(o + b, "pedal", 0.6);
  }
  hit(32, "crash", 0.4);
  for (const [b, piece, v] of [
    [42, "tomHi", 0.45],
    [42.25, "tomHi", 0.4],
    [42.5, "tomHi", 0.5],
    [42.75, "tomLo", 0.45],
    [43, "floor", 0.6],
    [43.5, "kick", 0.5],
  ] as const)
    hit(b, piece, v);
  hit(44, "kick", 0.7);
  hit(44, "crash", 0.55);
  return { id: "bossa", name: "Balcony Bossa", bpm: 104, beats: 49, notes: twoHands(notes, 104) };
}

export const SONGS: readonly Song[] = [saints(), bossa()];
export const songSeconds = (song: Song) => (song.beats * 60) / song.bpm;
export const songHits = (song: Song): Hit[] =>
  song.notes.map((n) => ({ at: (n.beat * 60) / song.bpm, piece: n.piece, velocity: n.velocity, spot: n.spot }));
