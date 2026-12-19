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
 * The map follows MuseScore's standard drumset (the `drumset` instrument of its `share/instruments/instruments.xml`, positions
 * read as `step = 8 - line`, line 0 being the top staff line) and, for the common pieces, the Percussive Arts Society guide
 * (bass drum F4, snare C5, closed hi-hat G5 x, pedal hi-hat D4 x, ride F5 x, crash A5 x). See `GM_DRUMS` for the sources
 * and the places where this map chooses for itself.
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
 * The default map, in staff order from the lowest position up (the up and down arrow keys step through it in this order).
 *
 * Sources, checked 2026-12-19:
 * - MuseScore's standard drumset, `share/instruments/instruments.xml` (instrument id `drumset`) and the General MIDI table in
 *   `src/engraving/dom/drumset.cpp`, https://github.com/musescore/MuseScore (handbook page:
 *   https://handbook.musescore.org/idiomatic-notation/percussion/inputting-percussion-notation).
 *   Positions (MuseScore line n is step 8 - n here): bass drum 36 line 7 voice 2 stem down; snare 38 line 3; side stick 37 line 3
 *   (slashed head); closed hi-hat 42 line -1 (cross); pedal hi-hat 44 line 9 voice 2 stem down (cross); open hi-hat 46 line -1
 *   (cross in a circle); low floor tom 41 line 6; high floor tom 43 line 5; low tom 45 line 4; low-mid tom 47 line 2; high-mid tom 48
 *   line 1; high tom 50 line 0; crash 49 line -2 (cross); ride 51 line 0 (cross); ride bell 53 line 0 (diamond); tambourine 54 line 1
 *   (diamond); cowbell 56 triangle (line 1 in the standard drumset, line 0 in the GM table); hand clap 39 line -2 (plus head, GM table only).
 *   Everything but the pedal hi-hat and the bass drum is voice 1, stems up.
 * - Percussive Arts Society, "Guide to Standardized Drumset Notation" (Norman Weinberg; a printed book, not read here), as summarised by
 *   https://en.wikipedia.org/wiki/Percussion_notation : x heads for cymbals and hi-hats, a small "o" above the x for an open hi-hat,
 *   an x on the snare line for a cross stick. The open hi-hat is drawn as that "o" over the hi-hat's x (MuseScore uses a circled x).
 *
 * Where this map differs from MuseScore on purpose: the notehead set is small (`normal`, `x`, `diamond`, `triangle`), so the side stick
 * is an x (PAS cross stick) rather than a slashed head, the hand clap a triangle rather than a plus, and the cowbell an up triangle at
 * the tambourine's space (e/5, as in the standard drumset) because the set has one triangle. The crash piece also sounds key 57.
 *
 * Shortcuts: A bass drum, B snare, C closed hi-hat, D open hi-hat, E crash, F ride, G high-mid tom and H high floor tom are the
 * letters MuseScore's drumset assigns (instruments.xml `<shortcut>`; the five-piece set there uses G for its one tom and H for
 * the floor tom). Every other letter is chosen here and avoids the keys the app already uses (N input, S slur, J respell, R, V, Q,
 * O): X side stick, Y hand clap, P pedal hi-hat, L low floor tom, U low tom, M low-mid tom, T high tom, W ride bell, Z tambourine,
 * K cowbell.
 */
