/**
 * Drum-kit notation rules. Pure functions, no audio and no VexFlow.
 *
 * A kit is written on a five-line percussion staff where the vertical position says WHICH piece is struck, not a pitch.
 * `GM_DRUMS` is the default drum map (General MIDI percussion keys); an app may pass its own `DrumMap` to every
 * function here. The layout reuses `layoutStaff`, so rests, dots, ties, tuplets and the meter rules are the ones the
 * other staves follow.
 *
 * Position strings. `position` is a VexFlow key string `<letter>/<octave>` (lower case, no accidental) read as on a
 * treble staff, which is how VexFlow draws a percussion clef: bottom line `e/4`, then `g/4`, `b/4`, `d/5`, top line
 * `f/5`; spaces `f/4`, `a/4`, `c/5`, `e/5`; `d/4` is the space below the staff, `g/5` the space above it, `a/5` the
 * first ledger line above. `staffStep` turns a position into steps above the bottom line (e/4 = 0, one per line or space).
 *
 * Noteheads (a deliberately small set): `normal` (drums), `x` (cymbals, hi-hats, side stick, tambourine), `diamond`
 * (ride bell), `triangle` (hand clap, cowbell). A renderer maps them to its own glyphs. An open hi-hat is the hi-hat's
 * `x` plus `articulation: "open"` (a small circle above).
 *
 * The map follows MuseScore's standard drumset and the Percussive Arts Society guide for the common pieces (bass drum
 * F4, snare C5, closed hi-hat G5 x, pedal hi-hat D4 x, ride F5 x, crash A5 x, high tom E5). The five toms below the high
 * tom, hand clap, cowbell and tambourine have no single convention, so they use free positions chosen here (see `GM_DRUMS`).
 */
import { TICKS_PER_BEAT, beatsOf, measureAtTick, type Measure, type MeasureMap, type Signature } from "./meter";
import { layoutStaff, type SourceNote, type WrittenEvent } from "./notation";
import { findGroups, groupAt, snapTick } from "./tuplets";

export type Notehead = "normal" | "x" | "diamond" | "triangle";
export type DrumVoice = "up" | "down";

export type DrumPiece = Readonly<{
  /** Short id used in the agent text and in patterns: `bd`, `sd`, `hh`. */
  id: string;
  /** MIDI keys that sound this piece; the first is the one input writes. */
  keys: readonly number[];
  name: Readonly<{ en: string; zh: string }>;
  /** VexFlow key on the percussion clef, `"g/5"`; see the module comment. */
  position: string;
  notehead: Notehead;
  /** Printed with the notehead: a circle over an open hi-hat. */
  articulation?: "open";
  /** Hands write up (stems up), feet write down. */
  voice: DrumVoice;
  /** One input letter (upper case); MuseScore's where it has one, see `GM_DRUMS`. */
  shortcut: string;
}>;

export type DrumMap = readonly DrumPiece[];

/**
 * The default map. Shortcuts: A B C D E F G follow MuseScore's drum input palette as recalled (A snare, B bass drum,
 * C crash, D ride, E high tom, F low floor tom, G closed hi-hat); this was NOT checked against a MuseScore install, so
 * treat those seven as unverified. Every other letter is chosen here: S side stick, P pedal hi-hat, O open hi-hat,
 * V high floor tom, L low tom, M low-mid tom, H high-mid tom, W ride bell, T tambourine, K cowbell, Y hand clap.
 * Free positions (no shared convention): toms e/4 g/4 a/4 b/4 d/5 e/5 from low floor to high, hand clap c/5 and cowbell
 * d/5 as triangles, tambourine b/5 as an x.
 */
