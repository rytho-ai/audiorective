import { Project } from "@audiorective/daw/project";
import { fretsExt, keyExt, marksExt, partsExt, repeatsExt } from "@audiorective/daw/score";
import { syncRoom } from "./room";
import {
  beatsOf,
  DRUM_PATTERNS,
  emptyMarks,
  type Fret,
  type InstrumentId,
  LYRIC_MARK,
  type LyricLine,
  type MarksData,
  parseDrumPattern,
  type PatternOptions,
  type RepeatMarks,
  syllablesOf,
} from "@audiorective/score";
import { translate, t, type Language, type MsgId } from "./i18n";
import { instrumentName } from "./names";

/** Guitar techniques as the templates write them; `createScore` stores them as `guitar.*` marks. */
type Technique = { bend?: 1 | 2; slide?: boolean; legato?: boolean; pm?: boolean; vibrato?: boolean };
const techniqueMarks = (t: Technique): Record<string, Record<string, unknown>> => ({
  ...(t.bend ? { "guitar.bend": { semitones: t.bend } } : {}),
  ...(t.slide ? { "guitar.slide": {} } : {}),
  ...(t.legato ? { "guitar.legato": {} } : {}),
  ...(t.pm ? { "guitar.pm": {} } : {}),
  ...(t.vibrato ? { "guitar.vibrato": {} } : {}),
});

/** A note to place. `name` is how it is written (`"Cb5"`) when that is not the key's own spelling of `pitch`; `voice` the voice of its staff it is written in (absent: automatic). */
export type NoteInit = { pitch: number; velocity: number; start: number; duration: number; name?: string; voice?: 1 | 2 };

const n = (name: string): number => {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name)!;
  const pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]]!;
  return (Number(m[3]) + 1) * 12 + pc + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
};
/** Build notes from "pitch:beats" tokens, chords as "C4+E4+G4:2", rests as "r:1". `barBeats` is the length of a bar in beats (4 for 4/4). */
export function phrase(bar: number, tokens: string, barBeats = 4): NoteInit[] {
  const out: NoteInit[] = [];
  let at = bar * barBeats;
  for (const token of tokens.trim().split(/\s+/)) {
    const [pitches, beats] = token.split(":");
    const duration = Number(beats);
    if (pitches !== "r") for (const p of pitches.split("+")) out.push({ pitch: n(p), velocity: 0.78, start: at, duration });
    at += duration;
  }
  return out;
}
const lines = (bars: string[], shift = 0, barBeats = 4): NoteInit[] =>
  bars.flatMap((t, i) => phrase(i, t, barBeats)).map((x) => ({ ...x, pitch: x.pitch + shift }));

/**
 * Drum notes from one mini-pattern per bar (`score/drums.ts` syntax; a bar of `""` is silent). A pattern's own cells run from its bar's
 * first beat; `cell` is the cell size of that bar's pattern. Every hit is as long as its cell, which is all a drum hit needs.
 */
function drumBars(bars: readonly (string | { pattern: string; cell: NonNullable<PatternOptions["cell"]> })[], barBeats = 4): NoteInit[] {
  return bars.flatMap((bar, i) => {
    const { pattern, cell } = typeof bar === "string" ? { pattern: bar, cell: undefined } : bar;
    if (!pattern) return [];
    return parseDrumPattern(pattern, cell ? { cell } : {}).notes.map((n) => ({
      pitch: n.pitch,
      velocity: 0.8,
      start: i * barBeats + n.start,
      duration: n.duration,
    }));
  });
}
/** The rock band's kit: the one-bar rock groove, a crash instead of the hi-hat on the first downbeat, and a tom fill in bar 8. */
const ROCK_DRUMS = drumBars([
  "hh: .xxxxxxx | sd: ..x...x. | bd: x...x... | cr: x.......",
  ...Array.from({ length: 6 }, () => DRUM_PATTERNS.rock),
  {
    pattern:
      "hh: x.x.x.x......... | bd: x.......x....... | sd: ....x.x......... | ht: ........xxxx.... | hft: ............xx.. | lft: ..............xx",
    cell: "16",
  },
]);

