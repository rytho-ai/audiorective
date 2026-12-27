/** Draw the whole score with VexFlow and return the geometry the editor needs for clicks and overlays. */
import {
  Accidental,
  Annotation,
  Articulation,
  BarlineType,
  Bend,
  Curve,
  Beam,
  Dot,
  Element,
  Formatter,
  GhostNote,
  ModifierPosition,
  Renderer,
  Repetition,
  Stave,
  StaveConnector,
  StaveNote,
  StaveLine,
  StaveTie,
  TabNote,
  TabSlide,
  TabStave,
  TabTie,
  TextBracket,
  Tuplet,
  Vibrato,
  Voice,
  VoltaType,
  type Note,
  type StemmableNote,
  type Tickable,
  VexFlow,
} from "vexflow/bravura";
import {
  drawDrumEvent,
  type DrumEvent,
  type Fret,
  type InstrumentId,
  INSTRUMENTS,
  isKit,
  type Jianpu,
  jianpuHeader,
  isTab,
  KEY_NAMES,
  layoutDrumStaff,
  layoutJianpu,
  layoutStaff,
  LYRIC_MARK,
  type LyricData,
  type LyricLine,
  type MarkRegistry,
  type MarksData,
  measureAtTick,
  type Measure,
  type MeasureMap,
  type MeasureMarks,
  onStaff,
  type RepeatMarks,
  signatureName,
  type SourceNote,
  type Spelling,
  type StaffSpec,
  toTicks,
  verseCount,
  type WrittenEvent,
  writtenKey,
  withoutStrayGuitarMarks,
} from "@audiorective/score";
import {
  drawJianpuLinks,
  drawJianpuMeasure,
  drawJianpuRange,
  drawJianpuText,
  jianpuReach,
  VOICE_GAP,
  type JpMarks,
  type JpRange,
  type Placed,
} from "./jianpu-draw";
import { Hairpin, HAIRPIN_OPEN } from "./hairpin";
import { instrumentName } from "./names";
import type { Notation } from "./notation";
import { systemBreaks } from "./render-fit";
import { tabPlaces } from "./tab";

/** The guitar techniques written on a note, as the drawing code wants them. */
type Technique = { bend?: 1 | 2; slide?: boolean; legato?: boolean; pm?: boolean; vibrato?: boolean };

export type RenderPart = Readonly<{
  clipId: string;
  trackId: string;
  instrument: InstrumentId;
  notes: readonly SourceNote[];
  /** How the part is written; absent is the five-line staff. One value is every staff of the part; a list is one per staff (upper first). A drum part is always the staff. */
  notation?: Notation | readonly Notation[];
}>;
/** Bravura (notation) and Academico (text in the score) loaded: VexFlow measures glyphs with them, so drawing earlier misplaces stems and beams. */
export const notationFontsReady: Promise<void> = VexFlow.loadFonts("Bravura", "Academico");

export type Paint = Readonly<{ ink: string; you: string; agent: string; muted: string }>;
export type RenderInput = Readonly<{
  parts: readonly RenderPart[];
  /** The piece's measures. */
  map: MeasureMap;
  width: number;
  spelling: Readonly<Record<string, Spelling>>;
  frets: Readonly<Record<string, { string: number; fret: number }>>;
  marks: MarksData;
  /** Repeat bars, endings, Segno, Coda, Fine and jumps by measure (from 0). */
  repeats: RepeatMarks;
  /** Marks the score may hold; one without a drawing here is shown as its `describe` text above the note. */
  registry: MarkRegistry;
  /** Piece key in fifths (C = 0). */
  key: number;
  /** Show every part at sounding pitch instead of its written transposition. */
  concert: boolean;
  selected: ReadonlySet<string>;
  agentNotes: ReadonlySet<string>;
  paint: Paint;
  /**
   * A syllable being typed: its part keeps a row free for `verses` verses, and the syllable already there is not drawn
   * (the text field sits on it).
   */
  lyricEdit?: Readonly<{ part: number; verses: number; noteId: string; verse: number }>;
}>;

/** Marks this file draws itself. Any other mark is shown as its `describe` text. */
const DRAWN = new Set([
  "guitar.bend",
  "guitar.slide",
  "guitar.legato",
  "guitar.pm",
  "guitar.vibrato",
  "staccato",
  "tenuto",
  "accent",
  "slur",
  "dynamic",
  "hairpin",
  "pedal",
  "rit",
  "accel",
  "fermata",
  LYRIC_MARK,
]);
/** "A tempo" on a note: a tempo word like "rit.", written above the first staff of the system (see `tempoJobs`). */
const A_TEMPO = "atempo";
/** The marks that run from one note to another and are drawn as a line or bracket. */
const RANGE_DRAWN = new Set(["slur", "hairpin", "pedal", "rit", "accel"]);
const ARTICULATION_CODE: Record<string, string> = { staccato: "a.", tenuto: "a-", accent: "a>", fermata: "a@a" };

export type NoteHit = {
  part: number;
  staff: number;
  measure: number;
  start: number;
  x: number;
  ys: number[];
  noteIds: string[];
  rest: boolean;
  tab: boolean;
  /** The note or rest is a member of a triplet. */
  tuplet: boolean;
  /** Which voice of a two-voice measure it is drawn in; absent in a measure of one voice. */
  voice?: 1 | 2;
};
export type StaffBox = {
  part: number;
  staff: number;
  measure: number;
  system: number;
  x: number;
  width: number;
  top: number;
  bottom: number;
  tab: boolean;
};
/** `start` is in ticks from the piece start. */
export type Column = { start: number; x: number };
/**
 * `top` and `bottom` bound the staves; `slotTop` and `slotBottom` bound everything the system owns on the page (the repeat texts above it, the
 * lyrics, dynamics and padding below it), so the slots of the systems tile the score from top to bottom and a page can be cut between any two.
 */
export type SystemBox = { system: number; first: number; last: number; top: number; bottom: number; slotTop: number; slotBottom: number };
export type Label = { system: number; text: string; y: number };
export type Layout = {
  height: number;
  hits: NoteHit[];
  /** The numbers of a part written on the staff and in numbers ("both"): clickable like `hits`, which holds the staff's own notes. */
  numbered: NoteHit[];
  staves: StaffBox[];
  columns: Map<number, Column[]>;
  systems: SystemBox[];
  labels: Label[];
  gutter: number;
  /** The measures this layout was drawn from. */
  map: MeasureMap;
  /** Written = sounding + this, per part, as drawn. */
  shift: number[];
  /** The key signature each part is drawn in (fifths), after any transposition. */
  keys: number[];
  /** String and fret each guitar note was drawn with. */
  fingering: Map<string, { string: number; fret: number }>;
  /** Where a part's verses sit on each system: `y` is the baseline of verse 1; verse n is `(n - 1) * LYRIC_LINE` lower. */
  lyrics: { part: number; system: number; y: number }[];
  /** The boxes of what is drawn on the staves (notes with their accidentals and stems, slurs, dynamics), for things laid over the score to keep clear of. */
  ink: Ink[];
};
type Ink = { left: number; right: number; top: number; bottom: number };

/** Distance between two verses under a staff, in pixels. */
export const LYRIC_LINE = 17;
/** Lyrics start this far below the staff's bottom line: clear of a dynamic written there. */
const LYRIC_GAP = 36;
/** A shared staff has down stems from its second voice: its verses start lower still. */
const gapBelow = (row: { voices: readonly unknown[] }) => LYRIC_GAP + (row.voices.length > 1 ? 14 : 0);

/** Distance from the staff edge to the middle of a hairpin. */
const HAIRPIN_GAP = 12;
/** Room added to VexFlow's narrowest width of a measure for stems and the bar line, and the least of it a crowded line may keep. */
const MEASURE_MARGIN = 22;
const MEASURE_MARGIN_MIN = 6;
const SLOT = 86;
/** Extra room under the upper staff of a piano, between the two staves. */
const SPLIT_GAP = 16;
/** A dynamic is 16 px bold italic: how far its letters rise above and fall below the baseline, and the air kept around it. */
const DYNAMIC_ASCENT = 12;
const DYNAMIC_DESCENT = 5;
const DYNAMIC_PAD = 4;
/** Air between the lowest glyph of a staff and a hairpin under it (to the nearer stroke). */
const HAIRPIN_PAD = 4;
const TAB_SLOT = 100;
/** How far the sign of a bend ("full" over its arrow) and of a vibrato reach above a tab staff. */
const TAB_BEND = 28;
const TAB_VIBRATO = 16;
/** A numbered line on its own: baseline of the digits from the row's top, and the room below the baseline (two dots under three underlines). */
const JP_BASELINE = 50;
const JP_BELOW = 28;
/** A numbered line under a staff: how far below the staff's bottom line its baseline is, and the room taken from there down. */
const JP_UNDER = 62;
const JP_UNDER_BELOW = 28;
/** Space from the baseline down to the first verse of lyrics on a numbered line (dynamics and range marks sit in bands under the lyrics). */
const JP_LYRIC = 36;
const SYSTEM_PAD = 30;
const CLEF_ROOM = 34;
const KEY_ROOM = 8;
const KEY_STEP = 9;
const TIME_ROOM = 28;
/** Room above a system for ending brackets and the Segno, Coda, Fine and jump texts. */
const REPEAT_ROOM = 30;
/** The least air kept between the lowest glyph of a system and the highest glyph of the next one, and above the first system. */
const SYSTEM_GAP = 12;
const PAGE_EDGE = 4;
/** The least air kept between two staves of a system: the lowest glyph of the upper one, or its bottom line, and the highest of the lower one. */
const ROW_GAP = 4;
/** A tempo word (rit., accel., a tempo) stands this far above the highest glyph under it. */
const TEMPO_PAD = 5;
/** Air kept between a hairpin and the dynamic it starts or ends at, and between a fermata and a slur or tie it clears. */
const HAIRPIN_DYNAMIC_GAP = 3;
const FERMATA_PAD = 3;
/** Ending brackets and repeat texts are drawn this far lower than VexFlow's default, closer to the staff. */
const VOLTA_DROP = 14;
const JUMP_TYPE = {
  dc: Repetition.type.DC,
  dcAlFine: Repetition.type.DC_AL_FINE,
  dcAlCoda: Repetition.type.DC_AL_CODA,
  ds: Repetition.type.DS,
  dsAlFine: Repetition.type.DS_AL_FINE,
  dsAlCoda: Repetition.type.DS_AL_CODA,
} as const;

/** The events of one measure of a staff, by voice: one list for a measure of one voice, voice 1 then voice 2 for a measure written in two. */
function byVoice<T extends { voice?: 1 | 2 }>(events: readonly T[]): { no: 0 | 1 | 2; events: readonly T[] }[] {
  return events.some((ev) => ev.voice)
    ? [1 as const, 2 as const].map((no) => ({ no, events: events.filter((ev) => ev.voice === no) }))
    : [{ no: 0, events }];
}

/** The narrowest width, in pixels, VexFlow's formatter can set one measure of one staff in (both voices together, in a measure of two). */
function minWidthOf(events: readonly WrittenEvent[], bar: Measure, spec: StaffSpec): number {
  const voices = byVoice(events).map(({ no, events: list }) => {
    const notes = list.map((ev) => {
      const note = new StaveNote({
        keys: ev.rest ? [restKey(spec, no ? no - 1 : 0, no ? 2 : 1, ev.duration.startsWith("w"))] : ev.keys.map((key) => key.key),
        duration: ev.duration + (ev.rest ? "r" : ""),
        dots: ev.dots,
        clef: spec.clef,
        autoStem: true,
      });
      if (ev.dots) Dot.buildAndAttach([note], { all: true });
      ev.keys.forEach((key, i) => {
        if (key.accidental) note.addModifier(new Accidental(key.accidental), i);
      });
      return note;
    });
    const voice = new Voice({ numBeats: bar.numerator, beatValue: bar.denominator }).setMode(Voice.Mode.SOFT);
    voice.addTickables(notes);
    return voice;
  });
  const joint = new Formatter().joinVoices(voices).preCalculateMinTotalWidth(voices);
  if (voices.length < 2) return joint;
  // Two voices set together need more than either alone, but VexFlow's joint minimum is generous (it counts the second voice's
  // stems and ledger lines in full, and flags where beams are drawn): a quarter of the way from the widest voice alone to the joint minimum.
  const widest = Math.max(...voices.map((v) => new Formatter().joinVoices([v]).preCalculateMinTotalWidth([v])));
  return widest + (joint - widest) * 0.25;
}

export function measuresPerSystem(width: number): number {
  return width >= 1000 ? 4 : width >= 700 ? 3 : 2;
}

/**
 * One voice of a drawn staff: the part and staff it belongs to and its events per measure. A drum staff has two lanes of one
 * part (hands stem up, feet stem down); every other staff has one lane per part voice.
 */