export const GM_DRUMS: DrumMap = [
  { id: "bd", keys: [36, 35], name: { en: "Bass drum", zh: "大鼓" }, position: "f/4", notehead: "normal", voice: "down", shortcut: "B" },
  { id: "sd", keys: [38, 40], name: { en: "Snare", zh: "小鼓" }, position: "c/5", notehead: "normal", voice: "up", shortcut: "A" },
  { id: "ss", keys: [37], name: { en: "Side stick", zh: "邊擊" }, position: "c/5", notehead: "x", voice: "up", shortcut: "S" },
  { id: "cl", keys: [39], name: { en: "Hand clap", zh: "拍手" }, position: "c/5", notehead: "triangle", voice: "up", shortcut: "Y" },
  { id: "hh", keys: [42], name: { en: "Closed hi-hat", zh: "閉合腳踏鈸" }, position: "g/5", notehead: "x", voice: "up", shortcut: "G" },
  {
    id: "hho",
    keys: [46],
    name: { en: "Open hi-hat", zh: "開放腳踏鈸" },
    position: "g/5",
    notehead: "x",
    articulation: "open",
    voice: "up",
    shortcut: "O",
  },
  { id: "hhp", keys: [44], name: { en: "Pedal hi-hat", zh: "踏板腳踏鈸" }, position: "d/4", notehead: "x", voice: "down", shortcut: "P" },
  { id: "lft", keys: [41], name: { en: "Low floor tom", zh: "低落地通通" }, position: "e/4", notehead: "normal", voice: "up", shortcut: "F" },
  { id: "hft", keys: [43], name: { en: "High floor tom", zh: "高落地通通" }, position: "g/4", notehead: "normal", voice: "up", shortcut: "V" },
  { id: "lt", keys: [45], name: { en: "Low tom", zh: "低音通通" }, position: "a/4", notehead: "normal", voice: "up", shortcut: "L" },
  { id: "lmt", keys: [47], name: { en: "Low-mid tom", zh: "中低音通通" }, position: "b/4", notehead: "normal", voice: "up", shortcut: "M" },
  { id: "hmt", keys: [48], name: { en: "High-mid tom", zh: "中高音通通" }, position: "d/5", notehead: "normal", voice: "up", shortcut: "H" },
  { id: "ht", keys: [50], name: { en: "High tom", zh: "高音通通" }, position: "e/5", notehead: "normal", voice: "up", shortcut: "E" },
  { id: "rd", keys: [51], name: { en: "Ride", zh: "叮叮鈸" }, position: "f/5", notehead: "x", voice: "up", shortcut: "D" },
  { id: "rb", keys: [53], name: { en: "Ride bell", zh: "叮叮鈸鈴" }, position: "f/5", notehead: "diamond", voice: "up", shortcut: "W" },
  { id: "cr", keys: [49, 57], name: { en: "Crash", zh: "碎音鈸" }, position: "a/5", notehead: "x", voice: "up", shortcut: "C" },
  { id: "tb", keys: [54], name: { en: "Tambourine", zh: "鈴鼓" }, position: "b/5", notehead: "x", voice: "up", shortcut: "T" },
  { id: "cb", keys: [56], name: { en: "Cowbell", zh: "牛鈴" }, position: "d/5", notehead: "triangle", voice: "up", shortcut: "K" },
];

/** Where an unknown MIDI key is written: the middle line, an ordinary notehead. */
export const UNKNOWN_POSITION = "b/4";
export const UNKNOWN_PIECE = "unknown";

/** The piece a MIDI key sounds, or undefined. */
export function drumForKey(key: number, drums: DrumMap = GM_DRUMS): DrumPiece | undefined {
  return drums.find((p) => p.keys.includes(key));
}

/** The piece with this id. */
export const drumById = (id: string, drums: DrumMap = GM_DRUMS): DrumPiece | undefined => drums.find((p) => p.id === id);

/** The MIDI key an input letter writes (case ignored), or undefined. */
export function keyForShortcut(letter: string, drums: DrumMap = GM_DRUMS): number | undefined {
  const up = letter.toUpperCase();
  return drums.find((p) => p.shortcut === up)?.keys[0];
}