const MELODY = [
  "E5:1 G5:1 C6:2",
  "B5:1 A5:0.5 G5:0.5 A5:2",
  "F5:1 A5:1 D6:1 C6:1",
  "B5:2 G5:2",
  "E5:0.5 F5:0.5 G5:1 C6:1 E6:1",
  "D6:1 C6:0.5 B5:0.5 A5:2",
  "G5:1 E5:1 F5:1 D5:1",
  "C5:4",
];
// A four-bar chorale (I V | vi IV | ii V | I), checked for parallel fifths and octaves and voice spacing.
const CHORALE = {
  s: ["C5:2 B4:2", "C5:2 A4:2", "A4:2 B4:2", "C5:4"],
  a: ["E4:2 D4:2", "C4:2 C4:2", "D4:2 D4:2", "E4:4"],
  t: ["G3:2 G3:2", "E3:2 F3:2", "F3:2 G3:2", "G3:4"],
  b: ["C3:2 G2:2", "A2:2 F2:2", "D3:2 G2:2", "C3:4"],
};
// Em9, Cmaj7, G6, Dadd9 as (string from low E, fret) pairs in eighths, like guitar-studio's demo riff.
const RIFF: [number, number][] = [
  [0, 0],
  [3, 4],
  [2, 5],
  [4, 3],
  [5, 2],
  [3, 4],
  [4, 0],
  [1, 2],
  [1, 3],
  [3, 0],
  [4, 0],
  [5, 3],
  [4, 5],
  [3, 0],
  [5, 0],
  [4, 3],
  [0, 3],
  [2, 0],
  [3, 4],
  [4, 3],
  [5, 0],
  [4, 3],
  [3, 0],
  [0, 2],
  [2, 0],
  [3, 2],
  [4, 3],
  [5, 5],
  [4, 3],
  [5, 2],
  [5, 0],
  [4, 3],
];

type FretNote = NoteInit & { string: number; fret: number; tech?: Technique };
/** `techAt` marks every note of the part that starts at that beat. */
type Seed = {
  instrument: InstrumentId;
  notes?: NoteInit[];
  frets?: FretNote[];
  techAt?: { start: number; tech: Technique }[];
  /** Verses of lyrics, written as words with hyphens inside them ("Morn-ing light"); each syllable goes on the next note in time order. */
  lyrics?: string[];
};
/** A note on a guitar string (1 = high E) at a fret, from a start beat. */
const g = (string: number, fret: number, start: number, duration: number, tech?: Technique): FretNote => ({
  pitch: [64, 59, 55, 50, 45, 40][string - 1] + fret,
  velocity: 0.8,
  start,
  duration,
  string,
  fret,
  ...(tech ? { tech } : {}),
});
// Bars 5-6 of the guitar template: one example of every technique mark.
const LICK: FretNote[] = [
  g(3, 7, 16, 1, { bend: 2 }),
  g(3, 5, 17, 0.5, { legato: true }),
  g(3, 7, 17.5, 0.5),
  g(2, 5, 18, 1, { slide: true }),
  g(2, 8, 19, 1),
  g(4, 5, 20, 0.5, { pm: true }),
  g(4, 5, 20.5, 0.5, { pm: true }),
  g(4, 7, 21, 0.5, { pm: true }),
  g(4, 5, 21.5, 0.5, { pm: true }),
  g(3, 7, 22, 2, { vibrato: true }),
];
// A waltz in 3/4: melody over an oom-pah-pah left hand (C | G | Am | F | C | G | G7 | C).
const WALTZ_RIGHT = ["E5:1 G5:1 C6:1", "B5:1 A5:1 G5:1", "A5:1 C6:1 E6:1", "A5:3", "G5:1 E5:1 G5:1", "B5:1 G5:1 B5:1", "D6:1 C6:1 B5:1", "C6:3"];
const WALTZ_LEFT = [
  "C3:1 E3+G3:1 E3+G3:1",
  "G2:1 B2+D3:1 B2+D3:1",
  "A2:1 C3+E3:1 C3+E3:1",
  "F2:1 A2+C3:1 A2+C3:1",
  "C3:1 E3+G3:1 E3+G3:1",
  "G2:1 B2+D3:1 B2+D3:1",
  "G2:1 B2+D3+F3:1 B2+D3+F3:1",
  "C3+G3:3",
];
// A jig in 6/8 (two dotted-quarter beats a bar): a flute tune over a bass-and-chord guitar (G | Am | G | D | G | C | D | G).
const JIG_TUNE = [
  "G5:0.5 B5:0.5 D6:0.5 G5:0.5 B5:0.5 D6:0.5",
  "C6:1.5 A5:1.5",
  "B5:0.5 A5:0.5 G5:0.5 F#5:0.5 G5:0.5 A5:0.5",
  "D5:1.5 r:1.5",
  "G5:0.5 B5:0.5 D6:0.5 G6:0.5 D6:0.5 B5:0.5",
  "C6:1 B5:0.5 A5:1 G5:0.5",
  "F#5:0.5 G5:0.5 A5:0.5 D5:1.5",
  "G5:3",
];
const JIG_GUITAR = [
  "G2:1.5 D3+G3+B3:1.5",
  "A2:1.5 E3+A3+C4:1.5",
  "G2:1.5 D3+G3+B3:1.5",
  "D3:1.5 A3+D4+F#4:1.5",
  "G2:1.5 D3+G3+B3:1.5",
  "C3:1.5 G3+C4+E4:1.5",
  "D3:1.5 A3+D4+F#4:1.5",
  "G2+D3+G3+B3:3",
];