export const GM_DRUMS: DrumMap = [
  { id: "hhp", keys: [44], name: { en: "Pedal hi-hat", zh: "踏板腳踏鈸" }, position: "d/4", notehead: "x", voice: "down", shortcut: "P" },
  { id: "bd", keys: [36, 35], name: { en: "Bass drum", zh: "大鼓" }, position: "f/4", notehead: "normal", voice: "down", shortcut: "A" },
  { id: "lft", keys: [41], name: { en: "Low floor tom", zh: "低落地通通" }, position: "g/4", notehead: "normal", voice: "up", shortcut: "L" },
  { id: "hft", keys: [43], name: { en: "High floor tom", zh: "高落地通通" }, position: "a/4", notehead: "normal", voice: "up", shortcut: "H" },
  { id: "lt", keys: [45], name: { en: "Low tom", zh: "低音通通" }, position: "b/4", notehead: "normal", voice: "up", shortcut: "U" },
  { id: "sd", keys: [38, 40], name: { en: "Snare", zh: "小鼓" }, position: "c/5", notehead: "normal", voice: "up", shortcut: "B" },
  { id: "ss", keys: [37], name: { en: "Side stick", zh: "邊擊" }, position: "c/5", notehead: "x", voice: "up", shortcut: "X" },
  { id: "lmt", keys: [47], name: { en: "Low-mid tom", zh: "中低音通通" }, position: "d/5", notehead: "normal", voice: "up", shortcut: "M" },
  { id: "hmt", keys: [48], name: { en: "High-mid tom", zh: "中高音通通" }, position: "e/5", notehead: "normal", voice: "up", shortcut: "G" },
  { id: "tb", keys: [54], name: { en: "Tambourine", zh: "鈴鼓" }, position: "e/5", notehead: "diamond", voice: "up", shortcut: "Z" },
  { id: "cb", keys: [56], name: { en: "Cowbell", zh: "牛鈴" }, position: "e/5", notehead: "triangle", voice: "up", shortcut: "K" },
  { id: "ht", keys: [50], name: { en: "High tom", zh: "高音通通" }, position: "f/5", notehead: "normal", voice: "up", shortcut: "T" },
  { id: "rd", keys: [51], name: { en: "Ride", zh: "叮叮鈸" }, position: "f/5", notehead: "x", voice: "up", shortcut: "F" },
  { id: "rb", keys: [53], name: { en: "Ride bell", zh: "叮叮鈸鈴" }, position: "f/5", notehead: "diamond", voice: "up", shortcut: "W" },
  { id: "hh", keys: [42], name: { en: "Closed hi-hat", zh: "閉合腳踏鈸" }, position: "g/5", notehead: "x", voice: "up", shortcut: "C" },
  {
    id: "hho",
    keys: [46],
    name: { en: "Open hi-hat", zh: "開放腳踏鈸" },
    position: "g/5",
    notehead: "x",
    articulation: "open",
    voice: "up",
    shortcut: "D",
  },
  { id: "cl", keys: [39], name: { en: "Hand clap", zh: "拍手" }, position: "a/5", notehead: "triangle", voice: "up", shortcut: "Y" },
  { id: "cr", keys: [49, 57], name: { en: "Crash", zh: "碎音鈸" }, position: "a/5", notehead: "x", voice: "up", shortcut: "E" },
];

/**
 * How long a drum hit is let ring when it is played, in seconds: the longest sample of the kit (the crash) is 4 s. A drum is struck and
 * rings by itself, so the length a hit is written with never shortens its sound; playback holds every hit at least this long and the
 * hi-hat choke group (see `samples.ts`) is what stops an open hi-hat.
 */
export const DRUM_RING_SECONDS = 4.5;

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

/**
 * The piece after (`dir` 1) or before (`dir` -1) the piece of `key` in the map's order, as its first MIDI key. The map runs up the staff, so
 * the up arrow steps to the next piece higher on the staff. Undefined at either end of the map and for a key the map does not know.
 */
export function neighbourKey(key: number, dir: 1 | -1, drums: DrumMap = GM_DRUMS): number | undefined {
  const at = drums.findIndex((p) => p.keys.includes(key));
  return at < 0 ? undefined : drums[at + dir]?.keys[0];
}

/** Two pieces that cannot sound together in one place: the same position, notehead and voice (the closed and the open hi-hat, which differ only by the circle). */
const alike = (a: DrumPiece, b: DrumPiece) => a.position === b.position && a.notehead === b.notehead && a.voice === b.voice;

/**
 * What entering `key` where `here` already holds hits (the notes that start at that place) does. A piece added to a place that holds
 * others joins them as a chord, so nothing is replaced; the two exceptions: the same piece again changes nothing (`add` is false),
 * and a piece drawn like another of the same voice (an open hi-hat on a closed one, or the snare's second key 40 on 38) takes its place. A person removes
 * one piece of a chord by selecting its notehead and deleting it.
 */
