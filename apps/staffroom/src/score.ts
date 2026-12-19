import { defineExtension } from "@audiorective/daw";
import { Project, type ProjectClip } from "@audiorective/daw/project";
import { INSTRUMENTS, SPLIT_PITCH, isTab, type InstrumentId } from "./instruments";
import { BEATS_PER_MEASURE, type Spelling } from "./notation";

export type NoteInit = { pitch: number; velocity: number; start: number; duration: number };
export type MidiProjectClip = Extract<ProjectClip, { kind: "midi" }>;

export const YOU = "you";
export const AGENT = "agent";

/** Which instrument each MIDI track is, saved in the song so undo and reopen keep it. */
export const partsExt = defineExtension({
  id: "score.parts",
  version: 1,
  defaultValue: (): Record<string, InstrumentId> => ({}),
});
/** Enharmonic choices by note ID (only where a note differs from the default spelling). */
export const spellingExt = defineExtension({
  id: "score.spelling",
  version: 1,
  defaultValue: (): Record<string, Spelling> => ({}),
});
/** String (1 = highest) and fret by note ID, where a player chose them; other notes are fingered automatically. */
export const fretsExt = defineExtension({
  id: "score.frets",
  version: 1,
  defaultValue: (): Record<string, { string: number; fret: number }> => ({}),
});

/** Guitar technique on one note: a bend of a half (1) or whole (2) tone, a slide or hammer-on/pull-off into the next note, palm mute, vibrato. */
export type Technique = { bend?: 1 | 2; slide?: boolean; legato?: boolean; pm?: boolean; vibrato?: boolean };
export const techniquesExt = defineExtension({
  id: "score.techniques",
  version: 1,
  defaultValue: (): Record<string, Technique> => ({}),
});

export type Part = Readonly<{ trackId: string; clipId: string; instrument: InstrumentId }>;

const n = (name: string): number => {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name)!;
  const pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]]!;
  return (Number(m[3]) + 1) * 12 + pc + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
};
/** Build notes from "pitch:beats" tokens, chords as "C4+E4+G4:2", rests as "r:1". */
export function phrase(bar: number, tokens: string): NoteInit[] {
  const out: NoteInit[] = [];
  let at = bar * BEATS_PER_MEASURE;
  for (const token of tokens.trim().split(/\s+/)) {
    const [pitches, beats] = token.split(":");
    const duration = Number(beats);
    if (pitches !== "r") for (const p of pitches.split("+")) out.push({ pitch: n(p), velocity: 0.78, start: at, duration });
    at += duration;
  }
  return out;
}
const lines = (bars: string[], shift = 0): NoteInit[] => bars.flatMap((t, i) => phrase(i, t)).map((x) => ({ ...x, pitch: x.pitch + shift }));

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
type Seed = { instrument: InstrumentId; notes?: NoteInit[]; frets?: FretNote[]; techAt?: { start: number; tech: Technique }[] };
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
export type Template = { id: string; name: string; hint: string; title: string; bpm: number; parts: Seed[] };

export const TEMPLATES: Template[] = [
  {
    id: "demo",
    name: "小練習曲",
    hint: "長笛、小提琴、大提琴、鋼琴，Agent 劇本最齊全",
    title: "小練習曲",
    bpm: 88,
    parts: [{ instrument: "flute", notes: lines(MELODY) }, { instrument: "violin" }, { instrument: "cello" }, { instrument: "piano" }],
  },
  {
    id: "piano",
    name: "鋼琴",
    hint: "大譜表，右手旋律、左手低音",
    title: "鋼琴小品",
    bpm: 88,
    parts: [{ instrument: "piano", notes: [...lines(MELODY, -12), ...lines(["C3:4", "A2:4", "F2:4", "G2:4", "C3:4", "D3:4", "G2:4", "C3:4"])] }],
  },
  {
    id: "satb",
    name: "四部合唱 SATB",
    hint: "兩行譜各放兩個聲部，和聲作業的格式",
    title: "四部聖詠",
    bpm: 72,
    parts: [
      { instrument: "soprano", notes: lines(CHORALE.s) },
      { instrument: "alto", notes: lines(CHORALE.a) },
      { instrument: "tenor", notes: lines(CHORALE.t) },
      { instrument: "bass", notes: lines(CHORALE.b) },
    ],
  },
  {
    id: "quartet",
    name: "弦樂四重奏",
    hint: "兩把小提琴、中提琴（中音譜號）、大提琴",
    title: "四重奏",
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
    name: "移調管樂",
    hint: "長笛、單簧管 B♭、小號 B♭：譜上寫的不是實際音高",
    title: "管樂三重奏",
    bpm: 88,
    parts: [
      { instrument: "flute", notes: lines(MELODY) },
      { instrument: "clarinet", notes: lines(CHORALE.a) },
      { instrument: "trumpet", notes: lines(CHORALE.t, 12) },
    ],
  },
  {
    id: "guitar",
    name: "吉他獨奏",
    hint: "五線譜和六線譜連動，琶音照指定的弦和格",
    title: "吉他練習曲",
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
    name: "搖滾樂團",
    hint: "主奏、節奏吉他和電貝斯",
    title: "車庫練團",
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
    ],
  },
];