/** A template as authored: its notes and settings. Its words (menu name, one-line hint, piece title) are messages `tpl.<id>.*`. */
type TemplateSeed = {
  id: string;
  bpm: number;
  signature?: readonly [number, number];
  /** Key signature in fifths (G major is 1); C major without it. */
  key?: number;
  /** Repeat marks by measure, counting from 0. */
  repeats?: RepeatMarks;
  parts: Seed[];
};

/** A template with its words in the language in use (read when needed, so a language switch shows in the menu and in new pieces). */
export type Template = TemplateSeed & { readonly name: string; readonly hint: string; readonly title: string };

const SEEDS: TemplateSeed[] = [
  {
    id: "demo",
    bpm: 88,
    parts: [{ instrument: "flute", notes: lines(MELODY) }, { instrument: "violin" }, { instrument: "cello" }, { instrument: "piano" }],
  },
  {
    id: "piano",
    bpm: 88,
    parts: [{ instrument: "piano", notes: [...lines(MELODY, -12), ...lines(["C3:4", "A2:4", "F2:4", "G2:4", "C3:4", "D3:4", "G2:4", "C3:4"])] }],
  },
  {
    id: "waltz",
    bpm: 138,
    signature: [3, 4],
    // Bars 1-3 repeat; bar 4 is the first ending and bar 5 the second. Plays 1 2 3 4, 1 2 3 5 6 7 8.
    repeats: { 0: { startRepeat: true }, 3: { endRepeat: { times: 2 }, volta: { passes: [1] } }, 4: { volta: { passes: [2] } } },
    parts: [{ instrument: "piano", notes: [...lines(WALTZ_RIGHT, 0, 3), ...lines(WALTZ_LEFT, 0, 3)] }],
  },
  {
    id: "dscoda",
    bpm: 88,
    // Plays 1-6, jumps from bar 6 to the Segno at bar 2, plays 2-4 and leaves at "To Coda" for the Coda at bar 7: 1 2 3 4 5 6 2 3 4 7 8.
    repeats: { 1: { segno: true }, 3: { toCoda: true }, 5: { jump: "dsAlCoda" }, 6: { coda: true } },
    parts: [{ instrument: "piano", notes: [...lines(MELODY, -12), ...lines(["C3:4", "A2:4", "F2:4", "G2:4", "C3:4", "D3:4", "G2:4", "C3:4"])] }],
  },
  {
    id: "jig",
    bpm: 150,
    signature: [6, 8],
    key: 1,
    parts: [
      { instrument: "flute", notes: lines(JIG_TUNE, 0, 3) },
      { instrument: "guitar", notes: lines(JIG_GUITAR, 0, 3) },
    ],
  },
  {
    id: "satb",
    bpm: 72,
    parts: [
      {
        instrument: "soprano",
        notes: lines(CHORALE.s),
        lyrics: ["Morn-ing light a-wakes the day", "Eve-ning stars a-rise in gold"],
      },
      { instrument: "alto", notes: lines(CHORALE.a) },
      { instrument: "tenor", notes: lines(CHORALE.t) },
      { instrument: "bass", notes: lines(CHORALE.b) },
    ],
  },
  {
    id: "quartet",
    bpm: 72,
    parts: [
      { instrument: "violin", notes: lines(CHORALE.s) },
      { instrument: "violin", notes: lines(CHORALE.a) },
      { instrument: "viola", notes: lines(CHORALE.t) },
      { instrument: "cello", notes: lines(CHORALE.b) },
    ],
  },
  {
    id: "winds",
    bpm: 88,
    parts: [
      { instrument: "flute", notes: lines(MELODY) },
      { instrument: "clarinet", notes: lines(CHORALE.a) },
      { instrument: "trumpet", notes: lines(CHORALE.t, 12) },
    ],
  },
  {
    id: "guitar",
    bpm: 84,
    parts: [
      {
        instrument: "guitar",
        frets: [...RIFF.map(([s, f], i) => g(6 - s, f, i * 0.5, 0.5)), ...LICK],
      },
    ],
  },
  {
    id: "rock",
    bpm: 112,
    parts: [
      { instrument: "electric" },
      {
        instrument: "drive",
        techAt: [0, 0.5, 1, 1.5, 8, 8.5, 9, 9.5].map((start) => ({ start, tech: { pm: true } })),
        notes: lines(
          [
            "E3+B3+E4:0.5 E3+B3+E4:0.5 E3+B3+E4:0.5 E3+B3+E4:0.5 G3+D4+G4:1 A3+E4+A4:1",
            "E3+B3+E4:0.5 E3+B3+E4:0.5 E3+B3+E4:0.5 E3+B3+E4:0.5 D4+A4+D5:1 C4+G4+C5:1",
          ].concat(["E3+B3+E4:0.5 E3+B3+E4:0.5 E3+B3+E4:0.5 E3+B3+E4:0.5 G3+D4+G4:1 A3+E4+A4:1", "E3+B3+E4:0.5 E3+B3+E4:0.5 G3+D4+G4:1 A3+E4+A4:2"]),
          -12,
        ),
      },
      {
        instrument: "bassguitar",
        notes: lines([
          "E1:0.5 E1:0.5 E1:0.5 E1:0.5 G1:1 A1:1",
          "E1:0.5 E1:0.5 E1:0.5 E1:0.5 D2:1 C2:1",
          "E1:0.5 E1:0.5 E1:0.5 E1:0.5 G1:1 A1:1",
          "E1:0.5 E1:0.5 G1:1 A1:2",
        ]),
      },
      { instrument: "drums", notes: ROCK_DRUMS },
    ],
  },
];