/** Steps above the bottom line of the staff (e/4 = 0, f/4 = 1, ... f/5 = 8, a/5 = 10; d/4 = -1). */
export function staffStep(position: string): number {
  const [letter, octave] = position.split("/");
  return "cdefgab".indexOf(letter) + Number(octave) * 7 - 30;
}

export type DrumKey = Readonly<{
  noteId: string;
  /** The MIDI key as stored. */
  pitch: number;
  /** The kit piece id, or "unknown". */
  pieceId: string;
  /** VexFlow key string for the percussion clef. */
  key: string;
  notehead: Notehead;
  articulation?: "open";
}>;

export type DrumEvent = Readonly<Omit<WrittenEvent, "keys"> & { voice: DrumVoice; keys: readonly DrumKey[] }>;
export type DrumMeasure = Readonly<{ up: readonly DrumEvent[]; down: readonly DrumEvent[] }>;
export type DrumProblem = Readonly<{ kind: "unknown-key"; noteId: string; key: number }>;
export type DrumLayout = Readonly<{ measures: readonly DrumMeasure[]; problems: readonly DrumProblem[] }>;

/** The end, in ticks, of the beat a tick sits in, never past the bar. */
function beatEnd(bar: Measure, tick: number): number {
  const offset = tick - bar.startTick;
  return Math.min(bar.startTick + bar.ticks, bar.startTick + (Math.floor(offset / bar.beatTicks + 1e-6) + 1) * bar.beatTicks);
}

/**
 * Lay out the part's notes on a drum staff, two voices per measure.
 *
 * Written length (drums do not sustain, so the stored MIDI duration is ignored): a struck note is written up to
 * the next onset in its own voice, but never past the end of its beat (the dotted-quarter beat in 6/8) or, inside a
 * triplet group, past the end of that group; the rest of the gap is written as rests. So a bass drum on beats 1 and 3
 * of 4/4 reads quarter, quarter rest, quarter, quarter rest, and no note is tied across a beat or a bar line. This is
 * what a drummer reads: a hit and the silence after it, not a held note. Chords share the voice's next onset.
 *
 * Voices: a piece's default voice from the map, moved by `voices[noteId]`. A voice with no note in a measure writes
 * nothing when the other voice has notes, and one whole-measure rest (in `up`) when both are empty.
 *
 * Unknown keys go to `problems` and are written on `UNKNOWN_POSITION` in the up voice (or the override voice).
 */
export function layoutDrumStaff(
  notes: readonly SourceNote[],
  map: MeasureMap,
  options: { drums?: DrumMap; voices?: Readonly<Record<string, DrumVoice>> } = {},
): DrumLayout {
  const drums = options.drums ?? GM_DRUMS;
  const problems: DrumProblem[] = [];
  const keyOf = new Map<string, DrumKey>();
  const voiceNotes: Record<DrumVoice, SourceNote[]> = { up: [], down: [] };
  for (const n of notes) {
    const piece = drumForKey(n.pitch, drums);
    if (!piece) problems.push({ kind: "unknown-key", noteId: n.id, key: n.pitch });
    keyOf.set(n.id, {
      noteId: n.id,
      pitch: n.pitch,
      pieceId: piece?.id ?? UNKNOWN_PIECE,
      key: piece?.position ?? UNKNOWN_POSITION,
      notehead: piece?.notehead ?? "normal",
      ...(piece?.articulation ? { articulation: piece.articulation } : {}),
    });
    voiceNotes[options.voices?.[n.id] ?? piece?.voice ?? "up"].push(n);
  }

  const laid = {} as Record<DrumVoice, WrittenEvent[][]>;
  for (const voice of ["up", "down"] as const) {
    const list = voiceNotes[voice];
    const starts = list.map((n) => n.start * TICKS_PER_BEAT);
    const groups = findGroups(map, starts);
    const onsets = [...new Set(starts)].sort((a, b) => a - b);
    const written = list.map((n, i) => {
      const s = starts[i];
      const bar = measureAtTick(map, Math.round(s));
      if (!bar) return n;
      const g = groupAt(groups, snapTick(s, groups));
      const cap = g ? Math.min(g.end, bar.startTick + bar.ticks) : beatEnd(bar, Math.round(s));
      const next = onsets.find((o) => o > s + 0.5) ?? Infinity;
      return { ...n, duration: Math.max(0, Math.min(cap, next) - s) / TICKS_PER_BEAT };
    });
    laid[voice] = layoutStaff(written, map, {});
  }

  const empty = (events: readonly WrittenEvent[]) => events.every((e) => e.rest);
  const convert = (voice: DrumVoice, events: readonly WrittenEvent[]): DrumEvent[] =>
    events.map((e) => ({
      ...e,
      id: `${voice}:${e.id}`,
      voice,
      ...(e.tuplet ? { tuplet: { ...e.tuplet, id: `${voice}:${e.tuplet.id}` } } : {}),
      keys: e.keys
        .map((k) => keyOf.get(k.noteId)!)
        .sort((a, b) => staffStep(b.key) - staffStep(a.key) || a.pieceId.localeCompare(b.pieceId) || a.noteId.localeCompare(b.noteId)),
    }));
  const measures = map.measures.map((_, m): DrumMeasure => {
    const upEmpty = empty(laid.up[m]);
    const downEmpty = empty(laid.down[m]);
    return {
      up: upEmpty && !downEmpty ? [] : convert("up", laid.up[m]),
      down: downEmpty ? [] : convert("down", laid.down[m]),
    };
  });
  return { measures, problems };
}