type Lane = { part: number; staff: number; events: readonly (readonly WrittenEvent[])[]; drum: boolean };
const isDrumSpec = (spec: StaffSpec) => spec.clef === "percussion";

/** One drawn staff: a five-line staff carrying one or two parts as voices, a drum staff, or a tab staff for one part. */
type Row = {
  spec: StaffSpec;
  voices: { part: number; staff: number }[];
  height: number;
  group: number;
  label: string;
  short: string;
  /** Numbered notation on this row: not at all, instead of the staff's lines ("only"), or as a line under the staff ("under"). */
  jp: "no" | "only" | "under";
  /** For a numbered row: the room its chord stacks need above the baseline, whether a second voice has a line, and the baseline's offset from the row's top. */
  jpUp: number;
  jpTwo: number;
  jpY0: number;
  /** For a numbered-only row: how far the ink reaches under the lowest baseline (underlines, dots below), and which bands under the digits it needs. */
  jpDown: number;
  jpNeedA: boolean;
  jpNeedB: boolean;
  /** Where the two bands under the digits (A: dynamics and hairpins, B: pedal, rit. and accel.) centre, from the row's baseline; set once the lyrics are counted. */
  jpBandA: number;
  jpBandB: number;
};

/**
 * VexFlow's vibrato sign does not keep where it was drawn, so it reports a box at the page's corner and its note seems to reach from there down
 * to the staff. This one keeps its place.
 */
class PlacedVibrato extends Vibrato {
  override draw(): void {
    super.draw();
    const note = this.checkAttachedNote();
    this.setX(note.getModifierStartXY(ModifierPosition.RIGHT, this.checkIndex()).x);
    this.setY(note.getYForTopText(this.textLine) + 5);
  }
}

const ROMAN = ["I", "II", "III", "IV"];
function rows(parts: readonly RenderPart[]): Row[] {
  const out: Row[] = [];
  const total = new Map<InstrumentId, number>();
  parts.forEach((p) => total.set(p.instrument, (total.get(p.instrument) ?? 0) + 1));
  const seen = new Map<InstrumentId, number>();
  parts.forEach((p, part) => {
    const inst = INSTRUMENTS[p.instrument];
    const nth = (seen.get(p.instrument) ?? 0) + 1;
    seen.set(p.instrument, nth);
    const suffix = (total.get(p.instrument) ?? 1) > 1 ? ` ${ROMAN[nth - 1] ?? nth}` : "";
    const notationOfStaff = (staff: number): Notation =>
      isKit(p.instrument) ? "staff" : typeof p.notation === "string" ? p.notation : (p.notation?.[staff] ?? "staff");
    // A numbered part keeps its own line: it never shares a staff, and no other part joins it.
    if (
      notationOfStaff(0) === "staff" &&
      inst.sharesStaff &&
      out.length &&
      !isTab(out[out.length - 1].spec) &&
      out[out.length - 1].voices.length === 1 &&
      out[out.length - 1].jp === "no"
    ) {
      const row = out[out.length - 1];
      row.voices.push({ part, staff: 0 });
      row.label += `<br>${instrumentName(p.instrument)}`;
      row.short += ` ${inst.short}`;
      return;
    }
    inst.staves.forEach((spec, staff) =>
      out.push({
        jp: notationOfStaff(staff) === "staff" || isTab(spec) || isDrumSpec(spec) ? "no" : notationOfStaff(staff) === "numbered" ? "only" : "under",
        jpUp: 0,
        jpTwo: 0,
        jpY0: 0,
        jpDown: 0,
        jpNeedA: false,
        jpNeedB: false,
        jpBandA: 0,
        jpBandB: 0,
        spec,
        voices: [{ part, staff }],
        // The upper staff of a piano leaves room under it for the hairpins and dynamics written between the staves.
        height: isTab(spec) ? TAB_SLOT : SLOT + (inst.split && staff === 0 ? SPLIT_GAP : 0),
        group: part,
        label: staff === 0 ? instrumentName(p.instrument) + suffix : "",
        short: staff === 0 ? inst.short + suffix : "",
      }),
    );
  });
  return out;
}

/**
 * Group the notes of one voice by the tuplet their events belong to (three in the space of two) and attach them, so the
 * notes carry their scaled length before beams are made. Brackets are settled once the beams exist (`settleBrackets`).
 */
function attachTuplets(events: readonly WrittenEvent[], notes: readonly Tickable[]): Tuplet[] {
  const out: Tuplet[] = [];
  for (let i = 0; i < events.length; ) {
    const id = events[i].tuplet?.id;
    if (!id) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < events.length && events[j + 1].tuplet?.id === id) j++;
    out.push(
      new Tuplet(notes.slice(i, j + 1) as Note[], { numNotes: events[i].tuplet!.actual, notesOccupied: events[i].tuplet!.normal, bracketed: true }),
    );
    i = j + 1;
  }
  return out;
}
/** A tuplet whose notes are all under a beam shows only its number; one with a rest or an unbeamed note keeps its bracket. */
const settleBrackets = (tuplets: readonly Tuplet[]) => tuplets.forEach((t) => t.setBracketed(t.getNotes().some((n) => !n.hasBeam())));

/** Where a rest is drawn: on the middle line, but a whole rest hangs from the fourth line; with two voices, high for the first and low for the second. */
const restKey = (spec: StaffSpec, voice: number, voices: number, whole: boolean) => {
  if (isTab(spec)) return "b/4";
  const [middle, high, low] = spec.clef === "bass" ? ["d/3", "f/3", "b/2"] : spec.clef === "alto" ? ["c/4", "e/4", "a/3"] : ["b/4", "d/5", "g/4"];
  if (voices === 1) return whole ? high : middle;
  return voice === 0 ? high : low;
};

export function renderScore(host: HTMLElement, given: RenderInput): Layout {
  // Guitar techniques only mean something on a part with a tab staff: any a song still holds on another part (saved before that rule, or
  // left by switching the part from a guitar) are neither drawn nor linked.
  const marks = withoutStrayGuitarMarks(given.marks, given.parts);
  const input = marks === given.marks ? given : { ...given, marks };
  const places = input.parts.map((p) => tabPlaces(p.instrument, p.notes, input.frets, input.marks));
  // A dynamic written between two staves must clear what both staves hold, and the staves only know that once they are drawn.
  // The first pass measures it; if a system needs more room between two rows, it is drawn again with that room added.
  let gaps = new Map<string, number>();
  for (let pass = 0; ; pass++) {
    const need = new Map<string, number>();
    const layout = drawScore(host, input, places, gaps, need);
    if (!need.size || pass === 3) return layout;
    gaps = new Map(gaps);
    for (const [key, more] of need) gaps.set(key, (gaps.get(key) ?? 0) + more);
  }
}