export function planDrumEntry(
  here: readonly Readonly<{ id: string; pitch: number }>[],
  key: number,
  drums: DrumMap = GM_DRUMS,
): { add: boolean; remove: string[] } {
  const piece = drumForKey(key, drums);
  if (!piece) return { add: !here.some((n) => n.pitch === key), remove: [] };
  const remove: string[] = [];
  for (const n of here) {
    const other = drumForKey(n.pitch, drums);
    if (other === piece) {
      if (n.pitch === key) return { add: false, remove: [] };
      remove.push(n.id); // another key of the same piece: the new key takes its place
    } else if (other && alike(piece, other)) remove.push(n.id);
  }
  return { add: true, remove };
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

/** VexFlow's key suffix for each notehead: `x` a cross, `di` a diamond, `tu` a triangle (up). A normal head needs none. */
export const VEX_NOTEHEAD: Readonly<Record<Notehead, string>> = { normal: "", x: "x", diamond: "di", triangle: "tu" };
/** The VexFlow key of a drum key on the percussion clef: position and notehead, `"g/5/x"`. */
export const vexKey = (k: Pick<DrumKey, "key" | "notehead">): string => (k.notehead === "normal" ? k.key : `${k.key}/${VEX_NOTEHEAD[k.notehead]}`);
/** Where a rest is drawn: high in the staff for the up voice, low for the down voice, the middle line for a whole-bar rest. */
export const REST_POSITION = { up: "d/5", down: "g/4", bar: "b/4" } as const;

/** What the renderer needs to draw one drum event; a plain description with no VexFlow object. */
export type DrumDraw = Readonly<{
  rest: boolean;
  /** VexFlow value code, `"q"`, `"8"`; rests do not carry the `r` suffix. */
  duration: string;
  dots: number;
  /** 1 stems up (hands), -1 stems down (feet). */
  stem: 1 | -1;
  /** VexFlow keys from the bottom of the staff up, the order VexFlow draws a chord in; a rest has the one rest position. */
  keys: readonly string[];
  /** The note ids in that same order, so the n-th drawn head is the n-th id. */
  noteIds: readonly string[];
  /** Indexes into `keys` that carry the open-hi-hat circle. */
  open: readonly number[];
  tuplet?: DrumEvent["tuplet"];
}>;

/** Describe an event for drawing: keys and noteheads bottom-up, the stem of its voice, and which heads carry the open-hi-hat circle. `wholeBar` is for a rest that fills the measure. */
export function drawDrumEvent(ev: DrumEvent, wholeBar = false): DrumDraw {
  const stem = ev.voice === "up" ? 1 : -1;
  const base = { duration: ev.duration, dots: ev.dots, stem, ...(ev.tuplet ? { tuplet: ev.tuplet } : {}) } as const;
  if (ev.rest) return { ...base, rest: true, keys: [wholeBar ? REST_POSITION.bar : REST_POSITION[ev.voice]], noteIds: [], open: [] };
  const ordered = [...ev.keys].sort((a, b) => staffStep(a.key) - staffStep(b.key));
  return {
    ...base,
    rest: false,
    keys: ordered.map(vexKey),
    noteIds: ordered.map((k) => k.noteId),
    open: ordered.flatMap((k, i) => (k.articulation === "open" ? [i] : [])),
  };
}

const VALUE: Record<string, string> = { w: "w", h: "h", q: "q", "8": "e", "16": "s", "32": "32", "64": "64" };

/**
 * The tokens of one voice of one measure, the style of `readScore`: kit-piece ids joined by `+` for a chord, then the
 * value (`w h q e s 32 64`, `.` dotted, `t` a triplet member), `~` for a tie, `r` for a rest, and `@note ids` unless
 * `ids` is false. Pieces in a chord are listed from the top of the staff down: `hh+bd e @n1,n2`.
 */
export function drumTokens(
  events: readonly DrumEvent[],
  options: {
    ids?: boolean;
    /** The marks written on these notes, as the words for braces after the value. */ marks?: (noteIds: readonly string[]) => readonly string[];
  } = {},
): string {
  return events
    .map((ev) => {
      const value = `${VALUE[ev.duration] ?? ev.duration}${".".repeat(ev.dots)}${ev.tuplet ? "t" : ""}`;
      if (ev.rest) return `r ${value}`;
      const names = ev.keys.map((k) => k.pieceId).join("+");
      const ids = options.ids === false || ev.tiedFrom ? "" : ` @${ev.keys.map((k) => k.noteId).join(",")}`;
      const marks = ev.tiedFrom ? [] : (options.marks?.(ev.keys.map((k) => k.noteId)) ?? []);
      return `${names} ${value}${ev.tieNext ? "~" : ""}${marks.length ? ` {${marks.join(", ")}}` : ""}${ids}`;
    })
    .join(" | ");
}

/**
 * The drum staff as lines for the agent text: `<label> m<n> up: ...` and `<label> m<n> down: ...` per measure; a voice
 * that writes nothing in a measure is omitted.
 */
export function readDrumStaff(layout: DrumLayout, options: Parameters<typeof drumTokens>[1] & { label?: string } = {}): string[] {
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
/** The cell sizes a pattern may use. */
export const DRUM_CELLS = Object.keys(CELL_BEATS) as (keyof typeof CELL_BEATS)[];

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