export function createScore(templateId: string): { project: Project; template: Template } {
  const template = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0];
  const project = new Project({ title: template.title, bpm: template.bpm, signature: [4, 4] });
  const map: Record<string, InstrumentId> = {};
  const frets: Record<string, { string: number; fret: number }> = {};
  const techniques: Record<string, Technique> = {};
  for (const seed of template.parts) {
    const inst = INSTRUMENTS[seed.instrument];
    const track = project.addTrack(inst.name, "midi");
    const notes = seed.notes ?? seed.frets?.map(({ pitch, velocity, start, duration }) => ({ pitch, velocity, start, duration })) ?? [];
    const clip = project.addMidiClip(track.id, { notes, duration: 8 * BEATS_PER_MEASURE }, 0, { name: inst.name });
    map[track.id] = seed.instrument;
    if (seed.frets && clip.kind === "midi") {
      // Notes keep the order they were given; pair each written note with its chosen string and fret.
      const written = clip.midi.notes.value;
      seed.frets.forEach((f) => {
        const note = written.find((x) => x.start === f.start && x.pitch === f.pitch && !frets[x.id]);
        if (note) frets[note.id] = { string: f.string, fret: f.fret };
        if (note && f.tech) techniques[note.id] = f.tech;
      });
    }
    if (seed.techAt && clip.kind === "midi")
      for (const { start, tech } of seed.techAt) for (const note of clip.midi.notes.value) if (note.start === start) techniques[note.id] = tech;
  }
  project.extension(partsExt).set(map);
  project.extension(fretsExt).set(frets);
  project.extension(techniquesExt).set(techniques);
  project.clearHistory();
  return { project, template };
}

export function midiClip(project: Project, clipId: string): MidiProjectClip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip && clip.kind === "midi") return clip;
  }
  return undefined;
}

/** The parts in track order, with the instrument the song says each one is. */
export function readParts(project: Project): Part[] {
  const map = project.extension(partsExt).value;
  return project.tracks
    .filter((t) => t.kind === "midi" && t.clips.length)
    .map((t) => ({ trackId: t.id, clipId: t.clips[0].id, instrument: map[t.id] ?? "piano" }));
}

export function measureCount(project: Project, parts: readonly Part[]): number {
  const clip = parts.length ? midiClip(project, parts[0].clipId) : undefined;
  return clip ? Math.max(1, Math.round(clip.duration / BEATS_PER_MEASURE)) : 8;
}

/** Does this note belong on the given staff of its part? Only split instruments divide their notes. */
export function onStaff(instrument: InstrumentId, staff: number, pitch: number): boolean {
  const inst = INSTRUMENTS[instrument];
  if (!inst.split) return true;
  return staff === 0 ? pitch >= SPLIT_PITCH : pitch < SPLIT_PITCH;
}

/** A sensible written pitch to start typing on a staff. */
const VOICE_START: Partial<Record<InstrumentId, number>> = { soprano: 72, alto: 64, tenor: 57, bass: 48 };
export function staffMiddle(instrument: InstrumentId, staff: number): number {
  const voice = VOICE_START[instrument];
  if (voice !== undefined) return voice;
  const spec = INSTRUMENTS[instrument].staves[staff];
  if (isTab(spec)) return spec.tab[Math.floor(spec.tab.length / 2)] + INSTRUMENTS[instrument].transpose;
  return spec.clef === "treble" ? 71 : spec.clef === "alto" ? 60 : 50;
}