const word = (id: string, part: "name" | "hint" | "title") => t(`tpl.${id}.${part}` as MsgId);
export const TEMPLATES: Template[] = SEEDS.map((seed) =>
  Object.defineProperties({ ...seed } as Template, {
    name: { get: () => word(seed.id, "name"), enumerable: true },
    hint: { get: () => word(seed.id, "hint"), enumerable: true },
    title: { get: () => word(seed.id, "title"), enumerable: true },
  }),
);

/** The title a template gives a new piece in `lang`; a piece still carrying it follows a language switch. */
export const templateTitle = (id: string, lang: Language): string => translate(lang, `tpl.${id}.title` as MsgId);

export function createScore(templateId: string): { project: Project; template: Template } {
  const template = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
  const signature = template.signature ?? ([4, 4] as const);
  const project = new Project({ title: template.title, bpm: template.bpm, signature });
  const map: Record<string, InstrumentId> = {};
  const frets: Record<string, Fret> = {};
  const marks: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const seed of template.parts) {
    const track = project.addTrack(instrumentName(seed.instrument), "midi");
    const notes = seed.notes ?? seed.frets?.map(({ pitch, velocity, start, duration }) => ({ pitch, velocity, start, duration })) ?? [];
    const clip = project.addMidiClip(track.id, { notes, duration: 8 * beatsOf(...signature) }, 0, { name: instrumentName(seed.instrument) });
    map[track.id] = seed.instrument;
    if (seed.frets && clip.kind === "midi") {
      // Notes keep the order they were given; pair each written note with its chosen string and fret.
      const written = clip.midi.notes.value;
      seed.frets.forEach((f) => {
        const note = written.find((x) => x.start === f.start && x.pitch === f.pitch && !frets[x.id]);
        if (note) frets[note.id] = { string: f.string, fret: f.fret };
        if (note && f.tech) marks[note.id] = techniqueMarks(f.tech);
      });
    }
    if (seed.lyrics && clip.kind === "midi") {
      const order = [...new Set(clip.midi.notes.value.map((x) => x.start))].sort((a, b) => a - b);
      const top = (start: number) => clip.midi.notes.value.filter((x) => x.start === start).sort((a, b) => b.pitch - a.pitch)[0];
      const verses = seed.lyrics.map(syllablesOf);
      order.forEach((start, i) => {
        const lines: LyricLine[] = verses.map((v) => v[i] ?? null);
        if (lines.some(Boolean)) marks[top(start).id] = { ...marks[top(start).id], [LYRIC_MARK]: { lines } };
      });
    }
    if (seed.techAt && clip.kind === "midi")
      for (const { start, tech } of seed.techAt)
        for (const note of clip.midi.notes.value) if (note.start === start) marks[note.id] = techniqueMarks(tech);
  }
  project.extension(partsExt).set(map);
  if (template.repeats) project.extension(repeatsExt).set(template.repeats);
  project.extension(fretsExt).set(frets);
  if (template.key) project.extension(keyExt).set({ fifths: template.key });
  const data: MarksData = { ...emptyMarks(), notes: marks };
  project.extension(marksExt).set(data);
  syncRoom(project);
  project.clearHistory();
  return { project, template };
}
