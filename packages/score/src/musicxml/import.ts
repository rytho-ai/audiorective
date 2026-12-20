/**
 * MusicXML (score-partwise) to plain score data. Pure: text in, `{ doc, dropped }` out.
 *
 * Time: every note keeps its measure and its offset in beats inside that measure, from `<duration>` and
 * `<divisions>` (so tuplets are exact). Measure lengths come from the time signature, grown to fit the content, or
 * the content alone for a pickup (`implicit="yes"`, or a first measure numbered 0), which then gets a time signature of its length (1/4 for a one-beat pickup); the longest part decides. Notes then get absolute beats.
 *
 * Everything the model cannot hold is counted in `dropped` (what, where, count) and never silently lost.
 */
import { GM_DRUMS, drumForKey } from "../drums";
import { acceptsGuitarMarks, writtenKey } from "../instruments";
import { emptyMarks, type MarksData, type RangeMark } from "../marks";
import { spell, spellingOf, type Spelling } from "../notation";
import type { MeasureMarks, JumpKind, RepeatMarks } from "../repeats";
import type { Voice } from "../voices";
import { isGuitarMark } from "../technique";
import { approximatedNotes } from "./audit";
import { HOLD_TAG, MusicXmlError, TARGET_TAG, type Dropped, type ImportResult, type ScoreDoc, type ScoreNote, type ScorePart } from "./doc";
import { chooseInstrument } from "./instrument";
import { child, childNumber, childText, childrenNamed, parseXml, XmlError, type XmlElement } from "./xml";

const EPS = 1e-6;
const r9 = (x: number) => Math.round(x * 1e9) / 1e9;
const STEP_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NATURAL_PC = new Set([0, 2, 4, 5, 7, 9, 11]);
const UNIT_BEATS: Record<string, number> = {
  maxima: 32,
  long: 16,
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  "16th": 0.25,
  "32nd": 0.125,
  "64th": 0.0625,
  "128th": 0.03125,
};
const LEVELS: Record<string, string> = {
  pp: "pp",
  p: "p",
  mp: "mp",
  mf: "mf",
  f: "f",
  ff: "ff",
  ppp: "pp",
  pppp: "pp",
  ppppp: "pp",
  pppppp: "pp",
  fff: "ff",
  ffff: "ff",
  fffff: "ff",
  ffffff: "ff",
  sf: "f",
  sfz: "f",
  sffz: "ff",
  fz: "f",
  rf: "f",
  rfz: "f",
  sfp: "f",
  sfpp: "f",
  fp: "f",
  pf: "mp",
  n: "pp",
};
/** Names counted as lost wherever they appear in a part. */
const GENERIC_DROPS: Record<string, string> = {
  stem: "stem direction",
  beam: "beaming",
  notehead: "notehead shape",
  "notehead-text": "notehead text",
  "figured-bass": "figured bass",
  frame: "harmony frame",
  print: "page and system layout",
  arpeggiate: "arpeggio",
  "non-arpeggiate": "arpeggio",
  tremolo: "tremolo",
  "octave-shift": "octave shift",
  rehearsal: "rehearsal mark",
  "measure-style": "measure style (multi-rest, slashes)",
  "accordion-registration": "accordion registration",
  "other-direction": "other direction",
  grouping: "grouping",
  "part-symbol": "part symbol",
  "instrument-change": "instrument change",
};
const KNOWN_MEASURE = new Set([
  "attributes",
  "note",
  "backup",
  "forward",
  "direction",
  "barline",
  "sound",
  "print",
  "harmony",
  "figured-bass",
  "grouping",
  "link",
  "bookmark",
]);
const KNOWN_NOTE = new Set([
  "grace",
  "chord",
  "cue",
  "pitch",
  "unpitched",
  "rest",
  "duration",
  "tie",
  "instrument",
  "footnote",
  "level",
  "voice",
  "type",
  "dot",
  "accidental",
  "time-modification",
  "stem",
  "notehead",
  "notehead-text",
  "staff",
  "beam",
  "notations",
  "lyric",
  "play",
  "listen",
]);
const KNOWN_ATTRIBUTES = new Set([
  "footnote",
  "level",
  "divisions",
  "key",
  "time",
  "staves",
  "part-symbol",
  "instruments",
  "clef",
  "staff-details",
  "transpose",
  "for-part",
  "directive",
  "measure-style",
]);
const ARTICULATIONS = new Set(["staccato", "tenuto", "accent"]);

type Rec = Record<string, unknown>;
type LyricLine = { text: string; syllabic?: "single" | "begin" | "middle" | "end" } | null;
type Raw = {
  m: number;
  /** Beats from the start of its measure. */
  off: number;
  dur: number;
  written: number;
  pitch: number;
  vel: number;
  staff: number;
  voice: string;
  marks: Record<string, Rec>;
  lyrics: { text: string; verse?: number; syllabic?: "single" | "begin" | "middle" | "end" }[];
  fret?: { string: number; fret: number };
  /** The letter (0 = C) and alteration the file wrote the note with. */
  name?: { letter: number; alter: number };
  alias?: Raw;
  /** An unpitched note: `pitch` is the MIDI key of a kit piece. */
  drum?: true;
  abs: number;
  order: number;
};
type Dir =
  | { kind: "next"; mark: string; data: Rec; m: number; off: number; staff?: number }
  | { kind: "wedge"; type: string; number: string; m: number; off: number; staff?: number }
  | { kind: "pm"; type: "start" | "stop"; m: number; off: number }
  | { kind: "pedal"; type: string; m: number; off: number; staff?: number }
  | { kind: "span"; mark: "rit" | "accel"; type: "start" | "stop"; m: number; off: number; staff?: number; target?: number }
  | { kind: "pmNext"; m: number; off: number };
type RawRange = { mark: string; from: Raw; to: Raw; data: Rec };

type PartBuild = {
  id: string;
  name: string;
  instrumentNames: string[];
  soundIds: string[];
  midiPrograms: number[];
  clefs: Map<number, string>;
  staves: number;
  tabStaves: Set<number>;
  tabStrings: number;
  transpose: number;
  raws: Raw[];
  ranges: RawRange[];
  dirs: Dir[];
  pmDashes: Set<string>;
  /** Open dashed lines that carry tempo words, by number: the mark they make. */
  tempoDashes: Map<string, "rit" | "accel">;
  tabNotes: { m: number; off: number; written: number; fret: { string: number; fret: number } }[];
  unpitched: number;
  /** The MIDI key each `<midi-instrument>` of the part plays (`<midi-unpitched>` counts from 1), by instrument id. */
  unpitchedKeys: Map<string, number>;
  content: number[];
  implicit: boolean[];
  /** The `number` of each measure as written ("4", "4a"). */
  numbers: string[];
  measures: number;
};