const VALUE: Record<string, string> = { w: "w", h: "h", q: "q", "8": "e", "16": "s", "32": "32", "64": "64" };

/**
 * The tokens of one voice of one measure, the style of `readScore`: kit-piece ids joined by `+` for a chord, then the
 * value (`w h q e s 32 64`, `.` dotted, `t` a triplet member), `~` for a tie, `r` for a rest, and `@note ids` unless
 * `ids` is false. Pieces in a chord are listed from the top of the staff down: `hh+bd e @n1,n2`.
 */
export function drumTokens(events: readonly DrumEvent[], options: { ids?: boolean } = {}): string {
  return events
    .map((ev) => {
      const value = `${VALUE[ev.duration] ?? ev.duration}${".".repeat(ev.dots)}${ev.tuplet ? "t" : ""}`;
      if (ev.rest) return `r ${value}`;
      const names = ev.keys.map((k) => k.pieceId).join("+");
      const ids = options.ids === false || ev.tiedFrom ? "" : ` @${ev.keys.map((k) => k.noteId).join(",")}`;
      return `${names} ${value}${ev.tieNext ? "~" : ""}${ids}`;
    })
    .join(" | ");
}

/**
 * The drum staff as lines for the agent text: `<label> m<n> up: ...` and `<label> m<n> down: ...` per measure; a voice
 * that writes nothing in a measure is omitted.
 */
export function readDrumStaff(layout: DrumLayout, options: { label?: string; ids?: boolean } = {}): string[] {
  const label = options.label ?? "drums";
  const lines: string[] = [];
  layout.measures.forEach((m, i) => {
    for (const voice of ["up", "down"] as const) if (m[voice].length) lines.push(`${label} m${i + 1} ${voice}: ${drumTokens(m[voice], options)}`);
  });
  return lines;
}

export type PatternOptions = Readonly<{
  signature?: Signature;
  /** One cell: `"8"` eighth (default), `"16"` sixteenth, `"8t"` eighth triplet, `"16t"` sixteenth triplet. */
  cell?: "8" | "16" | "8t" | "16t";
  drums?: DrumMap;
  /** Stored length of every hit in beats (default one cell). It does not affect the written value. */
  duration?: number;
}>;

const CELL_BEATS = { "8": 1 / 2, "16": 1 / 4, "8t": 1 / 3, "16t": 1 / 6 } as const;