/** Extra room asked for under row `k` of system `s` is kept under the key `"s:k"`, and above its first row under `"s:-1"`. */
function drawScore(
  host: HTMLElement,
  input: RenderInput,
  /** Where each part's notes are played, for the parts with a tab staff. */
  places: readonly (ReadonlyMap<string, Fret> | undefined)[],
  gaps: ReadonlyMap<string, number>,
  need: Map<string, number>,
): Layout {
  host.innerHTML = "";
  const { parts, map, width, paint } = input;
  const measures = map.measures.length;
  const gutter = width >= 700 ? 72 : 44;
  const list = rows(parts);
  const shift = parts.map((p) => {
    const t = INSTRUMENTS[p.instrument].transpose;
    return input.concert && t % 12 !== 0 ? 0 : t;
  });
  const keyOf = (part: number) => writtenKey(input.key, shift[part] % 12 === 0 ? 0 : shift[part]);

  // Written events for every voice of every row; a tab row lays out the same notes at sounding pitch.
  const fingering = new Map<string, { string: number; fret: number }>();
  const written: Lane[][] = list.map((row) =>
    row.voices.flatMap(({ part, staff }): Lane[] => {
      const p = parts[part];
      if (isKit(p.instrument)) {
        const kit = layoutDrumStaff(p.notes, map);
        return (["up", "down"] as const).map((voice) => ({
          part,
          staff,
          drum: true,
          events: kit.measures.map((m) => m[voice]) as unknown as WrittenEvent[][],
        }));
      }
      const notes = p.notes.filter((n) => onStaff(p.instrument, staff, n.pitch));
      return [
        {
          part,
          staff,
          drum: false,
          // A tab staff shows the same notes in one voice; the five-line staff above it is the one written in two.
          events: layoutStaff(notes, map, input.spelling, isTab(row.spec) ? 0 : keyOf(part), isTab(row.spec) ? 0 : shift[part], !isTab(row.spec)),
        },
      ];
    }),
  );

  // Numbered notation: the same notes and the same written events (same arguments to layoutStaff), as scale degrees of the part's key.
  const jianpu: (Jianpu | null)[] = list.map((row, k) => {
    if (row.jp === "no") return null;
    const { part, staff } = row.voices[0];
    const p = parts[part];
    const notes = p.notes.filter((n) => onStaff(p.instrument, staff, n.pitch));
    return layoutJianpu(notes, map, { fifths: keyOf(part) }, { spelling: input.spelling, transpose: shift[part], instrument: p.instrument });
  });
  /** The marks of a numbered element that its digit carries: what the staff draws on the same note, from the song's marks. */
  const jpMarksOf = (ids: readonly string[], rest: boolean, tiedFrom: boolean): JpMarks | undefined => {
    if (rest || tiedFrom || !ids.length) return undefined;
    const m: JpMarks = {};
    const text: string[] = [];
    for (const id of ids) {
      const marks = input.marks.notes[id] ?? {};
      for (const mark of Object.keys(ARTICULATION_CODE)) if (marks[mark]) m[mark as "staccato" | "tenuto" | "accent" | "fermata"] = true;
      if (marks["guitar.bend"]) m.bend = marks["guitar.bend"].semitones as 1 | 2;
      if (marks["guitar.vibrato"]) m.vibrato = true;
      if (marks["guitar.slide"]) m.slide = true;
      if (marks["guitar.legato"]) m.legato = true;
      if (marks["guitar.pm"]) m.pm = true;
      for (const [mark, data] of Object.entries(marks)) if (!DRAWN.has(mark)) text.push(input.registry.get(mark)?.describe(data) ?? mark);
      for (const r of input.marks.ranges) if (r.from === id && !DRAWN.has(r.mark)) text.push(input.registry.get(r.mark)?.describe(r.data) ?? r.mark);
    }
    if (text.length) m.text = [...new Set(text)].join(" · ");
    return Object.keys(m).length ? m : undefined;
  };
  const jpMarksOfElement = (e: { rest: boolean; tiedFrom: boolean; pitches: readonly { noteId?: string }[] }) =>
    jpMarksOf(
      e.pitches.flatMap((q) => (q.noteId ? [q.noteId] : [])),
      e.rest,
      e.tiedFrom,
    );
  list.forEach((row, k) => {
    const jp = jianpu[k];
    if (!jp) {
      row.jp = "no";
      return;
    }
    const { up, two, down } = jianpuReach(jp.measures, jpMarksOfElement);
    row.jpUp = up;
    row.jpDown = down;
    row.jpTwo = two ? VOICE_GAP : 0;
    if (row.jp === "only") {
      // The bands under the digits that this row's dynamics and range marks need (a mark belongs to the staff of its first note).
      const { part, staff } = row.voices[0];
      const here = new Map(
        parts[part].notes.filter((n) => onStaff(parts[part].instrument, staff, n.pitch)).map((n) => [n.id, toTicks(n.start)] as const),
      );
      const startOf = new Map(parts[part].notes.map((n) => [n.id, toTicks(n.start)] as const));
      row.jpNeedA = [...here.keys()].some((id) => typeof input.marks.notes[id]?.dynamic?.level === "string");
      for (const r of input.marks.ranges) {
        if (!RANGE_DRAWN.has(r.mark) || r.mark === "slur" || !startOf.has(r.from) || !startOf.has(r.to)) continue;
        const first = startOf.get(r.from)! <= startOf.get(r.to)! ? r.from : r.to;
        if (!here.has(first)) continue;
        if (r.mark === "hairpin") row.jpNeedA = true;
        else row.jpNeedB = true;
      }
    }
    if (row.jp === "only") {
      row.jpY0 = JP_BASELINE + up;
      row.height = row.jpY0 + JP_BELOW + row.jpTwo;
    } else {
      row.jpY0 = 80 + JP_UNDER + up;
      row.height += JP_UNDER + up + JP_UNDER_BELOW + row.jpTwo - 6;
    }
  });
  // The first digit of a numbered row's baseline, on the page, for the system whose first row starts at `rowTop`.

  // A time signature is drawn where the piece starts and wherever the meter changes.
  const showsTime = (m: number) => {
    const bar = map.measures[m];
    const before = map.measures[m - 1];
    return !before || before.numerator !== bar.numerator || before.denominator !== bar.denominator;
  };
  const widestKey = Math.max(
    0,
    ...list.filter((r) => !isTab(r.spec) && !isDrumSpec(r.spec) && r.jp !== "only").map((r) => Math.abs(keyOf(r.voices[0].part))),
  );
  // The narrowest each measure can be set in is what VexFlow's formatter says for its busiest staff, plus a margin for stems and the bar line.
  const narrowest = map.measures.map(
    (bar, m) =>
      Math.max(
        60,
        ...written.flatMap((lane, k) =>
          lane.map((l) => (isTab(list[k].spec) ? 0 : l.drum ? (l.events[m]?.length ?? 0) * 18 : minWidthOf(l.events[m] ?? [], bar, list[k].spec))),
        ),
      ) + MEASURE_MARGIN,
  );
  const lead = map.measures.map((_, m) => (showsTime(m) ? TIME_ROOM : 0));
  const leadFirst = CLEF_ROOM + (widestKey ? KEY_ROOM + KEY_STEP * widestKey : 0);
  const firsts = systemBreaks(narrowest, lead, leadFirst, width - gutter - 2, measuresPerSystem(width), MEASURE_MARGIN - MEASURE_MARGIN_MIN);
  const systems = firsts.length;
  // Verses written under a row (a second voice on a shared staff goes under the first voice's verses) make the row taller.
  const verses = list.map((row) =>
    row.voices.map(({ part, staff }) => {
      let most = 0;
      for (const n of parts[part].notes)
        if (onStaff(parts[part].instrument, staff, n.pitch))
          most = Math.max(most, verseCount(input.marks.notes[n.id]?.[LYRIC_MARK] as LyricData | undefined));
      return Math.max(most, input.lyricEdit?.part === part ? input.lyricEdit.verses : 0);
    }),
  );
  const versesBelow = (k: number, v: number) => verses[k].slice(0, v).reduce((a, b) => a + b, 0);
  const rowHeight = list.map((row, k) => {
    const total = verses[k].reduce((a, b) => a + b, 0);
    if (row.jp === "only") {
      // Under the digits, top to bottom: their underlines and dots, the lyrics, then band A (dynamics, hairpins) and band B (pedal, rit., accel.).
      let edge = row.jpTwo + (total ? JP_LYRIC + total * LYRIC_LINE - 2 : row.jpDown + 6);
      if (row.jpNeedA) row.jpBandA = edge += 14;
      if (row.jpNeedA) edge += 10;
      if (row.jpNeedB) row.jpBandB = edge += 12;
      if (row.jpNeedB) edge += 10;
      return row.jpY0 + Math.max(row.jpTwo + JP_BELOW, edge + (total ? 10 : 0));
    }
    return row.height + (total && !isTab(row.spec) ? total * LYRIC_LINE + 16 + (row.voices.length > 1 ? 14 : 0) : 0);
  });
  // Endings and the Segno, Coda, Fine and jump texts sit above the top staff: every system gets room for them.
  const repeatAt = (m: number): MeasureMarks => input.repeats[m] ?? {};
  const voltas = Object.entries(input.repeats).flatMap(([key, v]) =>
    v.volta ? [{ from: Number(key), to: Math.min(measures - 1, Number(key) + (v.volta.measures ?? 1) - 1), passes: v.volta.passes }] : [],
  );
  const hasNav = Object.values(input.repeats).some((v) => v.segno || v.coda || v.fine || v.toCoda || v.jump);
  const abovePad = voltas.length || hasNav ? REPEAT_ROOM : 0;
  const systemHeight = rowHeight.reduce((a, h) => a + h, 0) + SYSTEM_PAD + abovePad;
  /** Room added under a row of a system so a dynamic between two staves has somewhere to stand (see `gaps`). */
  const gapAt = (system: number, k: number) => gaps.get(`${system}:${k}`) ?? 0;
  /** Key `"s:-1"` is room added above the first row (a hairpin over high notes of the top staff). */
  const systemExtra = (system: number) => list.reduce((a, _, k) => a + gapAt(system, k), gapAt(system, -1));
  const systemTops: number[] = [];
  for (let system = 0, y = 12 + abovePad; system < systems; system++) {
    systemTops.push(y);
    y += systemHeight + systemExtra(system);
  }
  const height = systems * systemHeight + systemTops.reduce((a, _, system) => a + systemExtra(system), 0) + 24;

  const renderer = new Renderer(host as HTMLDivElement, Renderer.Backends.SVG);
  renderer.resize(width, height);
  const ctx = renderer.getContext();
  ctx.setFillStyle(paint.ink);
  ctx.setStrokeStyle(paint.ink);

  // Room at the start of the piece for a numbered line's "1=E♭ 4/4": the text itself, its left margin, and a gap before the first digit
  // (or its accidental) that does not shrink on a narrow page.
  ctx.save();
  ctx.setFont("Inter, sans-serif", 13, "600");
  const firstBar = map.measures[0];
  const jpHeaderRoom = Math.max(
    84,
    11 +
      30 +
      Math.ceil(
        Math.max(
          0,
          ...list
            .filter((r) => r.jp !== "no")
            .map(
              (r) =>
                ctx.measureText(jianpuHeader({ fifths: keyOf(r.voices[0].part) }, signatureName(firstBar.numerator, firstBar.denominator)).text)
                  .width,
            ),
        ),
      ),
  );
  ctx.restore();

  const layout: Layout = {
    height,
    hits: [],
    numbered: [],
    staves: [],
    columns: new Map(),
    systems: [],
    labels: [],
    gutter,
    map,
    shift,
    keys: parts.map((_, part) => keyOf(part)),
    fingering,
    lyrics: [],
    ink: [],
  };
  const inkStyle = { fillStyle: paint.ink, strokeStyle: paint.ink };
  /** The numbered lines drawn, per row, for the ties and slurs that are drawn once every system exists; and the page's SVG to draw them in. */
  const placedRows: Placed[][] = list.map(() => []);
  const svg = host.querySelector("svg") as SVGElement;
  /** Where a row's lyrics start: under the numbers of a numbered line, else under the staff's bottom line. */
  const lyricBase = (k: number, stave: Stave, y0: number) =>
    list[k].jp === "no" ? stave.getYForLine(stave.getNumLines() - 1) + gapBelow(list[k]) : y0 + list[k].jpTwo + JP_LYRIC;
  const pendingTies = new Map<string, { note: StaveNote; system: number; pitches: number[] }>();
  const ties: StaveTie[] = [];
  // Technique marks that join two notes (slides, hammer-ons) or span a run (palm mute) are drawn last.
  const extras: { setContext(c: typeof ctx): { draw(): void } }[] = [];
  /** Every sounding note drawn on a staff or tab, for the slides and hammer-ons that lead from one to the next (`drawLinks`). */
  type LinkNote = {
    row: number;
    part: number;
    /** 1 or 2; a measure written in one voice counts as the first. */
    voice: number;
    system: number;
    start: number;
    note: StaveNote | TabNote;
    ids: string[];
    source: string;
    pitch: number;
    tiedFrom: boolean;
    kind: "slide" | "legato" | undefined;
    tab: boolean;
  };
  const linkNotes: LinkNote[] = [];
  /** A short straight stroke, for the piece of a slide that runs to a system break or starts after one. */
  const stub = (x1: number, y1: number, x2: number, y2: number) => {
    let target: typeof ctx | undefined;
    return {
      setContext(c: typeof ctx) {
        target = c;
        return this;
      },
      draw() {
        if (!target) return;
        target.save();
        target.setLineWidth(1.3);
        target.beginPath();
        target.moveTo(x1, y1);
        target.lineTo(x2, y2);
        target.stroke();
        target.closePath();
        target.restore();
      },
    };
  };
  /**
   * Draw the slides and hammer-ons / pull-offs of the staves and tabs. A mark on a note (or on the last piece of a note tied across a bar)
   * leads to the next note of the same voice and part; a voice with no note left leads to the next note of any voice (what the sound does,
   * see `nextOf` in technique.ts). A mark that crosses a system break is drawn in two pieces, one in each system, as a tie is.
   */
  const drawLinks = () => {
    const groups = new Map<string, LinkNote[]>();
    for (const r of linkNotes) groups.set(`${r.row}:${r.part}`, [...(groups.get(`${r.row}:${r.part}`) ?? []), r]);
    for (const group of groups.values()) {
      group.sort((a, b) => a.start - b.start);
      group.forEach((head, i) => {
        if (head.tiedFrom || !head.kind) return;
        const end = group.slice(i + 1).reduce((e, q) => (q.tiedFrom && q.voice === head.voice && q.ids.includes(head.source) ? q : e), head);
        const later = group.filter((q) => !q.tiedFrom && q.start > end.start);
        const next = later.find((q) => q.voice === head.voice) ?? later[0];
        if (!next) return;
        const up = next.pitch >= head.pitch;
        const a = end.note;
        const b = next.note;
        if (next.system === end.system) {
          const pair = { firstNote: a, lastNote: b, firstIndexes: [0], lastIndexes: [0] };
          let drawn: { setContext(c: typeof ctx): unknown; draw(): void };
          if (head.tab && head.kind === "slide") drawn = up ? TabSlide.createSlideUp(pair) : TabSlide.createSlideDown(pair);
          else if (head.tab) drawn = up ? TabTie.createHammeron(pair) : TabTie.createPulloff(pair);
          else if (head.kind === "slide")
            drawn = new StaveLine(pair as { firstNote: StaveNote; lastNote: StaveNote; firstIndexes: number[]; lastIndexes: number[] });
          else drawn = new Curve(a as StaveNote, b as StaveNote, {});
          extras.push(drawn as (typeof extras)[number]);
          if (head.kind === "legato") curveInk(drawn, end.system, end.row);
          return;
        }
        const sign = up ? -1 : 1;
        const aStave = a.getStave();
        const bStave = b.getStave();
        if (!aStave || !bStave) return;
        if (head.kind === "slide") {
          const ay = a.getYs()[0];
          const by = b.getYs()[0];
          const x0 = a.getAbsoluteX() + 14;
          const x1 = aStave.getX() + aStave.getWidth() - 6;
          if (x1 - x0 > 4) extras.push(stub(x0, ay - sign * 2, x1, ay + sign * 5));
          const y0 = bStave.getNoteStartX() - 2;
          const y1 = b.getAbsoluteX() - 4;
          if (y1 - y0 > 4) extras.push(stub(y0, by - sign * 5, y1, by + sign * 2));
          return;
        }
        const halves = head.tab
          ? [new TabTie({ firstNote: a as TabNote, firstIndexes: [0] }, up ? "H" : "P"), new TabTie({ lastNote: b as TabNote, lastIndexes: [0] }, "")]
          : [new Curve(a as StaveNote, undefined, {}), new Curve(undefined, b as StaveNote, {})];
        halves.forEach((half, j) => {
          extras.push(half as (typeof extras)[number]);
          curveInk(half, j === 0 ? end.system : next.system, j === 0 ? end.row : next.row);
        });
      });
    }
  };
  const pmRuns = new Map<string, { first: StaveNote; last: StaveNote; system: number }>();
  const techOf = (ids: readonly string[]): Technique | undefined => {
    for (const id of ids) {
      const m = input.marks.notes[id];
      if (!m) continue;
      const t: Technique = {
        ...(m["guitar.bend"] ? { bend: m["guitar.bend"].semitones as 1 | 2 } : {}),
        ...(m["guitar.slide"] ? { slide: true } : {}),
        ...(m["guitar.legato"] ? { legato: true } : {}),
        ...(m["guitar.pm"] ? { pm: true } : {}),
        ...(m["guitar.vibrato"] ? { vibrato: true } : {}),
      };
      if (Object.keys(t).length) return t;
    }
    return undefined;
  };
  // Marks that are drawn between notes: slurs and hairpins run from one note to another in a part.
  const partOfNote = new Map<string, number>();
  const startOfNote = new Map<string, number>();
  parts.forEach((p, i) =>
    p.notes.forEach((n) => {
      partOfNote.set(n.id, i);
      startOfNote.set(n.id, toTicks(n.start));
    }),
  );
  const rangesOf = (part: number) =>
    input.marks.ranges
      .filter((r) => RANGE_DRAWN.has(r.mark) && partOfNote.get(r.from) === part && partOfNote.get(r.to) === part)
      .map((r) => {
        const a = startOfNote.get(r.from)!;
        const b = startOfNote.get(r.to)!;
        return { ...r, s0: Math.min(a, b), s1: Math.max(a, b) };
      });
  const rangesByPart = parts.map((_, i) => rangesOf(i));
  /**
   * A slur of a piano from a note of one hand to a note of the other crosses between the staves: it is drawn from its first note to its
   * last, whichever staves they are on (see `crossSlurs`), not on the staff of its first note.
   */
  const staffOfNote = (part: number, id: string): number | undefined => {
    const p = parts[part];
    const n = p.notes.find((q) => q.id === id);
    return n && INSTRUMENTS[p.instrument].split ? (onStaff(p.instrument, 0, n.pitch) ? 0 : 1) : undefined;
  };
  const isCrossSlur = (part: number, r: { mark: string; from: string; to: string }) => {
    if (r.mark !== "slur") return false;
    const a = staffOfNote(part, r.from);
    const b = staffOfNote(part, r.to);
    return a !== undefined && b !== undefined && a !== b;
  };
  type CrossEnd = { note: StaveNote; system: number; row: number };
  const crossSlurs = new Map<string, { from?: CrossEnd; to?: CrossEnd }>();
  /**
   * The staves of a piano that write the same dynamic at the same time: only the upper one prints it (between the staves, as is
   * written), so the two hands do not print it twice on top of each other.
   */
  const dynamicStaves = new Map<string, Set<number>>();
  parts.forEach((p, part) => {
    if (!INSTRUMENTS[p.instrument].split) return;
    for (const n of p.notes) {
      const level = input.marks.notes[n.id]?.dynamic?.level;
      if (typeof level !== "string") continue;
      const staff = onStaff(p.instrument, 0, n.pitch) ? 0 : 1;
      const key = `${part}:${toTicks(n.start)}:${level}`;
      dynamicStaves.set(key, (dynamicStaves.get(key) ?? new Set()).add(staff));
    }
  });
  /** `continued`: the mark came from the system before, so its piece starts at the left of the staff. */
  type Span = {
    range: (typeof rangesByPart)[number][number];
    first: StaveNote;
    last: StaveNote;
    system: number;
    above: boolean;
    continued: boolean;
    low: number;
    /** Row of the staff the mark is drawn on. */
    row: number;
  };
  const spans = new Map<string, Span>();
  /**
   * How far the ink of each system reaches, highest to lowest, over everything it draws: notes, beams, tuplets, slurs and ties, the staff lines,
   * dynamics, hairpins, pedal lines, tempo words and lyrics. The space between two systems is made from these (see `fitSystems`).
   */
  const extent = new Map<number, { top: number; bottom: number }>();
  const reach = (system: number, top: number, bottom: number) => {
    const e = extent.get(system);
    if (e) {
      e.top = Math.min(e.top, top);
      e.bottom = Math.max(e.bottom, bottom);
    } else extent.set(system, { top, bottom });
  };
  /** Everything drawn on a staff (boxes VexFlow reports), per system and row, over all of the system's measures. */
  const inkStore = new Map<string, Ink[]>();
  /** y of the top line of each row of each system, by system and row. */
  const topLines = new Map<string, number>();
  /**
   * A dynamic is written once every note, beam, tuplet, tie and slur of its system is drawn (a slur that ends after it is not ink yet when
   * its note is reached), at the same time as the hairpins, so the two can share a line (see `settleLines`).
   */
  type DynamicJob = {
    system: number;
    row: number;
    above: boolean;
    y: number;
    x: number;
    half: number;
    from: number;
    to: number;
    place(): number;
    settle(): void;
  };
  const dynamicJobs = new Map<string, DynamicJob>();
  /** y of the bottom line and of the top of the box of each row of each system, by system and row. */
  const bottomLines = new Map<string, number>();
  const rowStarts = new Map<string, number>();
  /** Only the slurs and ties (a part of `inkStore`): a staff with nothing under it keeps its dynamics off these, not off its stems. */
  const curveStore = new Map<string, Ink[]>();
  const inkOf = (system: number, row: number, from: number, to: number) =>
    (inkStore.get(`${system}:${row}`) ?? []).filter((b) => b.right >= from && b.left <= to);
  const pushInk = (system: number, row: number, box: Ink) => {
    const key = `${system}:${row}`;
    inkStore.set(key, [...(inkStore.get(key) ?? []), box]);
    reach(system, box.top, box.bottom);
  };
  /**
   * Slurs and ties are drawn last and VexFlow reports no box for them, so each is drawn once into a hidden copy of the page and the box of
   * what it drew is kept as ink: a hairpin or a dynamic is placed clear of it, above or below the staff.
   */
  /** The points along the last curve measured (a fermata clears the curve itself, not the box around it), and those of each staff. */
  let lastCurve: { x: number; y: number }[] = [];
  const curvePoints = new Map<string, { x: number; y: number }[]>();
  let scratch: { host: HTMLElement; ctx: ReturnType<Renderer["getContext"]> } | undefined;
  const measureInk = (curve: { setContext(c: typeof ctx): unknown; draw(): void }): Ink | undefined => {
    if (!scratch) {
      const hidden = document.createElement("div");
      hidden.style.cssText = "position:absolute;left:-99999px;top:0;visibility:hidden";
      document.body.append(hidden);
      const r = new Renderer(hidden as HTMLDivElement, Renderer.Backends.SVG);
      r.resize(width, height);
      scratch = { host: hidden, ctx: r.getContext() };
    }
    const group = scratch.ctx.openGroup() as SVGGElement;
    curve.setContext(scratch.ctx as unknown as typeof ctx);
    curve.draw();
    scratch.ctx.closeGroup();
    const b = group.getBBox();
    const points: { x: number; y: number }[] = [];
    for (const path of group.querySelectorAll("path")) {
      const length = path.getTotalLength();
      for (let at = 0; at <= length; at += 3) {
        const { x, y } = path.getPointAtLength(at);
        points.push({ x, y });
      }
    }
    lastCurve = points;
    group.remove();
    return b.width || b.height ? { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height } : undefined;
  };
  const curveInk = (curve: { setContext(c: typeof ctx): unknown; draw(): void }, system: number, row: number, alsoRows: readonly number[] = []) => {
    if (list[row].jp === "only") return;
    const box = measureInk(curve);
    if (box)
      for (const r of [row, ...alsoRows]) {
        pushInk(system, r, box);
        curveStore.set(`${system}:${r}`, [...(curveStore.get(`${system}:${r}`) ?? []), box]);
        curvePoints.set(`${system}:${r}`, [...(curvePoints.get(`${system}:${r}`) ?? []), ...lastCurve]);
      }
  };
  /** Hairpin lines are settled once every note, tie and slur is drawn, so they clear all of it. */
  type HairpinJob = {
    system: number;
    row: number;
    above: boolean;
    jp: boolean;
    ends: string[];
    line: number;
    from: number;
    to: number;
    own(): void;
    settle(): void;
  };
  const hairpinJobs: HairpinJob[] = [];
  /** The fermatas drawn over notes, to be lifted clear of any slur or tie that crosses them. */
  const fermatas: { art: Articulation; key: string; system: number; row: number }[] = [];
  /**
   * A tempo word (rit., accel., a tempo) stands above the first staff of its system, over every glyph of that staff in its span, on one
   * baseline for the whole run (its dashed line is drawn on that baseline too). It is placed once every note, slur, hairpin and dynamic is drawn.
   */
  type TempoJob = {
    system: number;
    from: number;
    to: number;
    word: string;
    offset: number;
    place(baseline: number, ascent: number, descent: number): void;
  };
  const tempoJobs: TempoJob[] = [];
  const tempoText = (word: string) => new Element("TextBracket").setText(word);
  /**
   * Make room above a staff for something whose top edge is at `edge` over x `from` to `to`: under the staff above it (the space between
   * the two staves grows), or above the first staff of the system. The staff above is clear down to its lowest glyph in that span when
   * it is a plain staff; when it carries lyrics or a numbered line under it, down to the end of its row.
   */
  const roomAbove = (system: number, row: number, edge: number, from: number, to: number, pad = HAIRPIN_PAD) => {
    let free: number;
    if (row === 0) free = Math.max(4, systemTops[system] - abovePad - 20);
    else {
      const prev = list[row - 1];
      const plain = prev.jp === "no" && rowHeight[row - 1] === prev.height;
      const bottom = bottomLines.get(`${system}:${row - 1}`);
      const start = rowStarts.get(`${system}:${row}`);
      if (bottom === undefined || start === undefined || prev.jp === "only") return;
      free = plain ? Math.max(bottom, ...inkOf(system, row - 1, from, to).map((b) => b.bottom)) : start - gapAt(system, row - 1);
    }
    const short = free + pad - edge;
    const key = `${system}:${row === 0 ? -1 : row - 1}`;
    if (short > 0.5) need.set(key, Math.max(need.get(key) ?? 0, Math.ceil(short)));
  };
  /** The staff each range mark is drawn on: the one that holds its first note to be reached (a piano's mark stays on the staff its notes are on). */
  const rangeStaff = new Map<string, number>();
  /** The voice (of a measure written in two) each range mark follows, once it reaches one: the voice of its first note, else voice 1. */
  const rangeVoice = new Map<string, number>();
  /**
   * Draw the part of a slur or hairpin that lies in one system. `continues` says the mark goes on in the next system, so this
   * piece runs to the right end of the staff; a piece that `continued` from the system before starts at its left end.
   */
  const finishSpan = (span: Span, continues = false) => {
    const { range, first, last } = span;
    if (range.mark === "slur") {
      const from = span.continued ? undefined : first;
      const to = continues ? undefined : last;
      if (from === undefined && to === undefined) return;
      if (from === to) return; // a slur on one note
      const curve = new Curve(from, to, {});
      extras.push(curve);
      curveInk(curve, span.system, span.row);
      return;
    }
    if (range.mark === "pedal" || range.mark === "rit" || range.mark === "accel") {
      const text = span.continued ? "" : range.mark === "pedal" ? "Ped." : range.mark === "rit" ? "rit." : "accel.";
      const bracket = new TextBracket({ start: first, stop: last, text, position: range.mark === "pedal" ? -1 : 1 });
      // The pedal line runs under the lowest note it covers, so "Ped." never sits on a low bass note.
      const stave = first.getStave();
      const spaces = stave && range.mark === "pedal" ? Math.max(0, Math.ceil((span.low - stave.getYForLine(stave.getNumLines() - 1)) / 10)) : 0;
      bracket.setLine(range.mark === "pedal" ? 1 + spaces : 0);
      bracket.renderOptions.showBracket = range.mark === "pedal" && !continues;
      bracket.renderOptions.dashed = range.mark !== "pedal";
      extras.push(bracket);
      if (range.mark === "pedal") {
        const box = measureInk(bracket);
        if (box) reach(span.system, box.top, box.bottom);
      } else if (stave && list[0].jp !== "only")
        tempoJobs.push({
          system: span.system,
          from: first.getAbsoluteX(),
          to: last.getAbsoluteX() + last.getGlyphWidth(),
          word: text,
          offset: stave.getYForTopText(0) - stave.getYForLine(0),
          place: (baseline) => bracket.setLayoutBaseline(baseline),
        });
      return;
    }
    const crescendo = range.data.direction !== "diminuendo";
    const stave = last.getStave();
    const right = continues && stave ? stave.getX() + stave.getWidth() - 10 - last.getAbsoluteX() : first === last ? 44 : 6;
    const left = span.continued && stave ? stave.getNoteStartX() - first.getAbsoluteX() + 4 : -2;
    // Sit just outside the staff of the notes it spans (the stave of its first note), whatever the heights of the notes are.
    const home = first.getStave();
    if (!home) return;
    const position = span.above ? ModifierPosition.ABOVE : ModifierPosition.BELOW;
    // A hairpin runs on one straight line outside the staff, clear of the glyphs of that staff in its span (stems, beams, heads, ledger
    // lines, tuplets, marks): under the lowest of them below the staff, over the highest of them above it (the upper part of a shared
    // staff). It shares the line of a dynamic written at either end. When the staff next to it is in the way, the gap grows.
    // Slurs and ties count as ink too (see `curveInk`), and a line is settled once all of them are drawn (`settleLines`).
    let line = span.above ? home.getYForLine(0) - HAIRPIN_GAP : home.getYForLine(home.getNumLines() - 1) + HAIRPIN_GAP;
    const edges = [
      [range.s0, !span.continued],
      [range.s1, !continues],
    ] as const;
    const job: HairpinJob = {
      system: span.system,
      row: span.row,
      from: 0,
      to: 0,
      above: !!span.above,
      jp: list[span.row].jp === "only",
      ends: edges.filter(([, edge]) => edge).map(([at]) => `${span.system}:${span.row}:${at}`),
      get line() {
        return line;
      },
      set line(y: number) {
        line = y;
      },
      // The line this hairpin needs on its own: clear of everything its staff drew in its span.
      own: () => {
        const xs = [first.getModifierStartXY(position, 0).x + left, last.getModifierStartXY(position, 0).x + Math.max(6, right)];
        const from = Math.min(...xs) - 2;
        const to = Math.max(...xs) + 2;
        job.from = from;
        job.to = to;
        if (span.above) {
          const highest = Math.min(home.getYForLine(0), ...inkOf(span.system, span.row, from, to).map((b) => b.top));
          line = Math.min(line, highest - HAIRPIN_PAD - HAIRPIN_OPEN / 2);
        } else if (list[span.row].jp === "no") {
          const bottom = home.getYForLine(home.getNumLines() - 1);
          const lowest = Math.max(bottom, ...inkOf(span.system, span.row, from, to).map((b) => b.bottom));
          line = Math.max(line, lowest + HAIRPIN_PAD + HAIRPIN_OPEN / 2);
        }
      },
      // Once the line is final: make the room it needs against the staff above or below.
      settle: () => {
        reach(span.system, line - HAIRPIN_OPEN / 2, line + HAIRPIN_OPEN / 2);
        const xs = [first.getModifierStartXY(position, 0).x + left, last.getModifierStartXY(position, 0).x + Math.max(6, right)];
        const from = Math.min(...xs) - 2;
        const to = Math.max(...xs) + 2;
        if (span.above) roomAbove(span.system, span.row, line - HAIRPIN_OPEN / 2, from, to);
        else if (list[span.row].jp === "no") {
          const next = list[span.row + 1];
          const lowerTop = topLines.get(`${span.system}:${span.row + 1}`);
          if (next && next.jp === "no" && lowerTop !== undefined) {
            const top = Math.min(lowerTop, ...inkOf(span.system, span.row + 1, from, to).map((b) => b.top));
            const short = line + HAIRPIN_OPEN / 2 + HAIRPIN_PAD - top;
            const key = `${span.system}:${span.row}`;
            if (short > 0.5) need.set(key, Math.max(need.get(key) ?? 0, Math.ceil(short)));
          }
        }
      },
    };
    hairpinJobs.push(job);
    const baseline = () => line;
    // The opening is the same for every length (see hairpin.ts); a piece cut by a system break ends part open.
    extras.push(
      new Hairpin(() => {
        let x0 = first.getModifierStartXY(position, 0).x + left;
        let x1 = last.getModifierStartXY(position, 0).x + Math.max(6, right);
        // On the line it shares with a dynamic, a hairpin starts after the dynamic's right edge and stops before its left edge.
        const opens = span.continued ? undefined : dynamicJobs.get(`${span.system}:${span.row}:${range.s0}`);
        const closes = continues || range.s0 === range.s1 ? undefined : dynamicJobs.get(`${span.system}:${span.row}:${range.s1}`);
        if (opens?.above === job.above) x0 = Math.max(x0, opens.x + opens.half + HAIRPIN_DYNAMIC_GAP);
        if (closes?.above === job.above) x1 = Math.max(x0 + 20, Math.min(x1, closes.x - closes.half - HAIRPIN_DYNAMIC_GAP));
        return {
          x0,
          x1,
          y: baseline(),
          crescendo,
          continued: span.continued,
          continues,
        };
      }),
    );
  };
  /**
   * A fermata stands outside the slurs and ties that run over it. Where a curve crosses it, ask for the lift that clears the highest point of
   * the curve over its width (the next pass draws it there, see `renderScore`); every fermata is ink for what is placed above it.
   */
  const placeFermatas = () => {
    for (const { art, key, system, row } of fermatas) {
      const box = art.getInkBounds();
      const bottom = box.y + box.h;
      const points = (curvePoints.get(`${system}:${row}`) ?? []).filter(
        (q) => q.x >= box.x - 1 && q.x <= box.x + box.w + 1 && q.y < bottom + FERMATA_PAD,
      );
      if (points.some((q) => q.y >= box.y - FERMATA_PAD)) {
        const lift = bottom + FERMATA_PAD - Math.min(...points.map((q) => q.y));
        if (lift > 0.5) need.set(key, Math.max(need.get(key) ?? 0, Math.ceil(lift)));
      }
      pushInk(system, row, { left: box.x, right: box.x + box.w, top: box.y, bottom: bottom });
    }
  };
  /**
   * Place every dynamic and hairpin of the score, now that every note, beam, tuplet, tie, slur and guitar link is drawn. Each finds the line
   * it needs on its own, clear of what its staff holds in its span. A hairpin and the dynamic at either end of it (on the same side of the
   * same staff) then stand on one line, and the one that needs to be farther from the staff wins: the hairpin moves onto the dynamic's line,
   * or the dynamic onto the hairpin's. A dynamic that two hairpins meet at (one ends, one starts) pulls all three onto the same line.
   */
  const settleLines = () => {
    placeFermatas();
    for (const d of dynamicJobs.values()) d.y = d.place();
    for (const h of hairpinJobs) h.own();
    // groups of hairpins and dynamics that share a line
    const parent = new Map<string, string>();
    const find = (a: string): string => {
      const up = parent.get(a) ?? a;
      if (up === a) return a;
      const root = find(up);
      parent.set(a, root);
      return root;
    };
    const dynamicKey = (key: string, above: boolean) => `d${above ? "^" : "v"}:${key}`;
    hairpinJobs.forEach((h, i) => {
      if (h.jp) return;
      for (const end of h.ends) {
        const d = dynamicJobs.get(end);
        if (d && d.above === h.above) parent.set(find(dynamicKey(end, d.above)), find(`h:${i}`));
      }
    });
    const groups = new Map<string, { hairpins: HairpinJob[]; dynamics: DynamicJob[] }>();
    const into = (key: string) => groups.get(key) ?? groups.set(key, { hairpins: [], dynamics: [] }).get(key)!;
    hairpinJobs.forEach((h, i) => {
      if (!h.jp) into(find(`h:${i}`)).hairpins.push(h);
    });
    for (const [key, d] of dynamicJobs) if (parent.has(dynamicKey(key, d.above))) into(find(dynamicKey(key, d.above))).dynamics.push(d);
    for (const { hairpins, dynamics } of groups.values()) {
      if (!dynamics.length) continue;
      const above = hairpins[0].above;
      // a dynamic's line is the middle of its letters; the letters stand ASCENT/2 - 1 below it
      const middles = [...hairpins.map((h) => h.line), ...dynamics.map((d) => d.y - DYNAMIC_ASCENT / 2 + 1)];
      const line = above ? Math.min(...middles) : Math.max(...middles);
      for (const h of hairpins) h.line = line;
      for (const d of dynamics) d.y = line + DYNAMIC_ASCENT / 2 - 1;
    }
    // Tempo words stand above everything the first staff holds in their span, hairpins and dynamics above it included.
    for (const t of tempoJobs) {
      const top = topLines.get(`${t.system}:0`);
      if (top === undefined) continue;
      const word = tempoText(t.word);
      const ink = word.getTextInk(0, 0);
      const ascent = -ink.getY();
      const descent = ink.getY() + ink.getH();
      const from = t.from - 2;
      const to = Math.max(t.to, t.from + word.getWidth()) + 2;
      const highest = Math.min(
        top,
        ...inkOf(t.system, 0, from, to).map((b) => b.top),
        ...hairpinJobs
          .filter((h) => h.system === t.system && h.row === 0 && h.above && h.to >= from && h.from <= to)
          .map((h) => h.line - HAIRPIN_OPEN / 2),
        ...[...dynamicJobs.values()]
          .filter((d) => d.system === t.system && d.row === 0 && d.above && d.to >= from && d.from <= to)
          .map((d) => d.y - DYNAMIC_ASCENT),
      );
      const baseline = Math.min(top + t.offset, highest - TEMPO_PAD - descent);
      t.place(baseline, ascent, descent);
      reach(t.system, baseline - ascent, baseline + descent);
    }
    for (const h of hairpinJobs) h.settle();
    for (const d of dynamicJobs.values()) d.settle();
  };
  /**
   * Ask for the room each staff needs from the one above it in its system: high notes with their ledger lines, slurs and bend signs stay clear of
   * the staff above and of what hangs from it, and low notes stay clear of the staff below. A curve drawn between the two staves belongs to both and asks for nothing.
   */
  const fitRows = () => {
    for (let system = 0; system < systems; system++)
      for (let k = 1; k < list.length; k++) {
        const above = new Set(inkStore.get(`${system}:${k - 1}`));
        for (const b of inkStore.get(`${system}:${k}`) ?? []) if (!above.has(b)) roomAbove(system, k, b.top, b.left, b.right, ROW_GAP);
        const line = topLines.get(`${system}:${k}`);
        if (line !== undefined && list[k].jp !== "only") roomAbove(system, k, line, -Infinity, Infinity, ROW_GAP);
      }
  };
  /**
   * Ask for the room each system needs from the one above it: its highest glyph (a tempo word, a chord with ledger lines) stays `SYSTEM_GAP`
   * clear of the lowest glyph above it (low ledger notes, dynamics, a pedal line, lyrics), and the first system clear of the page's edge.
   * The room is added above the system (key `"s:-1"`) and the page is drawn again with it (see `renderScore`).
   */
  const fitSystems = () => {
    for (let system = 0; system < systems; system++) {
      const here = extent.get(system);
      if (!here) continue;
      const above = extent.get(system - 1);
      const short = (above ? above.bottom + SYSTEM_GAP : PAGE_EDGE) - here.top;
      const key = `${system}:-1`;
      if (short > 0.5) need.set(key, Math.max(need.get(key) ?? 0, Math.ceil(short)));
    }
  };
  /** The text of the marks on a note that this file does not draw: what `describe` says. */
  const plainText = (ids: readonly string[]): string => {
    const out: string[] = [];
    for (const id of ids) {
      for (const [mark, data] of Object.entries(input.marks.notes[id] ?? {}))
        if (!DRAWN.has(mark) && mark !== A_TEMPO) out.push(input.registry.get(mark)?.describe(data) ?? mark);
      for (const r of input.marks.ranges)
        if (r.from === id && !DRAWN.has(r.mark) && r.mark !== A_TEMPO) out.push(input.registry.get(r.mark)?.describe(r.data) ?? r.mark);
    }
    return [...new Set(out)].join(" · ");
  };
  const flushPm = (key: string) => {
    const run = pmRuns.get(key);
    if (run) extras.push(new TextBracket({ start: run.first, stop: run.last, text: "P.M.", position: 1 }));
    pmRuns.delete(key);
  };
  // Syllables are collected as the notes are drawn, then written once every system exists, so a hyphen can reach a syllable on the same line.
  type Syllable = { x: number; y: number; system: number; line: NonNullable<LyricLine> };
  const syllables = new Map<string, Syllable[]>();
  /** Dynamics written under a numbered line (a hairpin on the same band keeps clear of them) and the range marks of a numbered line, drawn last. */
  const jpDynamics: { k: number; system: number; x: number; half: number }[] = [];
  type JpSpan = {
    range: JpRange["mark"];
    direction?: "crescendo" | "diminuendo";
    k: number;
    system: number;
    x1: number;
    x2: number;
    right: number;
    y: number;
    continued: boolean;
  };
  const jpSpans = new Map<string, JpSpan>();
  const jpRanges: (JpSpan & { continues: boolean })[] = [];
  const colorFor = (ids: readonly string[], rest: boolean) =>
    ids.some((id) => input.selected.has(id)) ? paint.you : ids.some((id) => input.agentNotes.has(id)) ? paint.agent : rest ? paint.muted : paint.ink;

  for (let system = 0; system < systems; system++) {
    const first = firsts[system];
    const last = (firsts[system + 1] ?? measures) - 1;
    const top = systemTops[system];
    const rowTop: number[] = [];
    rowHeight.reduce((y, h, k) => (rowTop.push(y), y + h + gapAt(system, k)), top + gapAt(system, -1));
    const usable = width - gutter - 2;
    // Room each measure needs before its first note: clef and key signature at the start of a system, a time signature
    // where the piece starts and wherever it changes. The first measure keeps at least its old fixed room.
    const room = (m: number) => {
      const need = (m === first ? CLEF_ROOM + (widestKey ? KEY_ROOM + KEY_STEP * widestKey : 0) : 0) + (showsTime(m) ? TIME_ROOM : 0);
      return Math.max(m === first ? (system === 0 ? 96 : 56) : 0, need);
    };
    let fixed = 0;
    for (let m = first; m <= last; m++) fixed += room(m);
    // The room left after the fixed parts is shared in proportion to what each measure needs at the least. When the line is
    // over by a little, the shortfall comes out of each measure's margin in equal parts, never out of the notes' own width.
    const least = narrowest.slice(first, last + 1).reduce((a, b) => a + b, 0);
    const slack = usable - fixed - least;
    const share = slack >= 0 ? (usable - fixed) / least : 1;
    const trim = slack >= 0 ? 0 : -slack / (last - first + 1);
    layout.systems.push({
      system,
      first,
      last,
      top,
      bottom: rowTop[rowTop.length - 1] + rowHeight[rowHeight.length - 1] - 46,
      slotTop: system === 0 ? 0 : top - abovePad,
      slotBottom: system === systems - 1 ? height : (systemTops[system + 1] ?? height) - abovePad,
    });
    list.forEach((row, k) => {
      if (!row.label) return;
      const span = list.filter((r) => r.group === row.group);
      const y = rowTop[k] + (row.jp === "only" ? row.jpY0 - 6 : 60) + (span.length > 1 ? (span.length - 1) * row.height * 0.5 : 0);
      layout.labels.push({ system, text: system === 0 && width >= 700 ? row.label : row.short, y });
    });

    // Ending brackets over the top staff; one that goes on after a system break is taken up again with its number.
    const drawAbove = (stave: Stave, m: number, firstOfSystem: number, here: MeasureMarks) => {
      const volta = voltas.find((v) => m >= v.from && m <= v.to);
      if (volta) {
        const label = `${volta.passes.join(", ")}.`;
        const starts = m === volta.from;
        const ends = m === volta.to && !!repeatAt(m).endRepeat;
        stave.setVoltaType(starts ? (ends ? VoltaType.BEGIN_END : VoltaType.BEGIN) : ends ? VoltaType.END : VoltaType.MID, label, VOLTA_DROP);
        if (!starts && m === firstOfSystem) continued.push({ stave, label });
      }
      const lift = VOLTA_DROP + (volta ? -16 : 0);
      if (here.segno) stave.setRepetitionType(Repetition.type.SEGNO_LEFT, lift);
      if (here.coda) stave.setRepetitionType(Repetition.type.CODA_LEFT, lift);
      const right: number[] = [];
      if (here.toCoda) right.push(Repetition.type.TO_CODA);
      if (here.fine) right.push(Repetition.type.FINE);
      if (here.jump) right.push(JUMP_TYPE[here.jump]);
      right.forEach((type, i) => stave.setRepetitionType(type, lift - i * 14));
    };
    const continued: { stave: Stave; label: string }[] = [];

    let x = gutter;
    for (let m = first; m <= last; m++) {
      const bar = map.measures[m];
      const w = narrowest[m] * share - trim + room(m);
      const staves = list.map((row, k) => {
        const spec = row.spec;
        let stave: Stave;
        if (isTab(spec)) {
          const tabStave = new TabStave(x, rowTop[k] - 8, w, { numLines: spec.tab.length });
          if (m === first) tabStave.addTabGlyph();
          stave = tabStave;
        } else if (row.jp === "only") {
          // No lines, clef, key or time signature: the bar lines stand where the staff's would, around the middle of the digits.
          stave = new Stave(x, rowTop[k] + row.jpY0 - 6 - 60, w);
          stave.setConfigForLines(Array.from({ length: stave.getNumLines() }, () => ({ visible: false })));
        } else {
          stave = new Stave(x, rowTop[k], w);
          if (m === first) {
            stave.addClef(spec.clef, "default", spec.octave);
            const key = isDrumSpec(spec) ? 0 : keyOf(row.voices[0].part);
            if (key !== 0) stave.addKeySignature(KEY_NAMES[key]);
          }
          if (showsTime(m)) stave.addTimeSignature(signatureName(map.measures[m].numerator, map.measures[m].denominator));
        }
        // Repeat bars: an end repeat meeting a start repeat on the same line is one double-dotted bar.
        const here = repeatAt(m);
        const joinedBefore = m > first && !!repeatAt(m - 1).endRepeat && !!here.startRepeat;
        const joinsNext = m < last && !!here.endRepeat && !!repeatAt(m + 1).startRepeat;
        if (joinedBefore) stave.setBegBarType(BarlineType.NONE);
        else if (here.startRepeat) stave.setBegBarType(BarlineType.REPEAT_BEGIN);
        if (joinsNext) stave.setEndBarType(BarlineType.REPEAT_BOTH);
        else if (here.endRepeat) stave.setEndBarType(BarlineType.REPEAT_END);
        else if (m === measures - 1) stave.setEndBarType(BarlineType.END);
        if (k === 0) drawAbove(stave, m, first, here);
        stave.setContext(ctx);
        return stave;
      });
      // A numbered line has no clef or time signature, but keeps room for its "1=E♭ 3/4" header and for a changed meter.
      const reserve = list.some((r) => r.jp === "only") ? (m === first ? (system === 0 ? jpHeaderRoom : 10) : showsTime(m) ? 26 : 0) : 0;
      const startX = Math.max(...staves.map((s) => s.getNoteStartX()), x + reserve);
      staves.forEach((s) => s.setNoteStartX(startX + (m === first ? 8 : 4)));
      staves.forEach((s) => s.setStyle(inkStyle).draw());
      for (const { stave, label } of continued.splice(0)) {
        ctx.save();
        ctx.setFont("Inter, sans-serif", 11, "normal");
        ctx.fillText(label, stave.getNoteStartX() - 2, stave.getYForTopText(stave.getNumLines()) + VOLTA_DROP + 15);
        ctx.restore();
      }

      // The numbered line's header at the start of the piece, and a changed meter where a numbered line has no time signature to show it.
      list.forEach((row, k) => {
        if (row.jp === "no") return;
        const bar = map.measures[m];
        const meter = signatureName(bar.numerator, bar.denominator);
        const base = rowTop[k] + row.jpY0;
        // A piano's two lines are one part: the header stands on the upper numbered one.
        if (m === first && system === 0) {
          if (!list.slice(0, k).some((r) => r.group === row.group && r.jp !== "no"))
            drawJianpuText(svg, jianpuHeader({ fifths: keyOf(row.voices[0].part) }, meter).text, x + 11, base, paint.ink);
        } else if (row.jp === "only" && showsTime(m)) drawJianpuText(svg, meter, x + 6, base, paint.ink, "jp-meter");
      });

      const voices: Voice[] = [];
      const voiceRow: number[] = [];
      const beams: Beam[] = [];
      const tuplets: Tuplet[] = [];
      const drawn: { row: number; voice: number; no: 0 | 1 | 2; events: readonly WrittenEvent[]; notes: Tickable[] }[] = [];
      const tabIds = new Map<Tickable, string[]>();
      /** The note ids of a drum event in the order its heads are drawn (bottom up). */
      const drumIds = new Map<Tickable, string[]>();
      list.forEach((row, k) => {
        written[k].forEach((lane, v) => {
          // A measure written in two voices is drawn as two VexFlow voices on the one stave: voice 1 stems up, voice 2 stems down.
          for (const { no, events } of lane.drum || isTab(row.spec) ? [{ no: 0 as const, events: lane.events[m] }] : byVoice(lane.events[m])) {
            const two = written[k].length > 1;
            const stem = no ? (no === 1 ? 1 : -1) : two ? (v === 0 ? 1 : -1) : undefined;
            let notes: Tickable[];
            if (isTab(row.spec)) {
              const tuning = row.spec.tab;
              notes = events.map((ev) => {
                if (ev.rest || ev.tiedFrom) return new GhostNote({ duration: ev.duration + (ev.dots ? "d" : "") });
                const order = [...ev.keys].sort((a, b) => b.pitch - a.pitch);
                const positions = order.map((key) => {
                  const c = places[lane.part]?.get(key.noteId);
                  const f = c ?? { string: 1, fret: key.pitch - tuning[0] };
                  fingering.set(key.noteId, f);
                  return { str: f.string, fret: c ? f.fret : "?" };
                });
                const note = new TabNote({ positions, duration: ev.duration + (ev.dots ? "d" : "") });
                const tech = techOf(ev.keys.map((key) => key.noteId));
                if (tech?.bend) note.addModifier(new Bend([{ type: Bend.UP, text: tech.bend === 1 ? "1/2" : "full" }]), 0);
                if (tech?.vibrato) note.addModifier(new PlacedVibrato(), 0);
                tabIds.set(
                  note,
                  order.map((key) => key.noteId),
                );
                const color = colorFor(
                  ev.keys.map((key) => key.noteId),
                  false,
                );
                note.setStyle({ fillStyle: color, strokeStyle: color });
                return note;
              });
              tuplets.push(...attachTuplets(events, notes));
            } else {
              const clef = row.spec.clef;
              notes = events.map((ev) => {
                // A drum event is drawn from its description: keys with noteheads, bottom up.
                const drum = lane.drum ? drawDrumEvent(ev as unknown as DrumEvent, ev.length === bar.ticks) : undefined;
                const note = new StaveNote({
                  keys: drum
                    ? [...drum.keys]
                    : ev.rest
                      ? [restKey(row.spec, no ? no - 1 : v, no ? 2 : row.voices.length, ev.duration.startsWith("w"))]
                      : ev.keys.map((key) => key.key),
                  duration: ev.duration + (ev.rest ? "r" : ""),
                  dots: ev.dots,
                  clef,
                  ...(stem ? { stemDirection: stem } : { autoStem: true }),
                  ...(ev.rest && ev.length === bar.ticks && !no && (!two || lane.drum) ? { alignCenter: true } : {}),
                });
                if (ev.dots) Dot.buildAndAttach([note], { all: true });
                if (drum) {
                  for (const i of drum.open) note.addModifier(new Articulation("ao").setPosition(ModifierPosition.ABOVE), i);
                  drumIds.set(note, [...drum.noteIds]);
                }
                if (!drum)
                  ev.keys.forEach((key, i) => {
                    if (key.accidental) note.addModifier(new Accidental(key.accidental), i);
                  });
                const tech = ev.rest || ev.tiedFrom || lane.drum ? undefined : techOf(ev.keys.map((key) => key.noteId));
                if (tech?.bend)
                  note.addModifier(new Annotation(tech.bend === 1 ? "↗ ½" : "↗ full").setFont("Inter", 10).setVerticalJustification(1), 0);
                if (tech?.vibrato) note.addModifier(new PlacedVibrato(), 0);
                if (!ev.rest && !ev.tiedFrom) {
                  const ids = ev.keys.map((key) => key.noteId);
                  for (const mark of Object.keys(ARTICULATION_CODE))
                    if (ids.some((id) => input.marks.notes[id]?.[mark])) {
                      const art = new Articulation(ARTICULATION_CODE[mark]).setPosition(
                        lane.drum && v === 1 ? ModifierPosition.BELOW : ModifierPosition.ABOVE,
                      );
                      // A fermata goes outside the slurs and ties over it: the room it was found to need is kept per note (see `placeFermatas`).
                      if (mark === "fermata" && !lane.drum) {
                        const key = `f:${ids[0]}`;
                        art.setLayoutShiftY(-(gaps.get(key) ?? 0));
                        fermatas.push({ art, key, system, row: k });
                      }
                      note.addModifier(art, 0);
                    }
                  const text = plainText(ids);
                  if (text) note.addModifier(new Annotation(text).setFont("Inter", 11).setVerticalJustification(1), 0);
                }
                const color = colorFor(
                  ev.keys.map((key) => key.noteId),
                  ev.rest,
                );
                note.setStyle({ fillStyle: color, strokeStyle: color });
                return note;
              });
              const attached = attachTuplets(events, notes);
              if (row.jp !== "only") {
                tuplets.push(...attached);
                // Beat by beat, by where each event starts: VexFlow counts the beats along the notes it is given, and loses count over rests and
                // triplets. The rests go in too, because a rest inside a beat ends the beam.
                const groups = Beam.getDefaultBeamGroups(signatureName(bar.numerator, bar.denominator));
                const span = toTicks(4 * groups[0].value());
                const beats: StemmableNote[][] = [];
                notes.forEach((n, i) => (beats[Math.floor((events[i].start - bar.startTick) / span)] ??= []).push(n as StaveNote));
                beams.push(...beats.flatMap((beat) => Beam.generateBeams(beat, { groups, ...(stem ? { stemDirection: stem } : {}) })));
              }
            }
            const voice = new Voice({ numBeats: bar.numerator, beatValue: bar.denominator }).setMode(Voice.Mode.SOFT);
            voice.addTickables(notes);
            voices.push(voice);
            voiceRow.push(k);
            drawn.push({ row: k, voice: v, no, events, notes });
          }
        });
      });
      // Voices of one stave share modifier contexts; formatting them all together only aligns beats across staves.
      const formatter = new Formatter();
      list.forEach((_, k) => formatter.joinVoices(voices.filter((_, i) => voiceRow[i] === k)));
      formatter.format(voices, staves[0].getNoteEndX() - staves[0].getNoteStartX() - 12);
      voices.forEach((voice, i) => {
        if (list[voiceRow[i]].jp !== "only") return voice.draw(ctx, staves[voiceRow[i]]);
        // A numbered line has no staff notes. They are still set (the formatter gives the columns and VexFlow marks attach to them) but not shown.
        const hidden = ctx.openGroup("jp-hidden") as unknown as SVGElement;
        voice.draw(ctx, staves[voiceRow[i]]);
        ctx.closeGroup();
        hidden.setAttribute("display", "none");
      });
      beams.forEach((b) => b.setStyle(inkStyle).setContext(ctx).draw());
      settleBrackets(tuplets);
      tuplets.forEach((t) => t.setStyle(inkStyle).setContext(ctx).draw());

      // The numbered lines of this measure, standing at the columns VexFlow gave the same notes.
      const jpPlaced = new Map<string, Placed>();
      list.forEach((row, k) => {
        const jp = jianpu[k];
        if (!jp || row.jp === "no") return;
        const xs = new Map<string, number>();
        for (const d of drawn)
          if (d.row === k)
            d.events.forEach((ev, i) => {
              const note = d.notes[i];
              if (note instanceof StaveNote) xs.set(ev.id, note.getAbsoluteX() + note.getGlyphWidth() / 2);
            });
        const stave = staves[k];
        const got = drawJianpuMeasure({
          svg,
          measure: jp.measures[m],
          system,
          xs,
          bar: {
            start: map.measures[m].startTick,
            ticks: map.measures[m].ticks,
            left: stave.getNoteStartX() + 8,
            right: stave.getX() + stave.getWidth() - 6,
          },
          staff: { left: stave.getNoteStartX(), right: stave.getX() + stave.getWidth() },
          y0: rowTop[k] + row.jpY0,
          ink: paint.ink,
          colorOf: colorFor,
          marksOf: (e, ids) => jpMarksOf(ids, e.rest, e.tiedFrom),
          part: row.voices[0].part,
          row: k,
        });
        placedRows[k].push(...got);
        // Under a staff the numbers get their own bar lines (a numbered line on its own has the stave's).
        if (row.jp === "under") {
          const base = rowTop[k] + row.jpY0;
          for (const bx of m === first ? [stave.getX(), stave.getX() + stave.getWidth()] : [stave.getX() + stave.getWidth()]) {
            const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
            for (const [a, b] of Object.entries({
              class: "jp-bar",
              x1: bx,
              x2: bx,
              y1: base - 18 - row.jpUp,
              y2: base + 14 + row.jpTwo,
              stroke: paint.ink,
              "stroke-width": 1,
            }))
              line.setAttribute(a, String(b));
            svg.appendChild(line);
          }
        }
        for (const p of got) jpPlaced.set(`${k}:${p.el.id}`, p);
      });

      // Geometry and ties.
      const columns = new Map<number, number>();
      list.forEach((row, k) => {
        const stave = staves[k];
        const tab = isTab(row.spec);
        for (const { part, staff } of row.voices) {
          layout.staves.push({
            part,
            staff,
            measure: m,
            system,
            x: stave.getX(),
            width: stave.getWidth(),
            top: row.jp === "only" ? rowTop[k] + row.jpY0 - 14 - row.jpUp : stave.getYForLine(0),
            bottom: row.jp === "no" ? stave.getYForLine(stave.getNumLines() - 1) : rowTop[k] + row.jpY0 + 16 + row.jpTwo,
            tab,
          });
        }
      });
      // The lowest note head (y) at each position of each staff, over both voices: dynamics and pedal lines go under it.
      const lowest = new Map<string, number>();
      for (const { row: k, events, notes } of drawn)
        events.forEach((ev, i) => {
          const note = notes[i];
          if (ev.rest || !(note instanceof StaveNote) || list[k].jp === "only") return;
          const at = `${k}:${ev.start}`;
          lowest.set(at, Math.max(lowest.get(at) ?? 0, ...note.getYs()));
        });
      // What was drawn on each staff, as boxes VexFlow itself reports (note heads, stems, flags, ledger lines, articulations, beams and
      // tuplet brackets with their numbers): a dynamic between two staves is placed against these, never against a guessed offset.
      const inkRows = new Map<Tickable, number>();
      for (const { row: k, notes } of drawn) for (const n of notes) inkRows.set(n, k);
      const addInk = (k: number | undefined, box: { x: number; y: number; w: number; h: number }, counts = true) => {
        if (k === undefined || list[k].jp === "only") return;
        const key = `${system}:${k}`;
        const out = inkStore.get(key) ?? [];
        out.push({ left: box.x, right: box.x + box.w, top: box.y, bottom: box.y + box.h });
        inkStore.set(key, out);
        if (counts) reach(system, box.y, box.y + box.h);
      };
      // Ending brackets and the texts of jumps stand over the first staff: a hairpin above it goes over them.
      const here = repeatAt(m);
      if (list[0].jp !== "only" && (voltas.some((v) => m >= v.from && m <= v.to) || here.segno || here.coda || here.fine || here.toCoda || here.jump))
        addInk(0, { x: staves[0].getX(), y: staves[0].getYForLine(0) - 40, w: staves[0].getWidth(), h: 22 }, false);
      for (const [n, k] of inkRows) if (n instanceof StaveNote) addInk(k, n.getBoundingBox());
      // The bend and vibrato signs over a tab staff: VexFlow counts them in no box.
      for (const [n, ids] of tabIds) {
        const tech = techOf(ids);
        const k = inkRows.get(n);
        if (k === undefined || !(tech?.bend || tech?.vibrato)) continue;
        const h = tech.bend ? TAB_BEND : TAB_VIBRATO;
        addInk(k, { x: n.getAbsoluteX() - 6, y: staves[k].getYForLine(0) - h, w: 46, h }, false);
      }
      for (const b of beams) addInk(inkRows.get(b.getNotes()[0]), b.getBoundingBox());
      for (const t of tuplets) addInk(inkRows.get(t.getNotes()[0]), t.getBoundingBox());
      list.forEach((_, k) => {
        topLines.set(`${system}:${k}`, staves[k].getYForLine(0));
        bottomLines.set(`${system}:${k}`, staves[k].getYForLine(staves[k].getNumLines() - 1));
        rowStarts.set(`${system}:${k}`, rowTop[k]);
        if (list[k].jp !== "only") reach(system, staves[k].getYForLine(0), staves[k].getYForLine(staves[k].getNumLines() - 1));
      });
      const inkIn = (k: number, span: { from: number; to: number }) => inkOf(system, k, span.from, span.to);
      for (const { row: k, voice: v, no, events, notes } of drawn) {
        const row = list[k];
        const { part, staff } = written[k][v];
        const tab = isTab(row.spec);
        events.forEach((ev, i) => {
          const note = notes[i];
          if (note instanceof GhostNote) return;
          const nx = note.getAbsoluteX() + (note instanceof StaveNote ? note.getGlyphWidth() / 2 : 6);
          if (!(ev.rest && ev.length === bar.ticks) && (!columns.has(ev.start) || !ev.rest)) columns.set(ev.start, nx);
          const ys = (note as StaveNote | TabNote).getYs();
          const jpHit = jpPlaced.get(`${k}:${ev.id}`);
          const hit: NoteHit = {
            part,
            staff,
            measure: m,
            start: ev.start,
            x: nx,
            ys,
            noteIds: tabIds.get(note) ?? drumIds.get(note) ?? ev.keys.map((key) => key.noteId),
            rest: ev.rest,
            tab,
            tuplet: !!ev.tuplet,
            ...(no ? { voice: no } : {}),
          };
          // On a numbered line the digits are what is clicked; under a staff they are a second set of targets for the same notes.
          if (jpHit && row.jp === "only") layout.hits.push({ ...hit, x: jpHit.x, ys: jpHit.ys, noteIds: jpHit.ids });
          else {
            layout.hits.push(hit);
            if (jpHit) layout.numbered.push({ ...hit, x: jpHit.x, ys: jpHit.ys, noteIds: jpHit.ids });
          }
          const linkKey = `${k}:${v}:${no}`;
          if (!ev.rest && !ev.tiedFrom && !tab && note instanceof StaveNote) {
            const above = row.voices.length > 1 && v === 0;
            // Verses sit under the staff: the first voice's right below it, a second voice's under those.
            const lyric = ev.keys.map((key) => input.marks.notes[key.noteId]?.[LYRIC_MARK] as LyricData | undefined).find(Boolean);
            const lyricId = ev.keys.find((key) => input.marks.notes[key.noteId]?.[LYRIC_MARK])?.noteId;
            lyric?.lines.forEach((line, j) => {
              if (!line || (input.lyricEdit && input.lyricEdit.noteId === lyricId && input.lyricEdit.verse === j)) return;
              const y = lyricBase(k, staves[k], rowTop[k] + row.jpY0) + (versesBelow(k, v) + j + 1) * LYRIC_LINE - 5;
              const group = `${k}:${v}:${j}`;
              syllables.set(group, [...(syllables.get(group) ?? []), { x: nx, y, system, line }]);
            });
            if (!layout.lyrics.some((l) => l.part === part && l.system === system))
              layout.lyrics.push({
                part,
                system,
                y: lyricBase(k, staves[k], rowTop[k] + row.jpY0) + versesBelow(k, v) * LYRIC_LINE + LYRIC_LINE - 5,
              });
            // "a tempo" is written above the first staff of the system, over everything under it.
            if (
              !ev.rest &&
              !ev.tiedFrom &&
              row.jp !== "only" &&
              list[0].jp !== "only" &&
              ev.keys.some((key) => input.marks.notes[key.noteId]?.[A_TEMPO])
            ) {
              const word = tempoText(input.registry.get(A_TEMPO)?.describe({}) ?? "a tempo");
              const x = note.getAbsoluteX();
              let y = 0;
              tempoJobs.push({
                system,
                from: x,
                to: x,
                word: input.registry.get(A_TEMPO)?.describe({}) ?? "a tempo",
                offset: staves[k].getYForTopText(0) - staves[k].getYForLine(0),
                place: (baseline) => (y = baseline),
              });
              extras.push({
                setContext: (c) => ({
                  draw: () => {
                    word.renderText(c, x, y);
                  },
                }),
              });
            }
            // Dynamics sit under the staff (above it for the upper voice of a shared staff).
            const level = ev.keys.map((key) => input.marks.notes[key.noteId]?.dynamic?.level).find((l) => typeof l === "string") as
              | string
              | undefined;
            const both = level && dynamicStaves.get(`${part}:${ev.start}:${level}`)?.size === 2;
            if (level && !(both && staff === 1)) {
              const stave = staves[k];
              ctx.save();
              ctx.setFont("Georgia, 'Times New Roman', serif", 16, "bold", "italic");
              const half = ctx.measureText(level).width / 2;
              ctx.restore();
              // Under a pedal line the dynamic goes lower, clear of "Ped." and its bracket.
              const underPedal = rangesByPart[part].some((r) => r.mark === "pedal" && ev.start >= r.s0 && ev.start <= r.s1);
              const staffBottom = stave.getYForLine(stave.getNumLines() - 1);
              // Between two staves it stands under every glyph of the one above and must end above every glyph of the one below, in its own span.
              const below = !above && row.jp === "no" && list[k + 1]?.jp === "no" ? staves[k + 1] : undefined;
              const span = { from: nx - half - DYNAMIC_PAD, to: nx + half + DYNAMIC_PAD };
              const lowestHere = lowest.get(`${k}:${ev.start}`) ?? 0;
              const dx = row.jp === "only" ? (jpHit?.x ?? nx) : nx;
              /** Where the letters' baseline stands, against everything drawn on the staff in its span (slurs and ties included, once they exist). */
              const place = (): number => {
                const clearOf = Math.max(
                  staffBottom,
                  ...(below ? inkIn(k, span) : (curveStore.get(`${system}:${k}`) ?? []).filter((b) => b.right >= span.from && b.left <= span.to)).map(
                    (b) => b.bottom,
                  ),
                );
                // A staff with nothing under it still keeps the letters off a slur or tie that bows below its notes.
                const standsAt = below
                  ? Math.max(staffBottom + 34, clearOf + DYNAMIC_PAD + DYNAMIC_ASCENT)
                  : Math.max(staffBottom + 34, lowestHere + 24, clearOf + DYNAMIC_PAD + DYNAMIC_ASCENT);
                // On a numbered line the dynamics stand in their own band under the digits (and the lyrics), above the pedal's.
                return row.jp === "only"
                  ? rowTop[k] + row.jpY0 + row.jpBandA + 5.5
                  : above
                    ? Math.min(stave.getYForLine(0) - 22, Math.min(...inkIn(k, span).map((b) => b.top)) - DYNAMIC_PAD - DYNAMIC_DESCENT)
                    : standsAt + (underPedal ? 22 : 0);
              };
              const job: DynamicJob = {
                system,
                row: k,
                above: !!above && row.jp !== "only",
                y: 0,
                x: dx,
                half,
                from: span.from,
                to: span.to,
                place,
                settle: () => {
                  if (above && row.jp !== "only") roomAbove(system, k, job.y - DYNAMIC_ASCENT, span.from, span.to);
                  if (below && !above) {
                    const lowerTop = Math.min(below.getYForLine(0), ...inkIn(k + 1, span).map((b) => b.top));
                    const short = job.y + DYNAMIC_DESCENT + DYNAMIC_PAD - lowerTop;
                    if (short > 0.5) need.set(`${system}:${k}`, Math.max(need.get(`${system}:${k}`) ?? 0, Math.ceil(short)));
                  }
                  if (row.jp !== "only") reach(system, job.y - DYNAMIC_ASCENT, job.y + DYNAMIC_DESCENT);
                  ctx.save();
                  ctx.setFont("Georgia, 'Times New Roman', serif", 16, "bold", "italic");
                  ctx.setFillStyle(paint.ink);
                  ctx.fillText(level, dx - half, job.y);
                  ctx.restore();
                },
              };
              if (row.jp === "only") {
                // A numbered line's band is fixed: nothing there waits for a slur.
                jpDynamics.push({ k, system, x: dx, half });
                job.y = place();
                job.settle();
              } else dynamicJobs.set(`${system}:${k}:${ev.start}`, job);
            }
            rangesByPart[part].forEach((range, ri) => {
              if (ev.start < range.s0 || ev.start > range.s1) return;
              if (range.mark === "slur" && row.jp === "only") return; // drawn as a numbered arc
              if (isCrossSlur(part, range)) {
                // Only its two end notes matter: they are collected here and joined once the whole system is drawn.
                const ends = crossSlurs.get(`${part}:${ri}`) ?? crossSlurs.set(`${part}:${ri}`, {}).get(`${part}:${ri}`)!;
                const hereEnd = { note: note as StaveNote, system, row: k };
                if (ev.keys.some((key) => key.noteId === range.from)) ends.from = hereEnd;
                if (ev.keys.some((key) => key.noteId === range.to)) ends.to = hereEnd;
                return;
              }
              const home = rangeStaff.get(`${part}:${ri}`);
              if (home === undefined) {
                if (!ev.keys.some((key) => key.noteId === range.from || key.noteId === range.to)) return;
                rangeStaff.set(`${part}:${ri}`, staff);
                if (no) rangeVoice.set(`${part}:${ri}`, no);
              } else if (home !== staff) return;
              // In a measure of two voices a mark follows one of them: the voice of its first note, else the upper.
              if (no) {
                const follows = rangeVoice.get(`${part}:${ri}`) ?? (rangeVoice.set(`${part}:${ri}`, 1), 1);
                if (follows !== no) return;
              }
              if (row.jp === "only") {
                // A numbered line has no staff to hang the mark on: it is drawn under the digits, in the band for its kind.
                const jkey = `${k}:${range.mark}:${range.from}:${range.to}:${ri}`;
                const x = jpHit?.x ?? nx;
                const right = staves[k].getX() + staves[k].getWidth() - 8;
                let open = jpSpans.get(jkey);
                let reopened = false;
                if (open && open.system !== system) {
                  jpRanges.push({ ...open, continues: true });
                  open = undefined;
                  reopened = true;
                }
                if (!open)
                  jpSpans.set(
                    jkey,
                    (open = {
                      range: range.mark as JpRange["mark"],
                      ...(range.mark === "hairpin"
                        ? { direction: range.data.direction === "diminuendo" ? ("diminuendo" as const) : ("crescendo" as const) }
                        : {}),
                      k,
                      system,
                      x1: reopened ? staves[k].getNoteStartX() + 2 : x,
                      x2: x,
                      right,
                      y: rowTop[k] + row.jpY0 + (range.mark === "hairpin" ? row.jpBandA : row.jpBandB),
                      continued: reopened,
                    }),
                  );
                open.x2 = x;
                open.right = right;
                if (ev.start === range.s1) {
                  jpRanges.push({ ...open, continues: false });
                  jpSpans.delete(jkey);
                }
                return;
              }
              const key = `${k}:${v}:${range.mark}:${range.from}:${range.to}:${ri}`;
              let span = spans.get(key);
              let continued = false;
              if (span && span.system !== system) {
                finishSpan(span, true);
                span = undefined;
                continued = true;
              }
              if (!span) spans.set(key, (span = { range, first: note, last: note, system, above, continued, low: 0, row: k }));
              else span.last = note;
              span.low = Math.max(span.low, lowest.get(`${k}:${ev.start}`) ?? 0);
              if (ev.start === range.s1) {
                finishSpan(span);
                spans.delete(key);
              }
            });
          }
          if (!ev.rest && row.jp !== "only") {
            const ids = ev.keys.map((key) => key.noteId);
            const tech = ev.tiedFrom ? undefined : techOf(ids);
            const top = ev.keys.reduce((a, b) => (b.pitch > a.pitch ? b : a));
            linkNotes.push({
              row: k,
              part: v,
              voice: no || 1,
              system,
              start: ev.start,
              note: note as StaveNote | TabNote,
              ids,
              source: top.noteId,
              pitch: top.pitch,
              tiedFrom: ev.tiedFrom,
              kind: tech?.slide ? "slide" : tech?.legato ? "legato" : undefined,
              tab,
            });
            if (!tab && note instanceof StaveNote && !ev.tiedFrom) {
              const run = pmRuns.get(linkKey);
              if (tech?.pm) {
                if (run && run.system === system) run.last = note;
                else {
                  flushPm(linkKey);
                  pmRuns.set(linkKey, { first: note, last: note, system });
                }
              } else flushPm(linkKey);
            }
          } else flushPm(linkKey);
          if (!(note instanceof StaveNote)) return;
          if (ev.rest || row.jp === "only") return; // a numbered line draws its own ties
          // A tie follows its note, whichever voice the measure writes it in.
          const tieKey = `${k}:${v}:${ev.keys[0].noteId}`;
          const pending = pendingTies.get(tieKey);
          if (ev.tiedFrom && pending) {
            const indexes = ev.keys.map((_, j) => j).filter((j) => pending.pitches.includes(ev.keys[j].pitch));
            const from = indexes.map((j) => pending.pitches.indexOf(ev.keys[j].pitch));
            const added =
              pending.system === system
                ? [new StaveTie({ firstNote: pending.note, lastNote: note, firstIndexes: from, lastIndexes: indexes })]
                : // Over a system break each half has one note; VexFlow still wants as many places at its open end.
                  [
                    new StaveTie({ firstNote: pending.note, firstIndexes: from, lastIndexes: from }),
                    new StaveTie({ lastNote: note, firstIndexes: indexes, lastIndexes: indexes }),
                  ];
            added.forEach((t, i) => curveInk(t, pending.system === system || i === 1 ? system : pending.system, k));
            ties.push(...added);
          }
          if (ev.tieNext) pendingTies.set(tieKey, { note, system, pitches: ev.keys.map((key) => key.pitch) });
          else pendingTies.delete(tieKey);
        });
      }
      const barStart = map.measures[m].startTick;
      if (!columns.has(barStart)) columns.set(barStart, staves[0].getNoteStartX() + 6);
      layout.columns.set(
        m,
        [...columns].map(([start, cx]) => ({ start, x: cx })).sort((a, b) => a.start - b.start),
      );

      if (m === first) {
        new StaveConnector(staves[0], staves[staves.length - 1]).setType("singleLeft").setStyle(inkStyle).setContext(ctx).draw();
        for (let k = 0; k < list.length; ) {
          let j = k;
          while (j + 1 < list.length && list[j + 1].group === list[k].group) j++;
          if (j > k) {
            const type = INSTRUMENTS[parts[list[k].group].instrument].split ? "brace" : "bracket";
            new StaveConnector(staves[k], staves[j]).setType(type).setStyle(inkStyle).setContext(ctx).draw();
          }
          k = j + 1;
        }
      }
      x += w;
    }
  }
  drawLinks();
  ties.forEach((t) => t.setStyle(inkStyle).setContext(ctx).draw());
  // Ties and slurs of the numbered lines (a part written on the staff too has its slurs on both).
  const numberedSlurs = list.flatMap((row, row_k) =>
    row.jp === "no"
      ? []
      : rangesByPart[row.voices[0].part]
          .filter((r) => r.mark === "slur")
          .map((r) => ({ part: row.voices[0].part, row: row_k, from: r.from, to: r.to })),
  );
  drawJianpuLinks(svg, placedRows, numberedSlurs, paint.ink);
  for (const key of [...pmRuns.keys()]) flushPm(key);
  for (const span of spans.values()) finishSpan(span);
  for (const { from, to } of crossSlurs.values()) {
    if (!from || !to) continue;
    if (from.system === to.system) {
      // between the two staves: the curve is ink for the staff it leaves and for the staff it reaches
      const curve = new Curve(from.note, to.note, {});
      extras.push(curve);
      curveInk(curve, from.system, from.row, from.row === to.row ? [] : [to.row]);
    } else {
      // across a system break each half runs to the edge of its own staff
      for (const [half, end] of [
        [new Curve(from.note, undefined, {}), from],
        [new Curve(undefined, to.note, {}), to],
      ] as const) {
        extras.push(half);
        curveInk(half, end.system, end.row);
      }
    }
  }
  settleLines();
  if (scratch) scratch.host.remove();
  for (const items of syllables.values()) for (const item of items) reach(item.system, item.y - 11, item.y + 4);
  fitRows();
  fitSystems();
  // The range marks of the numbered lines, now that every dynamic is placed: a hairpin stops short of a dynamic at either end.
  for (const open of jpSpans.values()) jpRanges.push({ ...open, continues: false });
  for (const r of jpRanges) {
    let { x1, x2 } = r;
    if (r.range === "hairpin") {
      const near = jpDynamics.filter((d) => d.k === r.k && d.system === r.system);
      const at = near.find((d) => x1 >= d.x - d.half - 3 && x1 <= d.x + d.half + 3);
      if (at) x1 = at.x + at.half + 3;
      x2 = Math.max(x2 + 5, x1 + 30);
      const stop = near.find((d) => d.x > x1 + 8 && x2 >= d.x - d.half - 3 && x2 <= d.x + d.half + 3 + 5);
      if (stop) x2 = stop.x - stop.half - 3;
    } else x2 += 4;
    drawJianpuRange(svg, {
      mark: r.range,
      ...(r.direction ? { direction: r.direction } : {}),
      x1,
      x2: r.continues ? Math.max(x2, r.right) : x2,
      y: r.y,
      continued: r.continued,
      continues: r.continues,
      ink: paint.ink,
    });
  }
  ctx.setFillStyle(paint.ink);
  ctx.setStrokeStyle(paint.ink);
  extras.forEach((e) => e.setContext(ctx).draw());
  drawSyllables(ctx, syllables, paint.ink);
  layout.ink = [...inkStore.values()].flat();
  return layout;
}