/** Read MusicXML (score-partwise, uncompressed) into a `ScoreDoc`. What the model cannot hold is counted in `dropped`. Throws a `MusicXmlError` for text that is not MusicXML this reader accepts. */
export function importMusicXml(text: string): ImportResult {
  if (typeof text !== "string" || !text.trim()) throw new MusicXmlError("Empty input: expected a MusicXML document.");
  if (text.startsWith("PK")) throw new MusicXmlError("This looks like a compressed .mxl archive; unzip it and pass the XML inside.");
  let root: XmlElement;
  try {
    root = parseXml(text);
  } catch (e) {
    if (e instanceof XmlError) throw new MusicXmlError(`Not valid XML: ${e.message}`);
    throw e;
  }
  if (root.name === "score-timewise") throw new MusicXmlError("score-timewise MusicXML is not supported; only score-partwise is read.");
  if (root.name !== "score-partwise") throw new MusicXmlError(`Not MusicXML: the root element is <${root.name}>, expected <score-partwise>.`);

  const dropped = new Map<string, Dropped>();
  const drop = (what: string, where: string, count = 1) => {
    const k = `${what}\u0000${where}`;
    const d = dropped.get(k);
    if (d) d.count += count;
    else dropped.set(k, { what, where, count });
  };

  // ---- score level
  const title = childText(child(root, "work"), "work-title") || childText(root, "movement-title") || "";
  if (child(root, "defaults")) drop("page layout, scaling and fonts", "score");
  const credits = childrenNamed(root, "credit").length;
  if (credits) drop("credit text", "score", credits);
  const identification = child(root, "identification");
  // Miscellaneous fields are app metadata, handed back in `doc.metadata`; the rest of the identification is not kept.
  if (identification?.children.some((c) => c.name !== "miscellaneous")) drop("identification (composer, encoding)", "score");
  const metadata: Record<string, string> = {};
  for (const field of childrenNamed(child(identification, "miscellaneous"), "miscellaneous-field")) {
    const name = field.attrs.name?.trim();
    if (name) metadata[name] = (field.text ?? "").trim();
  }
  const partList = child(root, "part-list");
  const groups = partList?.children.filter((c) => c.name === "part-group" && c.attrs.type === "start").length ?? 0;
  if (groups) drop("part group (brackets)", "score", groups);
  const scoreParts = new Map<string, XmlElement>();
  for (const sp of childrenNamed(partList, "score-part")) if (sp.attrs.id) scoreParts.set(sp.attrs.id, sp);

  // ---- parts
  const tempos = new Map<string, { m: number; off: number; bpm: number }>();
  const times = new Map<number, { numerator: number; denominator: number }>();
  const repeats: Record<number, MeasureMarks> = {};
  const marksOf = (m: number): MeasureMarks => (repeats[m] ??= {});
  let firstKey: { fifths: number; mode?: string; transpose: number } | undefined;
  const parts: PartBuild[] = [];

  for (const partEl of childrenNamed(root, "part")) {
    const id = partEl.attrs.id ?? `P${parts.length + 1}`;
    const where = `part ${id}`;
    const sp = scoreParts.get(id);
    const p: PartBuild = {
      id,
      name: childText(sp, "part-name") || childText(sp, "part-abbreviation") || id,
      instrumentNames: childrenNamed(sp, "score-instrument")
        .map((s) => childText(s, "instrument-name") ?? "")
        .filter(Boolean),
      soundIds: childrenNamed(sp, "score-instrument")
        .map((s) => childText(s, "instrument-sound") ?? "")
        .filter(Boolean),
      midiPrograms: childrenNamed(sp, "midi-instrument")
        .map((s) => childNumber(s, "midi-program"))
        .filter((x): x is number => x !== undefined),
      clefs: new Map(),
      staves: 1,
      tabStaves: new Set(),
      tabStrings: 0,
      transpose: 0,
      raws: [],
      ranges: [],
      dirs: [],
      pmDashes: new Set(),
      tempoDashes: new Map(),
      tabNotes: [],
      unpitched: 0,
      unpitchedKeys: new Map(
        childrenNamed(sp, "midi-instrument").flatMap((s) => {
          const unpitched = childNumber(s, "midi-unpitched");
          return s.attrs.id && unpitched !== undefined ? [[s.attrs.id, unpitched - 1] as const] : [];
        }),
      ),
      content: [],
      implicit: [],
      numbers: [],
      measures: 0,
    };
    parts.push(p);
    readPart(partEl, p, where);
  }
  if (!parts.length) throw new MusicXmlError("The document has no <part>.");

  function readPart(partEl: XmlElement, p: PartBuild, where: string) {
    // generic losses anywhere in the part; a drum part's noteheads and stems are drawn again from the drum map, so they are not lost
    const hasUnpitched = (el: XmlElement): boolean => el.children.some((c) => c.name === "unpitched" || hasUnpitched(c));
    const redrawn = hasUnpitched(partEl) ? new Set(["stem", "notehead"]) : new Set<string>();
    const walk = (el: XmlElement) => {
      for (const c of el.children) {
        const ours = c.name === "other-direction" && c.text.trim().startsWith(TARGET_TAG);
        if (GENERIC_DROPS[c.name] && !redrawn.has(c.name) && !ours) drop(GENERIC_DROPS[c.name], where);
        if (c.name !== "print") walk(c);
      }
    };
    walk(partEl);

    let divisions = 1;
    let cursor = 0; // divisions
    let keyFifths: number | undefined;
    let order = 0;
    let prevStart = 0;
    let prevDur = 0;
    const openTies = new Map<string, Raw>();
    const openSlurs = new Map<string, Raw>();
    let openEnding: { m: number; passes: number[] } | undefined;
    const clefSeen = new Set<number>();
    const bar = (div: number) => r9(div / divisions);

    const measureTotal = partEl.children.filter((e) => e.name === "measure").length;
    partEl.children
      .filter((e) => e.name === "measure")
      .forEach((meas, m) => {
        p.measures = m + 1;
        cursor = 0;
        let contentBeats = 0;
        // Jump marks and targets found in this measure, with where in it they sit; placed once the measure's length is known.
        const found: { off: number; marks: MeasureMarks }[] = [];
        const at = (off: number): MeasureMarks => {
          const marks: MeasureMarks = {};
          found.push({ off, marks });
          return marks;
        };
        const track = () => {
          contentBeats = Math.max(contentBeats, r9(cursor / divisions));
        };
        // A first measure numbered 0 is a pickup even when the file does not say implicit="yes" (Finale writes it so).
        p.numbers[m] = meas.attrs.number ?? "";
        p.implicit[m] = meas.attrs.implicit === "yes" || (m === 0 && meas.attrs.number === "0");
        for (const el of meas.children) {
          if (!KNOWN_MEASURE.has(el.name)) drop(`unknown element ${el.name}`, where);
          switch (el.name) {
            case "attributes": {
              for (const c of el.children) if (!KNOWN_ATTRIBUTES.has(c.name)) drop(`unknown element ${c.name}`, where);
              const d = childNumber(el, "divisions");
              if (d && d > 0) {
                if (d !== divisions) cursor = Math.round((cursor / divisions) * d);
                divisions = d;
              }
              const stv = childNumber(el, "staves");
              if (stv) p.staves = Math.max(p.staves, stv);
              const tr = child(el, "transpose");
              if (tr) p.transpose = -((childNumber(tr, "chromatic") ?? 0) + 12 * (childNumber(tr, "octave-change") ?? 0));
              for (const sd of childrenNamed(el, "staff-details")) {
                const tuning = childrenNamed(sd, "staff-tuning").length;
                if (tuning) {
                  p.tabStaves.add(Number(sd.attrs.number ?? 1));
                  p.tabStrings = Math.max(p.tabStrings, tuning);
                }
              }
              for (const clef of childrenNamed(el, "clef")) {
                const staff = Number(clef.attrs.number ?? 1);
                const sign = childText(clef, "sign") ?? "G";
                if (sign === "TAB") {
                  p.tabStaves.add(staff);
                  if (!p.tabStrings) p.tabStrings = 6;
                }
                if (!clefSeen.has(staff)) {
                  clefSeen.add(staff);
                  p.clefs.set(staff, sign);
                } else if (m > 0 || el.pos > 0) drop("mid-piece clef change", where);
              }
              const key = child(el, "key");
              if (key) {
                const fifths = childNumber(key, "fifths") ?? 0;
                const mode = childText(key, "mode");
                if (keyFifths !== undefined && fifths !== keyFifths) drop("mid-piece key change", where);
                if (keyFifths === undefined) {
                  keyFifths = fifths;
                  if (!firstKey) firstKey = { fifths, mode, transpose: p.transpose };
                }
                keyFifths = fifths;
              }
              const time = child(el, "time");
              if (time) {
                const beats = childrenNamed(time, "beats")
                  .flatMap((b) => b.text.split("+"))
                  .map((s) => Number(s.trim()));
                const type = childNumber(time, "beat-type");
                const num = beats.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
                if (num > 0 && type && type > 0) {
                  const prev = times.get(m);
                  if (!prev) times.set(m, { numerator: num, denominator: type });
                } else drop("unreadable time signature", where);
              }
              break;
            }
            case "backup":
              cursor -= childNumber(el, "duration") ?? 0;
              if (cursor < 0) cursor = 0;
              break;
            case "forward":
              cursor += childNumber(el, "duration") ?? 0;
              track();
              break;
            case "note": {
              for (const c of el.children) if (!KNOWN_NOTE.has(c.name)) drop(`unknown element ${c.name}`, where);
              const grace = !!child(el, "grace");
              const cue = !!child(el, "cue");
              const isChord = !!child(el, "chord");
              const rest = !!child(el, "rest");
              const pitchEl = child(el, "pitch");
              let dur = childNumber(el, "duration");
              if (grace) {
                drop("grace note", where);
                break;
              }
              if (dur === undefined) {
                const unit = UNIT_BEATS[childText(el, "type") ?? ""];
                const dots = childrenNamed(el, "dot").length;
                const tm = child(el, "time-modification");
                const factor = tm ? (childNumber(tm, "normal-notes") ?? 1) / (childNumber(tm, "actual-notes") ?? 1) : 1;
                dur = unit === undefined ? 0 : unit * (2 - 0.5 ** dots) * factor * divisions;
              }
              const startDiv = isChord ? prevStart : cursor;
              const durDiv = isChord ? prevDur : dur;
              if (!isChord) {
                prevStart = cursor;
                prevDur = dur;
                cursor += dur;
                track();
              }
              if (rest) break;
              if (cue) {
                drop("cue note", where);
                break;
              }
              const unpitchedEl = child(el, "unpitched");
              let drumKey: number | undefined;
              if (unpitchedEl) {
                p.unpitched++;
                drumKey = unpitchedKey(el, unpitchedEl, p);
                if (drumKey === undefined) {
                  drop("unpitched note not in the drum map", where);
                  break;
                }
              } else if (!pitchEl) break;
              const step = (pitchEl && childText(pitchEl, "step")) || "C";
              const alterRaw = (pitchEl && childNumber(pitchEl, "alter")) || 0;
              const alter = Math.round(alterRaw);
              if (alter !== alterRaw) drop("microtonal alteration", where);
              const octave = (pitchEl && childNumber(pitchEl, "octave")) ?? 4;
              const written = drumKey ?? (octave + 1) * 12 + (STEP_PC[step] ?? 0) + alter;
              const staff = childNumber(el, "staff") ?? 1;
              const voice = childText(el, "voice") ?? "1";
              const dynAttr = el.attrs.dynamics ? Number(el.attrs.dynamics) : NaN;
              const raw: Raw = {
                m,
                off: bar(startDiv),
                dur: bar(durDiv),
                written,
                pitch: drumKey ?? written - p.transpose,
                vel: Number.isFinite(dynAttr) ? Math.min(1, Math.max(0.01, r9((dynAttr / 100) * (90 / 127)))) : 0.8,
                staff,
                voice,
                marks: {},
                lyrics: [],
                ...(drumKey !== undefined ? { drum: true as const } : {}),
                abs: 0,
                order: order++,
              };
              if (drumKey === undefined && step in STEP_PC) raw.name = { letter: Object.keys(STEP_PC).indexOf(step), alter };
              const notations = childrenNamed(el, "notations");
              const fret = readNotations(notations, raw, p, where, openSlurs, drop);
              // tab staff duplicating a five-line staff: keep only its string and fret
              const hasPlain = p.staves > p.tabStaves.size;
              if (p.tabStaves.has(staff) && hasPlain) {
                const tieStop = childrenNamed(el, "tie").some((t) => t.attrs.type === "stop");
                if (fret && !tieStop) p.tabNotes.push({ m, off: raw.off, written, fret });
                break;
              }
              if (fret) raw.fret = fret;
              for (const ly of childrenNamed(el, "lyric")) {
                let t = "";
                for (const part of ly.children) {
                  if (part.name === "text") t += part.text;
                  else if (part.name === "elision") t += part.text.trim() && part.text.trim() !== "_" ? part.text : " ";
                }
                t = t.trim();
                if (!t) continue;
                const digits = /\d+/.exec(ly.attrs.number ?? ly.attrs.name ?? "");
                const syl = childText(ly, "syllabic");
                raw.lyrics.push({
                  text: t,
                  ...(digits ? { verse: Number(digits[0]) } : {}),
                  ...(syl === "single" || syl === "begin" || syl === "middle" || syl === "end" ? { syllabic: syl } : {}),
                });
              }
              // ties merge into one note
              const types = childrenNamed(el, "tie").map((t) => t.attrs.type);
              if (!types.length) for (const t of childrenNamed(child(el, "notations"), "tied")) types.push(t.attrs.type);
              const tieKey = `${staff}|${voice}|${raw.pitch}`;
              const stop = types.includes("stop");
              const start = types.includes("start");
              const head = stop ? openTies.get(tieKey) : undefined;
              if (head) {
                head.dur = r9(head.dur + raw.dur);
                raw.alias = head;
                if (!start) openTies.delete(tieKey);
                const own = Object.keys(raw.marks).length;
                if (own) drop("mark on a tied continuation note", where, own);
              } else if (start) openTies.set(tieKey, raw);
              p.raws.push(raw);
              break;
            }
            case "direction":
              readDirection(el, m, bar(cursor), bar(childNumber(el, "offset") ?? 0), p, where, tempos, at, drop);
              break;
            case "harmony": {
              const symbol = harmonySymbol(el);
              if (symbol === undefined) drop("chord symbol", where);
              else
                p.dirs.push({
                  kind: "next",
                  mark: CHORD_MARK,
                  data: { symbol: symbol.slice(0, CHORD_MAX) },
                  m,
                  off: Math.max(0, r9(bar(cursor) + bar(childNumber(el, "offset") ?? 0))),
                  staff: childNumber(el, "staff"),
                });
              if (symbol !== undefined && symbol.length > CHORD_MAX) drop(`chord symbol longer than ${CHORD_MAX} characters (cut)`, where);
              break;
            }
            case "sound":
              applySound(el, "", false, m, bar(cursor), where, tempos, at, drop);
              break;
            case "barline": {
              const loc = el.attrs.location ?? "right";
              const rep = child(el, "repeat");
              if (rep) {
                if (rep.attrs.direction === "forward") marksOf(loc === "right" ? m + 1 : m).startRepeat = true;
                else if (rep.attrs.direction === "backward") {
                  const at = loc === "left" ? Math.max(0, m - 1) : m;
                  const times = rep.attrs.times ? Number(rep.attrs.times) : undefined;
                  marksOf(at).endRepeat = times && times > 0 ? { times } : {};
                }
              }
              const ending = child(el, "ending");
              if (ending) {
                const type = ending.attrs.type;
                const passes = (ending.attrs.number ?? "1")
                  .split(/[,\s]+/)
                  .map((s) => parseInt(s, 10))
                  .filter((x) => Number.isInteger(x) && x > 0);
                if (type === "start") {
                  if (openEnding) closeEnding(openEnding, m, p, where, marksOf, drop, true);
                  openEnding = { m, passes: passes.length ? passes : [1] };
                } else if ((type === "stop" || type === "discontinue") && openEnding) {
                  closeEnding(openEnding, m + 1, p, where, marksOf, drop, false);
                  openEnding = undefined;
                }
              }
              break;
            }
            default:
              break;
          }
        }
        p.content[m] = contentBeats;
        placeMarks(found, contentBeats, m, measureTotal, marksOf, (what) => drop(what, where));
      });
    if (openEnding) closeEnding(openEnding, p.measures, p, where, marksOf, drop, true);
    if (openSlurs.size) drop("slur without an end", where, openSlurs.size);
  }

  // ---- measure grid
  // A bar split in two ("4" and "4a", each shorter than the meter) keeps its two short measures, so what follows is not moved.
  for (const p of parts)
    for (let m = 1; m < p.measures; m++) {
      const split = /^(\d+)[a-z]$/i.exec(p.numbers[m]);
      if (split && p.numbers[m - 1] === split[1]) p.implicit[m] = p.implicit[m - 1] = true;
    }
  const measureCount = Math.max(...parts.map((p) => p.measures));
  const length: number[] = [];
  let beatsNow = 4;
  for (let m = 0; m < measureCount; m++) {
    let pickup = false;
    let content = 0;
    const sig = times.get(m);
    if (sig) beatsNow = (sig.numerator * 4) / sig.denominator;
    const nominal = beatsNow;
    for (const p of parts) {
      if (m >= p.measures) continue;
      pickup ||= p.implicit[m];
      content = Math.max(content, p.content[m]);
    }
    length[m] = r9(pickup && content > 0 ? content : Math.max(nominal, content));
  }
  const mStart: number[] = [];
  let acc = 0;
  for (let m = 0; m < measureCount; m++) {
    mStart[m] = acc;
    acc = r9(acc + length[m]);
  }
  const absOf = (m: number, off: number) => r9((mStart[m] ?? acc) + off);

  // ---- tempo
  const tempoList = [...tempos.values()].sort((a, b) => a.m - b.m || a.off - b.off);
  const tempo = tempoList[0]?.bpm ?? 120;
  const tempoChanges = tempoList.slice(1).map((t) => ({ measure: t.m, offset: t.off, bpm: t.bpm }));

  // ---- time signatures
  // A pickup (a first or "implicit" measure shorter than the meter) is written as a bar of its own length, such as 1/4, so
  // that the bar lines of the score fall where the file puts them.
  const timeSignatures: ScoreDoc["timeSignatures"] = [];
  let nominalSig: { numerator: number; denominator: number } = { numerator: 4, denominator: 4 };
  for (let m = 0; m < measureCount; m++) {
    const t = times.get(m);
    if (t) nominalSig = t;
    const nominal = (nominalSig.numerator * 4) / nominalSig.denominator;
    let sig = nominalSig;
    if (length[m] < nominal - 1e-6 && parts.some((p) => p.implicit[m])) {
      const own = [4, 8, 16]
        .map((denominator) => ({ numerator: (length[m] * denominator) / 4, denominator }))
        .find((x) => Math.abs(x.numerator - Math.round(x.numerator)) < 1e-6 && x.numerator >= 1);
      if (own) sig = { numerator: Math.round(own.numerator), denominator: own.denominator };
    }
    const last = timeSignatures[timeSignatures.length - 1];
    if (!last || last.numerator !== sig.numerator || last.denominator !== sig.denominator) timeSignatures.push({ measure: m, ...sig });
  }
  if (!timeSignatures.length || timeSignatures[0].measure !== 0) timeSignatures.unshift({ measure: 0, numerator: 4, denominator: 4 });

  // ---- key (concert pitch)
  const concertFifths = firstKey ? normKey(firstKey.fifths - keyShift(firstKey.transpose)) : 0;
  const key: ScoreDoc["key"] = { fifths: concertFifths, ...(firstKey?.mode ? { mode: firstKey.mode } : {}) };

  // ---- parts to notes and marks
  const outParts: ScorePart[] = [];
  const spelling: Record<string, Spelling> = {};
  const voices: Record<string, Voice> = {};
  const frets: ScoreDoc["frets"] = {};
  const noteMarks: Record<string, Record<string, Rec>> = {};
  const ranges: RangeMark[] = [];
  const lyricLines: Record<string, LyricLine[]> = {};

  for (const p of parts) {
    const where = `part ${p.id}`;
    const plainStaves = Math.max(1, p.staves - p.tabStaves.size);
    // A part of unpitched notes is a drum part, the notes already mapped to MIDI keys of the drum map; a percussion part of pitched notes is dropped.
    const drumRaws = p.raws.filter((r) => r.drum);
    const pitchedRaws = p.raws.filter((r) => !r.drum);
    const percussion = [...p.clefs.values()].includes("percussion") || (p.unpitched > 0 && !pitchedRaws.length);
    if (percussion && !drumRaws.length && pitchedRaws.length) {
      drop("percussion part", where);
      continue;
    }
    if (percussion && pitchedRaws.length) drop("pitched note in a percussion part", where, pitchedRaws.length);
    if (!percussion && drumRaws.length) drop("unpitched note in a pitched part", where, drumRaws.length);
    p.raws = percussion ? drumRaws : pitchedRaws;
    for (const r of p.raws) r.abs = absOf(r.m, r.off);

    // frets from the tab staff
    if (p.tabNotes.length) {
      const index = new Map<string, Raw[]>();
      for (const r of p.raws) {
        if (r.alias) continue;
        const k = `${r.m}|${Math.round(r.off * 1e6)}|${r.written}`;
        index.set(k, [...(index.get(k) ?? []), r]);
      }
      for (const t of p.tabNotes) {
        const hit = index.get(`${t.m}|${Math.round(t.off * 1e6)}|${t.written}`)?.find((r) => !r.fret);
        if (hit) hit.fret = t.fret;
        else drop("tab note without a matching staff note", where);
      }
    }

    const live = p.raws.filter((r) => !r.alias);
    // identical simultaneous unisons collapse into one note
    const seen = new Map<string, Raw>();
    for (const r of live.slice().sort((a, b) => a.order - b.order)) {
      const k = `${r.pitch}|${Math.round(r.abs * 1e6)}`;
      const keep = seen.get(k);
      if (keep) {
        keep.dur = Math.max(keep.dur, r.dur);
        r.alias = keep;
        drop("doubled unison note merged", where);
        const own = Object.keys(r.marks).length;
        if (own) drop("mark on a merged unison note", where, own);
      } else seen.set(k, r);
    }
    const notes = p.raws.filter((r) => !r.alias).sort((a, b) => a.abs - b.abs || b.pitch - a.pitch || a.order - b.order);
    const pi = outParts.length;
    const keys = new Map<Raw, string>();
    notes.forEach((r, i) => keys.set(r, `p${pi}n${i}`));
    const head = (r: Raw): Raw => {
      let x = r;
      while (x.alias) x = x.alias;
      return x;
    };

    // Voices: a staff the file writes in two or more voices keeps them. Voices are ranked by their number within the staff; the third and
    // later ones are folded into whichever of the first two lies nearer in pitch (their mean), since a staff holds two.
    if (!percussion) {
      const byStaff = new Map<number, Map<string, Raw[]>>();
      for (const r of notes) {
        const staff = byStaff.get(r.staff) ?? byStaff.set(r.staff, new Map()).get(r.staff)!;
        (staff.get(r.voice) ?? staff.set(r.voice, []).get(r.voice)!).push(r);
      }
      for (const voicesOfStaff of byStaff.values()) {
        if (voicesOfStaff.size < 2) continue;
        const ranked = [...voicesOfStaff.keys()].sort((a, b) => (Number(a) || 0) - (Number(b) || 0) || a.localeCompare(b));
        const mean = (list: Raw[]) => list.reduce((x, r) => x + r.pitch, 0) / list.length;
        const [first, second] = ranked;
        ranked.forEach((id, rank) => {
          const list = voicesOfStaff.get(id)!;
          const voice: Voice =
            rank === 0
              ? 1
              : rank === 1
                ? 2
                : Math.abs(mean(list) - mean(voicesOfStaff.get(second)!)) < Math.abs(mean(list) - mean(voicesOfStaff.get(first)!))
                  ? 2
                  : 1;
          for (const r of list) voices[keys.get(r)!] = voice;
        });
      }
    }

    const wkey = writtenKey(concertFifths, p.transpose);
    for (const r of notes) {
      const k = keys.get(r)!;
      if (r.name) {
        // Only a name that differs from what the key would give is stored; a black key keeps the short "sharp" / "flat" form.
        const auto = spell(r.written, undefined, wkey);
        if (auto.letter !== r.name.letter || auto.alter !== r.name.alter) {
          const black = !NATURAL_PC.has(((r.written % 12) + 12) % 12);
          const choice =
            black && Math.abs(r.name.alter) === 1 ? (r.name.alter > 0 ? "sharp" : "flat") : spellingOf(r.written, r.name.letter, r.name.alter);
          if (choice) spelling[k] = choice;
        }
      }
      if (r.fret) frets[k] = r.fret;
      if (Object.keys(r.marks).length) noteMarks[k] = { ...r.marks };
    }
    // lyrics, also from tied continuations: one `lyric` mark per note holding every verse (index 0 = verse 1)
    for (const r of p.raws) {
      if (!r.lyrics.length) continue;
      const k = keys.get(head(r));
      if (!k) continue;
      for (const ly of r.lyrics) {
        const index = (ly.verse ?? 1) - 1;
        const lines = (lyricLines[k] ??= []);
        if (lines[index]) {
          drop(head(r) === r ? "lyric verse written twice" : "lyric on a tied continuation note", where);
          continue;
        }
        while (lines.length < index) lines.push(null);
        lines[index] = { text: ly.text, ...(ly.syllabic ? { syllabic: ly.syllabic } : {}) };
      }
    }
    // slurs
    for (const rg of p.ranges) {
      const from = head(rg.from);
      const to = head(rg.to);
      if (from === to) {
        drop("slur within one note", where);
        continue;
      }
      const a = keys.get(from);
      const b = keys.get(to);
      if (a && b) ranges.push({ mark: rg.mark, from: a, to: b, data: rg.data });
    }
    // dynamics, hairpins, palm mute spans
    const sorted = notes.slice();
    const pool = (staff?: number) => {
      const own = staff !== undefined ? sorted.filter((r) => r.staff === staff) : [];
      return own.length ? own : sorted;
    };
    const nextAtOrAfter = (abs: number, staff?: number) => pool(staff).find((r) => r.abs >= abs - EPS);
    const open = new Map<string, { type: string; abs: number; staff?: number }>();
    let pm: number | undefined;
    let pedalOpen: { abs: number; staff?: number; retakes: number[] } | undefined;
    const spans = new Map<string, { abs: number; staff?: number; target?: number }>();
    const addMark = (r: Raw, id: string, data: Rec) => {
      const k = keys.get(r)!;
      (noteMarks[k] ??= {})[id] = data;
    };
    for (const ev of p.dirs) {
      const abs = Math.max(0, absOf(ev.m, ev.off));
      if (ev.kind === "next") {
        const r = nextAtOrAfter(abs, ev.staff);
        if (r) addMark(r, ev.mark, ev.data);
        else drop(`${ev.mark} with no following note`, where);
      } else if (ev.kind === "wedge") {
        if (ev.type === "crescendo" || ev.type === "diminuendo") open.set(ev.number, { type: ev.type, abs, staff: ev.staff });
        else if (ev.type === "stop") {
          const w = open.get(ev.number);
          if (!w) {
            drop("hairpin end without a start", where);
            continue;
          }
          open.delete(ev.number);
          const list = pool(w.staff);
          const from = list.find((r) => r.abs >= w.abs - EPS);
          const lastStart = Math.max(-1, ...list.filter((r) => r.abs <= abs + EPS).map((r) => r.abs));
          const to = list.find((r) => r.abs === lastStart);
          if (from && to && to.abs >= from.abs - EPS) {
            ranges.push({ mark: "hairpin", from: keys.get(from)!, to: keys.get(to)!, data: { direction: w.type } });
          } else drop("hairpin with no notes under it", where);
        }
      } else if (ev.kind === "pedal") {
        if (ev.type === "stop") {
          if (!pedalOpen) {
            drop("pedal end without a start", where);
            continue;
          }
          const list = pool(pedalOpen.staff);
          const from = list.find((r) => r.abs >= pedalOpen!.abs - EPS);
          const lastStart = Math.max(-1, ...list.filter((r) => r.abs < abs - EPS).map((r) => r.abs));
          const to = list.find((r) => r.abs === lastStart);
          if (from && to && to.abs >= from.abs - EPS)
            ranges.push({
              mark: "pedal",
              from: keys.get(from)!,
              to: keys.get(to)!,
              data: pedalOpen.retakes.length ? { retakes: pedalOpen.retakes.map((x) => Math.round((x - from.abs) * 1e6) / 1e6) } : {},
            });
          else drop("pedal with no notes under it", where);
          pedalOpen = undefined;
        } else if (ev.type === "change" && pedalOpen) pedalOpen.retakes.push(abs);
        else pedalOpen = { abs, staff: ev.staff, retakes: [] };
      } else if (ev.kind === "span") {
        if (ev.type === "start") spans.set(ev.mark, { abs, staff: ev.staff, target: ev.target });
        else {
          const w = spans.get(ev.mark);
          if (!w) continue;
          spans.delete(ev.mark);
          const list = pool(w.staff);
          const from = list.find((r) => r.abs >= w.abs - EPS);
          const lastStart = Math.max(-1, ...list.filter((r) => r.abs < abs - EPS).map((r) => r.abs));
          const to = list.find((r) => r.abs === lastStart);
          if (from && to && to.abs >= from.abs - EPS)
            ranges.push({ mark: ev.mark, from: keys.get(from)!, to: keys.get(to)!, data: w.target === undefined ? {} : { target: w.target } });
          else drop(`${ev.mark === "rit" ? "rit." : "accel."} with no notes under it`, where);
        }
      } else if (ev.kind === "pmNext") {
        const r = nextAtOrAfter(abs);
        if (r) addMark(r, "guitar.pm", {});
        else drop("palm mute with no following note", where);
      } else if (ev.type === "start") pm = abs;
      else if (pm !== undefined) {
        for (const r of sorted) if (r.abs >= pm - EPS && r.abs < abs - EPS) addMark(r, "guitar.pm", {});
        pm = undefined;
      }
    }
    if (open.size) drop("hairpin without an end", where, open.size);
    if (pm !== undefined) drop("palm mute span without an end", where);
    if (pedalOpen) drop("pedal without an end", where);
    if (spans.size) drop("rit. or accel. line without an end", where, spans.size);

    // instrument
    const instrument = percussion
      ? ("drums" as const)
      : chooseInstrument({
          name: p.name,
          instrumentNames: p.instrumentNames,
          soundIds: p.soundIds,
          midiPrograms: p.midiPrograms,
          clefs: [...p.clefs.entries()].filter(([s]) => !p.tabStaves.has(s)).map(([, c]) => c),
          staffCount: plainStaves,
          hasTab: p.tabStaves.size > 0,
          tabStrings: p.tabStrings,
          transpose: p.transpose,
        });
    outParts.push({
      id: p.id,
      name: p.name,
      instrument,
      staves: p.staves,
      transpose: p.transpose,
      notes: notes.map((r) => ({ key: keys.get(r)!, pitch: r.pitch, start: r.abs, duration: r.dur, velocity: r.vel }) satisfies ScoreNote),
    });
    // The guitar techniques mean something only on a part with a tab staff: on any other part they are left out and listed.
    if (!acceptsGuitarMarks(instrument))
      for (const r of notes) {
        const key = keys.get(r)!;
        for (const mark of Object.keys(noteMarks[key] ?? {})) {
          if (!isGuitarMark(mark)) continue;
          delete noteMarks[key][mark];
          drop(`guitar technique ${mark.slice("guitar.".length)} on a part without a tab staff`, where);
        }
        if (noteMarks[key] && !Object.keys(noteMarks[key]).length) delete noteMarks[key];
      }
  }

  for (const [k, lines] of Object.entries(lyricLines)) (noteMarks[k] ??= {}).lyric = { lines };

  const marks: MarksData = { ...emptyMarks(), notes: noteMarks, ranges };
  const repeatMarks: RepeatMarks = Object.fromEntries(Object.entries(repeats).filter(([, v]) => Object.keys(v).length));
  const doc: ScoreDoc = {
    title,
    tempo,
    ...(tempoChanges.length ? { tempoChanges } : {}),
    key,
    timeSignatures,
    measureCount,
    parts: outParts,
    marks,
    spelling,
    ...(Object.keys(voices).length ? { voices } : {}),
    frets,
    repeats: repeatMarks,
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
  // Notes keep their true start and length in the doc; the notation cannot write some of them exactly (a quintuplet,
  // a 128th note), and the dialog says how many.
  for (const a of approximatedNotes(doc)) drop(a.what, a.where, a.count);
  const list = [...dropped.values()].sort((a, b) => a.what.localeCompare(b.what) || a.where.localeCompare(b.where));
  return { doc, dropped: list };
}

// ---------------------------------------------------------------- pieces

/** The notehead names a file may use, as the drum map's noteheads. */
const HEAD_OF: Record<string, "x" | "diamond" | "triangle"> = {
  x: "x",
  cross: "x",
  "circle-x": "x",
  diamond: "diamond",
  triangle: "triangle",
  "inverted triangle": "triangle",
};

/**
 * The MIDI key of an unpitched note, or undefined when the drum map has no piece for it. First choice is the note's `<instrument>`, which the
 * part list maps to a key with `<midi-unpitched>` (counted from 1); a file without that is read by where the note sits on the staff, with its
 * notehead to tell pieces that share a position (G on the top space is a hi-hat when its head is an x, a tom when it is round).
 */
function unpitchedKey(note: XmlElement, unpitched: XmlElement, p: PartBuild): number | undefined {
  const ref = child(note, "instrument")?.attrs.id;
  const mapped = ref === undefined ? undefined : p.unpitchedKeys.get(ref);
  if (mapped !== undefined) return mapped >= 0 && mapped <= 127 && drumForKey(mapped) ? mapped : undefined;
  const position = `${(childText(unpitched, "display-step") ?? "").toLowerCase()}/${childText(unpitched, "display-octave") ?? ""}`;
  const head = HEAD_OF[childText(note, "notehead") ?? ""];
  const at = GM_DRUMS.filter((d) => d.position === position);
  return (at.find((d) => d.notehead === (head ?? "normal") && !d.articulation) ?? at.find((d) => d.notehead === (head ?? "normal")))?.keys[0];
}

const keyShift = (transpose: number) => (((transpose * 7) % 12) + 12) % 12;
const normKey = (k: number) => (k > 6 ? k - 12 : k < -6 ? k + 12 : k);

type DropFn = (what: string, where: string, count?: number) => void;

function closeEnding(
  open: { m: number; passes: number[] },
  endExclusive: number,
  _p: PartBuild,
  where: string,
  marksOf: (m: number) => MeasureMarks,
  drop: DropFn,
  unterminated: boolean,
) {
  if (unterminated) drop("ending bracket without a stop", where);
  marksOf(open.m).volta = { passes: open.passes, measures: Math.max(1, endExclusive - open.m) };
}

/** Reads `<notations>` of one note: marks on the note, ranges, fret. Returns string and fret when the note has them. */
function readNotations(
  notations: XmlElement[],
  raw: Raw,
  p: PartBuild,
  where: string,
  openSlurs: Map<string, Raw>,
  drop: DropFn,
): { string: number; fret: number } | undefined {
  let fret: { string: number; fret: number } | undefined;
  const dropWhat = (what: string) => drop(what, where);
  for (const n of notations) {
    for (const c of n.children) {
      switch (c.name) {
        case "slur": {
          const number = c.attrs.number ?? "1";
          if (c.attrs.type === "start") {
            if (openSlurs.has(number)) dropWhat("slur without an end");
            openSlurs.set(number, raw);
          } else if (c.attrs.type === "stop") {
            const from = openSlurs.get(number);
            if (from) {
              p.ranges.push({ mark: "slur", from, to: raw, data: {} });
              openSlurs.delete(number);
            } else dropWhat("slur without a start");
          }
          break;
        }
        case "articulations":
          for (const a of c.children) {
            if (ARTICULATIONS.has(a.name)) raw.marks[a.name] = {};
            else if (a.name === "staccatissimo") {
              raw.marks.staccato = {};
              dropWhat("staccatissimo (kept as staccato)");
            } else dropWhat(`articulation ${a.name}`);
          }
          break;
        case "technical":
          for (const t of c.children) {
            if (t.name === "string" || t.name === "fret") {
              const s = childNumber(c, "string");
              const f = childNumber(c, "fret");
              if (s !== undefined && f !== undefined && s >= 1 && f >= 0) fret = { string: s, fret: f };
            } else if (t.name === "open" && raw.drum) {
              /* an open hi-hat: its MIDI key already says so */
            } else if (t.name === "bend") {
              const alter = Math.abs(childNumber(t, "bend-alter") ?? 1);
              raw.marks["guitar.bend"] = { semitones: alter >= 1.5 ? 2 : 1 };
              if (alter !== 1 && alter !== 2) dropWhat("bend amount rounded to a half or whole tone");
            } else if (t.name === "hammer-on" || t.name === "pull-off") {
              if (t.attrs.type === "start") raw.marks["guitar.legato"] = {};
            } else if (t.name === "other-technical") {
              if (/vibrato/i.test(t.text)) raw.marks["guitar.vibrato"] = {};
              else if (/palm\s*mute|^p\.?m\.?$/i.test(t.text.trim())) raw.marks["guitar.pm"] = {};
              else dropWhat(`technical ${t.text.trim() || "other"}`);
            } else dropWhat(`technical ${t.name}`);
          }
          break;
        case "ornaments": {
          const trill = c.children.some((o) => o.name === "trill-mark");
          for (const o of c.children) {
            if (o.name === "wavy-line" && !trill) {
              if (o.attrs.type === "start") raw.marks["guitar.vibrato"] = {};
            } else if (o.name === "wavy-line") {
              /* the trill line itself is counted with the trill */
            } else dropWhat(`ornament ${o.name}`);
          }
          break;
        }
        case "glissando":
        case "slide":
          if (c.attrs.type === "start") raw.marks["guitar.slide"] = {};
          break;
        case "fermata":
          raw.marks.fermata = {};
          break;
        case "other-notation": {
          const hold = c.text.trim().startsWith(HOLD_TAG) ? Number(c.text.trim().slice(HOLD_TAG.length)) : NaN;
          if (Number.isFinite(hold) && raw.marks.fermata) raw.marks.fermata = { hold };
          else dropWhat("notation other-notation");
          break;
        }
        case "tied":
        case "tuplet":
        case "arpeggiate":
        case "non-arpeggiate":
          break;
        default:
          dropWhat(`notation ${c.name}`);
      }
    }
  }
  return fret;
}

type Tempos = Map<string, { m: number; off: number; bpm: number }>;

/** Beats per quarter of a metronome beat unit, dots included. */
function metronomeBpm(met: XmlElement): number | undefined {
  const unit = UNIT_BEATS[childText(met, "beat-unit") ?? ""];
  const perMinute = parseFloat(childText(met, "per-minute") ?? "");
  if (unit === undefined || !(perMinute > 0)) return undefined;
  const dots = childrenNamed(met, "beat-unit-dot").length;
  return r9(perMinute * unit * (2 - 0.5 ** dots));
}

/** Beats of slack when comparing a position in a measure with its start or its end. */
const SLACK = 1e-6;

/**
 * Where a jump or a target found inside a measure belongs. The repeat model hangs marks on measures and plays the whole
 * measure before a jump, so the position of the mark in the measure decides which measure carries it:
 *
 * - A jump (To Coda, D.C., D.S. and their al Fine / al Coda forms, Fine) written before the first note of measure N
 *   (and not at its end) takes effect before N sounds, so it belongs to the end of measure N-1. A jump after the last
 *   note, or placed there with an offset, or anywhere in the middle, belongs to measure N, which then plays in full. A
 *   start-of-measure jump in measure 1 has no measure before it: it stays on measure 1 and is reported.
 * - A target (Segno, Coda) written at the end of measure N, after its last note, is where measure N+1 starts, so it
 *   belongs to N+1 (to N when N is the last measure). A target at the start or in the middle belongs to N.
 * - A measure with no content has no start and end to tell apart: its marks stay on it.
 *
 * `found` holds the marks of each direction in the measure with their offset from the measure start, in beats.
 */
function placeMarks(
  found: readonly { off: number; marks: MeasureMarks }[],
  content: number,
  m: number,
  total: number,
  marksOf: (m: number) => MeasureMarks,
  report: (what: string) => void,
) {
  const atStart = (off: number) => content > SLACK && off < SLACK;
  const atEnd = (off: number) => content > SLACK && off > content - SLACK;
  for (const { off, marks } of found) {
    const { segno, coda, ...jumps } = marks;
    if (Object.keys(jumps).length) {
      let to = m;
      if (atStart(off)) {
        to = m - 1;
        if (to < 0) {
          to = 0;
          report("jump mark at the start of measure 1 (kept on measure 1)");
        }
      }
      Object.assign(marksOf(to), jumps);
    }
    if (segno || coda) {
      const to = atEnd(off) && m + 1 < total ? m + 1 : m;
      const target = marksOf(to);
      if (segno) target.segno = true;
      if (coda) target.coda = true;
    }
  }
}

const SOUND_HANDLED = new Set(["tempo", "segno", "coda", "tocoda", "dalsegno", "dacapo", "fine"]);

/**
 * A `<sound>` element (a measure child or inside a direction) together with the words of its direction:
 * tempo, signs, Fine, To Coda and the D.C./D.S. jumps. `signCoda` says a `<coda/>` sign sits in the direction.
 */
function applySound(
  sound: XmlElement | undefined,
  words: string,
  signCoda: boolean,
  m: number,
  off: number,
  where: string,
  tempos: Tempos,
  at: (off: number) => MeasureMarks,
  drop: DropFn,
  signSegno = false,
): boolean {
  const a = sound?.attrs ?? {};
  for (const name of Object.keys(a)) if (!SOUND_HANDLED.has(name)) drop(`sound attribute ${name}`, where);
  const w = words;
  const dc = a.dacapo === "yes" || /\bd\.?\s?c\b|da capo/i.test(w);
  const ds = a.dalsegno !== undefined || /\bd\.?\s?s\b|dal segno|del segno/i.test(w);
  const alFine = /al\s+fine/i.test(w);
  const alCoda = /al\s+(coda|[\u2295\u2666\u{1D10C}])/iu.test(w);
  const target = at(off);
  let usedWords = false;
  let toCoda = a.tocoda !== undefined;
  if (dc || ds) {
    const base = ds ? "ds" : "dc";
    target.jump = (base + (alFine ? "AlFine" : alCoda ? "AlCoda" : "")) as JumpKind;
    usedWords = true;
  } else {
    if (a.fine !== undefined || /^\s*fine\s*$/i.test(w)) {
      target.fine = true;
      usedWords = true;
    }
    if (toCoda || /to\s+(coda|[\u2295\u{1D10C}])/iu.test(w)) {
      toCoda = true;
      target.toCoda = true;
      usedWords = true;
    }
  }
  if (a.segno !== undefined || signSegno || /^\s*segno\s*$/i.test(w)) {
    target.segno = true;
    if (/^\s*segno\s*$/i.test(w)) usedWords = true;
  }
  if ((a.coda !== undefined || signCoda || /^\s*coda\s*$/i.test(w)) && !toCoda && !(dc || ds)) {
    target.coda = true;
    if (/^\s*coda\s*$/i.test(w)) usedWords = true;
  }
  const tempo = a.tempo !== undefined ? Number(a.tempo) : NaN;
  if (tempo > 0) tempos.set(`${m}|${off}`, { m, off, bpm: r9(tempo) });
  return usedWords;
}

function readDirection(
  el: XmlElement,
  m: number,
  cursor: number,
  offset: number,
  p: PartBuild,
  where: string,
  tempos: Tempos,
  at: (off: number) => MeasureMarks,
  drop: DropFn,
) {
  const off = Math.max(0, r9(cursor + offset));
  const staff = childNumber(el, "staff");
  const types = childrenNamed(el, "direction-type");
  const words = types
    .flatMap((t) => childrenNamed(t, "words"))
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(" ");
  const sound = child(el, "sound");
  const hasDashesStart = types.some((t) => childrenNamed(t, "dashes").some((d) => d.attrs.type === "start"));
  let signSegno = false;
  let signCoda = false;
  let metBpm: number | undefined;
  const spanTarget = types
    .flatMap((t) => childrenNamed(t, "other-direction"))
    .map((o) => (o.text.trim().startsWith(TARGET_TAG) ? Number(o.text.trim().slice(TARGET_TAG.length)) : NaN))
    .find((x) => Number.isFinite(x));
  for (const t of types) {
    for (const c of t.children) {
      switch (c.name) {
        case "dynamics":
          for (const d of c.children) {
            const level = LEVELS[d.name];
            if (!level) drop(`dynamic ${d.name === "other-dynamics" ? d.text.trim() : d.name}`, where);
            else {
              if (level !== d.name) drop(`dynamic ${d.name} (kept as ${level})`, where);
              p.dirs.push({ kind: "next", mark: "dynamic", data: { level }, m, off, staff });
            }
          }
          break;
        case "wedge":
          if (c.attrs.type !== "continue") p.dirs.push({ kind: "wedge", type: c.attrs.type, number: c.attrs.number ?? "1", m, off, staff });
          break;
        case "pedal":
          if (c.attrs.type === "start" || c.attrs.type === "stop" || c.attrs.type === "change")
            p.dirs.push({ kind: "pedal", type: c.attrs.type, m, off, staff });
          break;
        case "metronome":
          metBpm ??= metronomeBpm(c);
          if (metBpm === undefined) drop("unreadable metronome mark", where);
          break;
        case "segno":
          signSegno = true;
          break;
        case "coda":
          signCoda = true;
          break;
        case "words":
          break;
        case "other-direction":
          break; // a foreign one is counted by the part-wide walk; ours is read above as the target of the dashed line
        case "dashes": {
          const n = c.attrs.number ?? "1";
          const tempoWord = RIT.test(words) ? "rit" : ACCEL.test(words) ? "accel" : undefined;
          if (c.attrs.type === "stop" && p.tempoDashes.has(n)) {
            p.dirs.push({ kind: "span", mark: p.tempoDashes.get(n)!, type: "stop", m, off, staff });
            p.tempoDashes.delete(n);
          } else if (c.attrs.type === "start" && tempoWord) {
            p.tempoDashes.set(n, tempoWord);
            p.dirs.push({ kind: "span", mark: tempoWord, type: "start", m, off, staff, target: spanTarget });
          } else if (c.attrs.type === "stop" && p.pmDashes.has(n)) {
            p.pmDashes.delete(n);
            p.dirs.push({ kind: "pm", type: "stop", m, off });
          } else if (c.attrs.type === "start" && !PM.test(words)) drop("dashed line", where);
          else if (c.attrs.type === "stop") drop("dashed line", where);
          if (c.attrs.type === "start" && PM.test(words)) {
            p.pmDashes.add(n);
            p.dirs.push({ kind: "pm", type: "start", m, off });
          }
          break;
        }
        default:
          if (!GENERIC_DROPS[c.name]) drop(`direction ${c.name}`, where);
      }
    }
  }
  const usedWords = applySound(sound, words, signCoda, m, off, where, tempos, at, drop, signSegno);
  if (metBpm !== undefined && !tempos.has(`${m}|${off}`)) tempos.set(`${m}|${off}`, { m, off, bpm: metBpm });
  if (words && !usedWords) {
    if (el.attrs.id?.startsWith("chord-"))
      p.dirs.push({ kind: "next", mark: CHORD_MARK, data: { symbol: words.slice(0, CHORD_MAX) }, m, off, staff });
    else if (PM.test(words)) {
      if (!hasDashesStart) p.dirs.push({ kind: "pmNext", m, off });
    } else if (/^\s*(vibrato|vib\.?)\s*$/i.test(words)) p.dirs.push({ kind: "next", mark: "guitar.vibrato", data: {}, m, off, staff });
    else if (A_TEMPO.test(words)) p.dirs.push({ kind: "next", mark: "atempo", data: {}, m, off, staff });
    else if ((RIT.test(words) || ACCEL.test(words)) && hasDashesStart) {
      /* the dashed line makes the range: its start and stop are read with the dashes */
    } else drop("text direction", where);
  }
}

const CHORD_MARK = "app.chord";
const CHORD_MAX = 12;
const KIND_SUFFIX: Record<string, string> = {
  major: "",
  minor: "m",
  dominant: "7",
  "major-seventh": "maj7",
  "minor-seventh": "m7",
  diminished: "dim",
  "diminished-seventh": "dim7",
  "half-diminished": "m7b5",
  augmented: "aug",
  "augmented-seventh": "aug7",
  "suspended-fourth": "sus4",
  "suspended-second": "sus2",
  "major-sixth": "6",
  "minor-sixth": "m6",
  "dominant-ninth": "9",
  "major-ninth": "maj9",
  "minor-ninth": "m9",
  "dominant-11th": "11",
  "dominant-13th": "13",
  power: "5",
  "major-minor": "mM7",
  none: "N.C.",
};

/** A `<harmony>` as the symbol the chord mark holds ("Bb/D", "F#m7"); undefined when it has no root. */
function harmonySymbol(el: XmlElement): string | undefined {
  const name = (side: XmlElement | undefined, tag: string) => {
    const step = childText(side, `${tag}-step`);
    if (!step) return undefined;
    const alter = Math.round(childNumber(side, `${tag}-alter`) ?? 0);
    return step + (alter > 0 ? "#".repeat(alter) : alter < 0 ? "b".repeat(-alter) : "");
  };
  const root = name(child(el, "root"), "root");
  if (!root) return undefined;
  const kind = child(el, "kind");
  const suffix = kind?.attrs.text ?? KIND_SUFFIX[kind?.text.trim() ?? ""] ?? kind?.text.trim() ?? "";
  const bass = name(child(el, "bass"), "bass");
  return root + suffix + (bass ? `/${bass}` : "");
}

const RIT = /^\s*(rit\.?|ritard\.?|ritardando)(\s*-+\s*\|?)?\s*$/i;
const ACCEL = /^\s*(accel\.?|accelerando)(\s*-+\s*\|?)?\s*$/i;
const A_TEMPO = /^\s*a\s+tempo\.?\s*$/i;
const PM = /^\s*(p\.?\s?m\.?(\s*-+\s*\|?)?|palm[\s-]*mute\.?)\s*$/i;
