// The one source of truth for the music: a list of MIDI-style notes (beats, velocity 0..1).
// The clock plays exactly this list (MidiClip), and chart.ts derives both charts from it.
import type { NoteInit } from "@audiorective/midi";

export const BPM = 120;
export const SPB = 60 / BPM; // seconds per beat
export const LEAD_IN_BEATS = 4; // silent count-in before beat 0
export const BARS = 24; // 24 bars of song + 1 outro bar
export const SONG_BEATS = (BARS + 1) * 4; // 100 beats = 50 s
export const SONG_SECONDS = SONG_BEATS * SPB;

/** MIDI channels select the voice: the instrument adapter routes on them. */
export const CH = { bass: 1, lead: 2, drums: 9 } as const;
/** Drum pitches. 35 and 40 are the big (accent) hits: kick + crash, snare + clap. */
export const DRUM = { bigKick: 35, kick: 36, snare: 38, bigSnare: 40, hat: 42, crash: 49 } as const;

const ROOTS = [45, 48, 43, 40]; // Am | C | G | Em (bass roots, all inside A minor pentatonic)
const PENT = [69, 72, 74, 76, 79]; // A4 C5 D5 E5 G5 = the five highway lanes, in order
/** Pitch of a lead scale degree (0 = A4); degree % 5 is the highway lane. */
export const leadPitch = (deg: number) => PENT[deg % 5] + 12 * Math.floor(deg / 5);

type L = [beat: number, deg: number, dur: number];
const VERSE: L[][] = [
  [
    [0, 2, 1],
    [1.5, 3, 0.5],
    [2, 4, 1],
    [3.5, 3, 0.5],
  ],
  [
    [0, 2, 2],
    [2, 1, 1],
    [3, 0, 1],
  ],
  [
    [0, 1, 1],
    [1.5, 2, 0.5],
    [2, 3, 1],
    [3.5, 2, 0.5],
  ],
  [
    [0, 1, 2],
    [2, 0, 2],
  ],
];
const BUILD: L[][] = [
  [
    [0, 3, 2],
    [2, 4, 2],
  ],
  [
    [0, 5, 3],
    [3, 4, 1],
  ],
  [
    [0, 3, 2],
    [2, 2, 2],
  ],
  [
    [0, 4, 0.5],
    [0.5, 3, 0.5],
    [1, 2, 0.5],
    [1.5, 1, 0.5],
    [2, 0, 2],
  ],
];
const CHORUS: L[][] = [
  [
    [0, 5, 1],
    [1, 4, 0.5],
    [1.5, 3, 0.5],
    [2, 4, 1],
    [3, 5, 1],
  ],
  [
    [0, 6, 1.5],
    [1.5, 5, 0.5],
    [2, 4, 2],
  ],
  [
    [0, 5, 0.5],
    [0.5, 4, 0.5],
    [1, 3, 1],
    [2, 4, 0.5],
    [2.5, 5, 0.5],
    [3, 6, 1],
  ],
  [
    [0, 7, 3],
    [3, 5, 1],
  ],
];

// Drum patterns: 16 sixteenth steps per bar. k = kick, K = big kick, s = snare, S = big snare, h = hat.
type Bar = { k?: string; s?: string; h?: string };
const H8 = "h.h.h.h.h.h.h.h.";
const H16 = "hhhhhhhhhhhhhhhh";
const drumBars = (): Bar[] => {
  const out: Bar[] = [];
  const intro: Bar[] = [0, 1, 2, 3].map((i) => ({ k: "k.......k.......", h: H8, s: i === 3 ? "............s..." : "" }));
  const verse = (v2: boolean): Bar[] => [0, 1, 2, 3].map(() => ({ k: v2 ? "k.....k.k.k....." : "k.......k.k.....", s: "....s.......s...", h: H8 }));
  const build: Bar[] = [
    { k: "k.....k.k.....k.", s: "....s.......s...", h: H8 },
    { k: "k.....k.k.....k.", s: "....s.......s...", h: H8 },
    { k: "k.....k.k.....k.", s: "....s.......s...", h: H16 },
    { k: "k.......k.......", s: "........s.s.ssss", h: H16 },
  ];
  const chorus = (last: boolean): Bar[] => [
    { k: "K.......k.k.....", s: "....s.......s...", h: H16 },
    { k: "k.......k.k.....", s: "....s.......s...", h: H16 },
    { k: "k.....k.k.k.....", s: "....s.......s...", h: H16 },
    { k: "k.......k.......", s: last ? "....s.......S..." : "....s.......s...", h: H16 },
  ];
  out.push(...intro, ...verse(false), ...build, ...chorus(false), ...verse(true), ...chorus(true));
  out.push({ k: "K...............", s: "", h: "" }); // outro: one big hit
  return out;
};

export function buildSong(): NoteInit[] {
  const notes: NoteInit[] = [];
  let n = 0;
  const add = (channel: number, pitch: number, start: number, duration: number, velocity: number, tag: string) =>
    notes.push({ id: `${tag}${n++}`, channel, pitch, start, duration, velocity });

  drumBars().forEach((bar, b) => {
    const t0 = b * 4;
    for (let i = 0; i < 16; i++) {
      const at = t0 + i / 4;
      const kc = bar.k?.[i];
      if (kc === "k") add(CH.drums, DRUM.kick, at, 0.5, 1, "d");
      if (kc === "K") {
        add(CH.drums, DRUM.bigKick, at, 2, 1, "d");
      }
      const sc = bar.s?.[i];
      if (sc === "s") add(CH.drums, DRUM.snare, at, 0.5, 0.95, "d");
      if (sc === "S") add(CH.drums, DRUM.bigSnare, at, 1, 1, "d");
      if (bar.h?.[i] === "h") add(CH.drums, DRUM.hat, at, 0.25, i % 4 === 0 ? 0.55 : 0.35, "h");
    }
  });

  for (let b = 0; b <= BARS; b++) {
    const root = ROOTS[b % 4];
    const t0 = b * 4;
    const sec = Math.floor(b / 4);
    if (b === BARS) {
      add(CH.bass, root, t0, 3.5, 1, "b");
      continue;
    }
    if (sec === 0) {
      if (b >= 2) add(CH.bass, root, t0, 3.6, 1, "b");
    } else if (sec === 2) {
      for (let q = 0; q < 4; q++) add(CH.bass, root, t0 + q, 0.85, q === 0 ? 1 : 0.8, "b");
    } else {
      for (let k = 0; k < 8; k++) {
        const hi = sec >= 3 && sec !== 4 ? k % 4 === 3 : k === 7;
        add(CH.bass, root + (k % 2 === 1 ? 12 : 0) + (hi ? 7 : 0), t0 + k / 2, 0.4, k === 0 ? 1 : k % 2 === 0 ? 0.8 : 0.6, "b");
      }
    }
    const phrase = sec === 1 || sec === 4 ? VERSE[b % 4] : sec === 2 ? BUILD[b % 4] : sec === 3 || sec === 5 ? CHORUS[b % 4] : [];
    for (const [beat, deg, dur] of phrase) add(CH.lead, leadPitch(deg), t0 + beat, dur - 0.05, 0.9, "l");
  }
  add(CH.lead, leadPitch(0), BARS * 4, 3.5, 0.9, "l"); // outro hold
  return notes;
}