/** Write the syllables, each centred under its note; a syllable that starts or continues a word gets a hyphen toward the next one. */
function drawSyllables(
  ctx: ReturnType<Renderer["getContext"]>,
  groups: ReadonlyMap<string, readonly { x: number; y: number; system: number; line: NonNullable<LyricLine> }[]>,
  ink: string,
) {
  ctx.save();
  ctx.setFont("Inter, 'Noto Sans TC', sans-serif", 12, "normal");
  ctx.setFillStyle(ink);
  for (const list of groups.values()) {
    list.forEach((item, i) => {
      const width = ctx.measureText(item.line.text).width;
      ctx.fillText(item.line.text, item.x - width / 2, item.y);
      if (item.line.syllabic !== "begin" && item.line.syllabic !== "middle") return;
      const next = list[i + 1];
      const hyphen = ctx.measureText("-").width;
      const from = item.x + width / 2;
      if (next && next.system === item.system) {
        const to = next.x - ctx.measureText(next.line.text).width / 2;
        ctx.fillText("-", (from + to) / 2 - hyphen / 2, item.y);
      } else ctx.fillText("-", from + 1, item.y);
    });
  }
  ctx.restore();
}

/** x of a position (ticks from the piece start) on the score, interpolating between note columns. */
export function xAt(layout: Layout, position: number): { x: number; system: SystemBox } | undefined {
  const bar = measureAtTick(layout.map, position);
  if (!bar) return undefined;
  const measure = bar.index;
  const columns = layout.columns.get(measure);
  const staff = layout.staves.find((s) => s.measure === measure);
  const system = layout.systems.find((s) => measure >= s.first && measure <= s.last);
  if (!columns || !staff || !system) return undefined;
  // Run on to the next bar's first note when it is on the same line, so the line never jumps at a bar line.
  const next = layout.columns.get(measure + 1);
  const end = next && measure + 1 <= system.last ? next[0].x : staff.x + staff.width - 6;
  const points = [...columns, { start: bar.startTick + bar.ticks, x: end }];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (position >= a.start && position <= b.start) return { x: a.x + ((position - a.start) / (b.start - a.start || 1)) * (b.x - a.x), system };
  }
  return { x: points[0].x, system };
}