/**
 * Notes for a compact pattern. Syntax: lanes separated by `|`; a lane is `<piece id>: <cells>`; each cell is `x` (a hit)
 * or `.` (no hit); spaces inside the cells are ignored. A bar holds (beats in the bar / cell length) cells; cells run on
 * across bars, so a lane of 16 eighth cells is two bars of 4/4. Lanes shorter than the longest are padded with `.`.
 * A repeated lane id adds hits. Note ids are `<piece id><cell index>` (`hh0`, `sd2`); the key is the piece's first MIDI key.
 * Throws RangeError for an unknown piece id, a cell character other than `x` and `.`, or a cell that does not divide the bar.
 */
export function parseDrumPattern(text: string, options: PatternOptions = {}): { notes: SourceNote[]; bars: number } {
  const drums = options.drums ?? GM_DRUMS;
  const sig = options.signature ?? [4, 4];
  const cell = CELL_BEATS[options.cell ?? "8"];
  const perBar = beatsOf(sig[0], sig[1]) / cell;
  if (Math.abs(perBar - Math.round(perBar)) > 1e-9) throw new RangeError(`A ${options.cell ?? "8"} cell does not divide a ${sig[0]}/${sig[1]} bar.`);
  const notes: SourceNote[] = [];
  let length = 0;
  for (const lane of text.split("|")) {
    if (!lane.trim()) continue;
    const colon = lane.indexOf(":");
    if (colon < 0) throw new RangeError(`Pattern lane "${lane.trim()}" has no "<id>:".`);
    const id = lane.slice(0, colon).trim();
    const piece = drumById(id, drums);
    if (!piece) throw new RangeError(`Unknown drum piece "${id}".`);
    const cells = lane.slice(colon + 1).replace(/\s+/g, "");
    length = Math.max(length, cells.length);
    [...cells].forEach((c, i) => {
      if (c === ".") return;
      if (c !== "x") throw new RangeError(`Pattern cell "${c}" in lane ${id}: use "x" or ".".`);
      notes.push({ id: `${id}${i}`, pitch: piece.keys[0], start: i * cell, duration: options.duration ?? cell });
    });
  }
  return { notes, bars: Math.max(1, Math.ceil(length / Math.round(perBar))) };
}

/** The pattern text for notes, the inverse of `parseDrumPattern` for notes on the cell grid (others are skipped). Lanes follow the map's order. */
export function formatDrumPattern(notes: readonly SourceNote[], options: PatternOptions & { bars?: number } = {}): string {
  const drums = options.drums ?? GM_DRUMS;
  const sig = options.signature ?? [4, 4];
  const cell = CELL_BEATS[options.cell ?? "8"];
  const perBar = Math.round(beatsOf(sig[0], sig[1]) / cell);
  const grid = notes.flatMap((n) => {
    const i = Math.round(n.start / cell);
    const piece = drumForKey(n.pitch, drums);
    return piece && Math.abs(i * cell - n.start) < 1e-6 ? [{ piece, i }] : [];
  });
  const bars = options.bars ?? Math.max(1, Math.ceil((Math.max(-1, ...grid.map((g) => g.i)) + 1) / perBar));
  return drums
    .filter((p) => grid.some((g) => g.piece === p))
    .map((p) => {
      const row = Array.from({ length: bars * perBar }, (_, i) => (grid.some((g) => g.piece === p && g.i === i) ? "x" : "."));
      return `${p.id}: ${row.join("")}`;
    })
    .join(" | ");
}

/** Two one-line patterns for templates and tests. */
export const DRUM_PATTERNS = {
  /** Eighth hi-hats, snare on 2 and 4, bass drum on 1 and 3, in 4/4. */
  rock: "hh: xxxxxxxx | sd: ..x...x. | bd: x...x...",
  /** A 6/8 groove: eighth hi-hats, snare on the second beat, bass drum on the first. */
  sixEight: "hh: xxxxxx | sd: ...x.. | bd: x.....",
} as const;
