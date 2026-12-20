/**
 * Score data to MusicXML (score-partwise 4.0). Pure: a `ScoreDoc` in, text out.
 *
 * Notes are written the way the app writes them: the layout (`layoutStaff`) decides rests, dotted values, ties,
 * chords and accidentals per measure, and the instrument decides the staves (a piano splits at middle C, a guitar
 * gets a tab staff). The two voices of a staff are the app's (`assignVoices`), written as `<voice>` with a `<backup>` between them;
 * where notes of one voice still overlap in time (legato, three lines at once), the layout would cut the earlier one, so
 * the overlapping notes go to a further voice of the same staff and keep their length.
 *
 * Time: the score's own tick is 1/48 of a quarter note. `<divisions>` of a part is the coarsest fraction of it that
 * keeps every written start and value whole: 12 for a part of sixteenths and triplets, 24 or 48 when a 32nd or 64th note is
 * written, so every value, a triplet included, is a whole number of divisions. Pitches are written at written pitch; the part's `<transpose>` brings them back.
 *
 * What the model does not hold is not written (the key is one signature, there are no
 * measure lengths other than the time signatures'), and what it holds but this file format has no place for is
 * counted in `skipped`.
 */
import { UNKNOWN_POSITION, drumForKey, layoutDrumStaff, type DrumEvent, type DrumKey } from "../drums";
import { finger, isKit, isTab, writtenKey, type Clef, type Fret, type StaffSpec } from "../instruments";
import type { MarksData } from "../marks";
import { TICKS_PER_BEAT, type Measure } from "../meter";
import { layoutStaff, type WrittenKey } from "../notation";
import type { MeasureMarks, RepeatMarks } from "../repeats";
import { approximations, beatIn, layoutVoices, measureMapOf, plainStaves, whereIs, type Event, type Layout } from "./audit";
import { HOLD_TAG, TARGET_TAG, type Dropped, type ScoreDoc, type ScoreNote, type ScorePart } from "./doc";
import { MXML_INSTRUMENT } from "./instrument";

export { splitVoices } from "./audit";
export type { EventTuplet } from "./audit";

/** The most divisions per quarter note a part is written with: the score's tick, so no written value needs a fraction. */
export const DIVISIONS = TICKS_PER_BEAT;

export type ExportOptions = {
  /**
   * String and fret on a tab staff. "auto" (default) writes the doc's choices and picks the rest the way the app does;
   * "explicit" writes only the choices the doc holds, so an import of the result gets back the same `frets`.
   */
  fingering?: "auto" | "explicit";
  /** Replaces `layoutStaff`; for tests that need to feed the exporter written events of their own. */
  layout?: Layout;
};

export type ExportResult = { xml: string; skipped: Dropped[] };

const beatsText = (x: number): string => String(Math.round(x * 1e4) / 1e4);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const MAX_NUMBER = 16;

// ---------------------------------------------------------------- xml text

// oxlint-disable-next-line no-control-regex -- the point is to strip control characters
const BAD_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (s: string): string => s.replace(BAD_CHARS, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string): string => esc(s).replace(/"/g, "&quot;");
const num = (x: number): string => String(Math.round(x * 1e6) / 1e6);
const el = (name: string, content = "", attrs: Record<string, string | number | undefined> = {}): string => {
  const a = Object.entries(attrs)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k}="${attr(String(v))}"`)
    .join("");
  return content === "" ? `<${name}${a}/>` : `<${name}${a}>${content}</${name}>`;
};

// ---------------------------------------------------------------- chord symbols

const KINDS: readonly (readonly [kind: string, suffixes: readonly string[]])[] = [
  ["major", ["", "maj", "M"]],
  ["minor", ["m", "min", "-"]],
  ["dominant", ["7"]],
  ["major-seventh", ["maj7", "M7", "ma7", "Δ", "Δ7"]],
  ["minor-seventh", ["m7", "min7", "-7"]],
  ["diminished", ["dim", "°", "o"]],
  ["diminished-seventh", ["dim7", "°7", "o7"]],
  ["half-diminished", ["m7b5", "min7b5", "m7♭5", "ø", "ø7"]],
  ["augmented", ["aug", "+"]],
  ["augmented-seventh", ["aug7", "+7", "7#5"]],
  ["suspended-fourth", ["sus4", "sus"]],
  ["suspended-second", ["sus2"]],
  ["major-sixth", ["6"]],
  ["minor-sixth", ["m6"]],
  ["dominant-ninth", ["9"]],
  ["major-ninth", ["maj9", "M9"]],
  ["minor-ninth", ["m9"]],
  ["dominant-11th", ["11"]],
  ["dominant-13th", ["13"]],
  ["power", ["5"]],
  ["major-minor", ["mM7", "m(maj7)"]],
];
const KIND_OF = new Map(KINDS.flatMap(([kind, list]) => list.map((s): [string, string] => [s, kind])));

/** "F#m7/A" to root, kind and bass; undefined when the text does not start with a note name. */
export function parseChordSymbol(symbol: string): { root: string; kind: string; text: string; bass?: string } | undefined {
  const m = /^([A-G][#b♯♭]?)(.*?)(?:\/([A-G][#b♯♭]?))?$/.exec(symbol.trim());
  if (!m) return undefined;
  const text = m[2];
  return { root: m[1], kind: KIND_OF.get(text) ?? "other", text, ...(m[3] ? { bass: m[3] } : {}) };
}

function pitchParts(name: string): { step: string; alter: number } {
  const a = name.slice(1);
  return { step: name[0], alter: a === "#" || a === "♯" ? 1 : a === "b" || a === "♭" ? -1 : 0 };
}

function harmonyXml(symbol: string, staff: number | undefined): string | undefined {
  const c = parseChordSymbol(symbol);
  if (!c) return undefined;
  const root = pitchParts(c.root);
  const bass = c.bass ? pitchParts(c.bass) : undefined;
  return el(
    "harmony",
    el("root", el("root-step", root.step) + (root.alter ? el("root-alter", String(root.alter)) : "")) +
      el("kind", c.kind, { text: c.text }) +
      (bass ? el("bass", el("bass-step", bass.step) + (bass.alter ? el("bass-alter", String(bass.alter)) : "")) : "") +
      (staff ? el("staff", String(staff)) : ""),
  );
}

/** The ticks every tempo change's offset is a whole number of, at most a twelfth of a quarter note's ticks (the layout's own step). */
function tempoStep(doc: ScoreDoc): number {
  return (doc.tempoChanges ?? []).reduce((g, c) => gcd(g, Math.round(c.offset * TICKS_PER_BEAT)), TICKS_PER_BEAT / 12);
}

/** The metronome marks of the tempo changes that fall in measure `m`, each shifted to its offset from the measure's start. */
function tempoChangesXml(doc: ScoreDoc, m: number, divisions: number): string {
  return (doc.tempoChanges ?? [])
    .filter((c) => c.measure === m && c.bpm > 0)
    .map((c) => {
      const offset = Math.round(c.offset * divisions);
      return el(
        "direction",
        el("direction-type", el("metronome", el("beat-unit", "quarter") + el("per-minute", num(c.bpm)))) +
          (offset ? el("offset", String(offset)) : "") +
          el("sound", "", { tempo: num(c.bpm) }),
        { placement: "above" },
      );
    })
    .join("");
}

// ---------------------------------------------------------------- pitch and values

const TYPE: Record<string, string> = { w: "whole", h: "half", q: "quarter", "8": "eighth", "16": "16th", "32": "32nd", "64": "64th" };

function pitchXml(k: WrittenKey): string {
  const m = /^([a-g])(##|bb|#|b)?\/(-?\d+)$/.exec(k.key);
  if (!m) throw new RangeError(`Cannot write the key "${k.key}".`);
  const alter = m[2] ? (m[2][0] === "#" ? m[2].length : -m[2].length) : 0;
  return el("pitch", el("step", m[1].toUpperCase()) + (alter ? el("alter", String(alter)) : "") + el("octave", m[3]));
}

const ACCIDENTAL = { "#": "sharp", b: "flat", "##": "double-sharp", bb: "flat-flat", n: "natural" } as const;

function clefXml(spec: { clef?: Clef; octave?: "8vb" }, number: number | undefined): string {
  if (spec.clef === "percussion") return el("clef", el("sign", "percussion") + el("line", "2"), { number });
  const c = spec.clef === "bass" ? ["F", 4] : spec.clef === "alto" ? ["C", 3] : ["G", 2];
  return el("clef", el("sign", String(c[0])) + el("line", String(c[1])) + (spec.octave ? el("clef-octave-change", "-1") : ""), { number });
}

const STEPS = ["C", "C", "D", "D", "E", "F", "F", "G", "G", "A", "A", "B"];
const SHARPS = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
function tuningXml(pitch: number, line: number): string {
  const pc = ((pitch % 12) + 12) % 12;
  return el(
    "staff-tuning",
    el("tuning-step", STEPS[pc]) + (SHARPS[pc] ? el("tuning-alter", "1") : "") + el("tuning-octave", String(Math.floor(pitch / 12) - 1)),
    { line },
  );
}

/** Whole-tone and semitone steps of the diatonic interval for a chromatic one (a transposition of 2 is a second). */
const DIATONIC = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
function transposeXml(transpose: number): string {
  const octaves = Math.trunc(transpose / 12);
  const rest = transpose - octaves * 12; // keeps the sign of `transpose`
  const diatonic = Math.sign(rest) * DIATONIC[Math.abs(rest)];
  // `transpose` is written minus sounding; the element says what to add to written to get sounding.
  return el(
    "transpose",
    el("diatonic", String(-diatonic || 0)) + el("chromatic", String(-rest || 0)) + (octaves ? el("octave-change", String(-octaves)) : ""),
  );
}

// ---------------------------------------------------------------- slots: where directions go

type Entry = { order: number; xml: string };
type Slot = { pre: Map<number, Entry[]>; post: Entry[] };
const newSlot = (): Slot => ({ pre: new Map(), post: [] });

/** Numbers 1..16 for spans that must not share one while both are open; `from` and `to` are measure indexes. */
function allocator() {
  const used: { n: number; from: number; to: number }[] = [];
  return (from: number, to: number): number | undefined => {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    for (let n = 1; n <= MAX_NUMBER; n++) {
      if (used.some((u) => u.n === n && !(hi < u.from || lo > u.to))) continue;
      used.push({ n, from: lo, to: hi });
      return n;
    }
    return undefined;
  };
}

type Piece = { stream: number; m: number; ev: Event };
type Stream = {
  staff: number;
  voice: number;
  tab: boolean;
  /** The plain stream a tab stream copies. */
  events: readonly (readonly Event[])[];
};

const orderStop = 0;
const orderHarmony = 1;
const orderStart = 2;
const orderDynamic = 3;

// ---------------------------------------------------------------- the export

/** A `ScoreDoc` as MusicXML 4.0 (score-partwise) text. What the format cannot hold is left out; `exportMusicXmlReport` lists it. */
export function exportMusicXml(doc: ScoreDoc, options: ExportOptions = {}): string {
  return exportMusicXmlReport(doc, options).xml;
}

/** Like {@link exportMusicXml}, and says what it could not write. */
export function exportMusicXmlReport(doc: ScoreDoc, options: ExportOptions = {}): ExportResult {
  const skipped = new Map<string, Dropped>();
  const skip = (what: string, where: string, count = 1) => {
    const key = `${what}\u0000${where}`;
    const d = skipped.get(key);
    if (d) d.count += count;
    else skipped.set(key, { what, where, count });
  };
  if (!doc.parts.length) throw new RangeError("A MusicXML score needs at least one part.");
  const layout: Layout = options.layout ?? (layoutStaff as Layout);
  for (const key of Object.keys(doc.marks.settings)) skip(`song setting ${key}`, "score");

  // ---- measures
  const map = measureMapOf(doc);
  const measures = map.measures;
  const marks: MarksData = doc.marks;

  // ---- parts
  const ids = new Set<string>();
  const partXml = doc.parts.map((part, pi) => {
    let id = /^[A-Za-z_][\w.-]*$/.test(part.id ?? "") && !ids.has(part.id) ? part.id : `P${pi + 1}`;
    while (ids.has(id)) id += "x";
    ids.add(id);
    return { id, ...buildPart(part, pi, id) };
  });

  function buildPart(part: ScorePart, pi: number, id: string) {
    if (isKit(part.instrument)) return buildDrumPart(part, pi, id);
    const where = `part ${id}`;
    const info = MXML_INSTRUMENT[part.instrument];
    const { specs } = plainStaves(part);
    const transpose = part.transpose;
    const key = writtenKey(doc.key.fifths, transpose % 12 === 0 ? 0 : transpose);
    const byKey = new Map(part.notes.map((n) => [n.key, n]));

    // streams: voices of every plain staff, then the tab staves copying the first plain staff
    const streams: Stream[] = [];
    const voiceNumber = (staffIdx: number, k: number) => (k < 4 ? staffIdx * 4 + k + 1 : 100 + staffIdx * 10 + k);
    const laid = layoutVoices(part, map, doc.spelling, layout, key, transpose, doc.voices);
    for (const v of laid) streams.push({ staff: v.staff + 1, voice: voiceNumber(v.staff, v.voice), tab: false, events: v.events });
    // Notes the layout wrote at another start or length than they have: said, never silent.
    for (const a of approximations(part, laid, map)) {
      const at = `${where}, ${whereIs(a, map)}`;
      if (Number.isNaN(a.writtenStart)) {
        skip("note not written", at);
        continue;
      }
      const dStart = a.writtenStart - a.start;
      const dLength = a.writtenDuration - a.duration;
      if (Math.abs(dStart) * TICKS_PER_BEAT > 0.05)
        skip(
          "note moved",
          `${at}: ${beatsText(Math.abs(dStart))} beat ${dStart > 0 ? "later" : "earlier"}, from beat ${beatIn(a.measure, a.start, map)} to beat ${beatIn(a.measure, a.writtenStart, map)}`,
        );
      if (Math.abs(dLength) * TICKS_PER_BEAT > 0.05)
        skip(
          dLength < 0 ? "note shortened" : "note lengthened",
          `${at}: ${beatsText(Math.abs(dLength))} beat ${dLength < 0 ? "shorter" : "longer"}, from ${beatsText(a.duration)} to ${beatsText(a.writtenDuration)}`,
        );
    }
    const plainStreams = streams.slice();
    // The ticks one division is worth: the largest step (at most a twelfth of a quarter note's ticks, so 12 divisions at
    // the least, what sixteenths and triplets always had) that every start, length and bar still lands on.
    const step = streams.reduce(
      (g, st) => st.events.reduce((g2, evs) => evs.reduce((g3, ev) => gcd(gcd(g3, ev.length), ev.start - measures[ev.measure].startTick), g2), g),
      measures.reduce((g, bar) => gcd(g, bar.ticks), tempoStep(doc)),
    );
    const divisions = TICKS_PER_BEAT / step;
    specs.forEach((s, si) => {
      if (!isTab(s)) return;
      const first = plainStreams[0].staff;
      plainStreams
        .filter((p) => p.staff === first)
        .forEach((p, k) => streams.push({ staff: si + 1, voice: voiceNumber(si, k), tab: true, events: p.events }));
    });

    // where each note sits
    const pieces = new Map<string, Piece[]>();
    streams.forEach((s, si) => {
      if (s.tab) return;
      s.events.forEach((evs, m) =>
        evs.forEach((ev) => {
          if (!ev.rest) for (const k of ev.keys) (pieces.get(k.noteId) ?? pieces.set(k.noteId, []).get(k.noteId)!).push({ stream: si, m, ev });
        }),
      );
    });
    const slots = streams.map((s) => s.events.map(() => newSlot()));
    const start = (key: string): Piece | undefined => pieces.get(key)?.[0];
    const endOf = (key: string): { stream: number; m: number; tick: number } | undefined => {
      const list = pieces.get(key);
      const last = list?.[list.length - 1];
      return last ? { stream: last.stream, m: last.m, tick: last.ev.start + last.ev.length } : undefined;
    };
    const addPre = (stream: number, m: number, tick: number, order: number, xml: string) => {
      const slot = slots[stream][m];
      const at = tick - measures[m].startTick;
      (slot.pre.get(at) ?? slot.pre.set(at, []).get(at)!).push({ order, xml });
    };
    const addPost = (stream: number, m: number, order: number, xml: string) => slots[stream][m].post.push({ order, xml });
    /** A direction that belongs at the position `tick` (absolute), which may be the end of its measure. */
    const addAt = (stream: number, m: number, tick: number, order: number, xml: string) => {
      if (tick >= measures[m].startTick + measures[m].ticks) addPost(stream, m, order, xml);
      else addPre(stream, m, tick, order, xml);
    };
    const staffOfStream = (si: number) => (streams.length > 1 || specs.length > 1 ? streams[si].staff : undefined);
    const direction = (types: string[], o: { placement?: string; staff?: number; offset?: number; sound?: string; id?: string } = {}) =>
      el(
        "direction",
        types.map((t) => el("direction-type", t)).join("") +
          (o.offset ? el("offset", String(o.offset)) : "") +
          (o.staff ? el("staff", String(o.staff)) : "") +
          (o.sound ?? ""),
        { placement: o.placement, id: o.id },
      );

    // per-note notations
    type Notes = {
      slurStart: number[];
      slurStop: number[];
      technical: string[];
      notations: string[];
      articulations: string[];
      ornaments: string[];
    };
    const perNote = new Map<string, Notes>();
    const of = (key: string): Notes =>
      perNote.get(key) ?? perNote.set(key, { slurStart: [], slurStop: [], technical: [], notations: [], articulations: [], ornaments: [] }).get(key)!;
    const lyricsOf = new Map<string, string>();
    // the notes of a stream in time order, by the note they start: "the next note" of a technique
    const orderCache = new Map<number, Map<string, string | undefined>>();
    const nextIn = (key: string): string | undefined => {
      const p = start(key);
      if (!p) return undefined;
      let next = orderCache.get(p.stream);
      if (!next) {
        next = new Map();
        const flat = streams[p.stream].events.flat().filter((e) => !e.rest && !e.tiedFrom);
        flat.forEach((e, i) => e.keys.forEach((k) => next!.set(k.noteId, flat[i + 1]?.keys[0]?.noteId)));
        orderCache.set(p.stream, next);
      }
      return next.get(key);
    };
    let chordIds = 0;
    const partNoteKeys = new Set(part.notes.map((n) => n.key));
    const known = new Set([
      "staccato",
      "tenuto",
      "accent",
      "dynamic",
      "guitar.bend",
      "guitar.slide",
      "guitar.legato",
      "guitar.pm",
      "guitar.vibrato",
      "lyric",
      "app.chord",
      "fermata",
      "atempo",
    ]);
    const vibrato = allocator();
    const slide = allocator();
    const keysSorted = part.notes.map((n) => n.key);
    for (const k of keysSorted) {
      const own = marks.notes[k];
      if (!own) continue;
      const p = start(k);
      if (!p) continue;
      const n = of(k);
      const chordIndex = p.ev.keys.findIndex((x) => x.noteId === k) + 1;
      for (const [markId, data] of Object.entries(own)) {
        if (!known.has(markId)) {
          skip(`mark ${markId}`, where);
          continue;
        }
        if (markId === "staccato" || markId === "tenuto" || markId === "accent") n.articulations.push(el(markId));
        else if (markId === "dynamic") {
          const level = String(data.level ?? "");
          if (/^(pp|p|mp|mf|f|ff)$/.test(level))
            addPre(
              p.stream,
              p.m,
              p.ev.start,
              orderDynamic,
              direction([el("dynamics", el(level))], { placement: "below", staff: staffOfStream(p.stream) }),
            );
          else skip(`dynamic ${level}`, where);
        } else if (markId === "guitar.bend") n.technical.push(el("bend", el("bend-alter", String(data.semitones === 2 ? 2 : 1))));
        else if (markId === "guitar.vibrato") {
          const number = vibrato(p.m, p.m);
          if (number) n.ornaments.push(el("wavy-line", "", { type: "start", number }) + el("wavy-line", "", { type: "stop", number }));
        } else if (markId === "guitar.slide") {
          const next = nextIn(k);
          const number = slide(p.m, next && start(next) ? start(next)!.m : p.m);
          if (number) {
            n.notations.push(el("slide", "", { type: "start", number, "line-type": "solid" }));
            if (next) of(next).notations.push(el("slide", "", { type: "stop", number }));
          }
        } else if (markId === "guitar.legato") {
          const next = nextIn(k);
          const nextPitch = next ? byKey.get(next)?.pitch : undefined;
          const tag = nextPitch !== undefined && nextPitch < (byKey.get(k)?.pitch ?? 0) ? "pull-off" : "hammer-on";
          n.technical.push(el(tag, tag === "pull-off" ? "P" : "H", { type: "start", number: chordIndex }));
          if (next) of(next).technical.push(el(tag, "", { type: "stop", number: chordIndex }));
        } else if (markId === "fermata") {
          n.notations.push(el("fermata", "", { type: "upright" }));
          // MusicXML has no hold factor for a fermata; ours rides in an <other-notation> that a reader which does not know it ignores.
          if (typeof data.hold === "number") n.notations.push(el("other-notation", `${HOLD_TAG}${num(data.hold)}`, { type: "single" }));
        } else if (markId === "atempo") {
          addPre(p.stream, p.m, p.ev.start, orderStart, direction([el("words", "a tempo")], { placement: "above", staff: staffOfStream(p.stream) }));
        } else if (markId === "app.chord") {
          const symbol = String(data.symbol ?? "");
          const harmony = harmonyXml(symbol, staffOfStream(p.stream));
          if (harmony) addPre(p.stream, p.m, p.ev.start, orderHarmony, harmony);
          else
            addPre(
              p.stream,
              p.m,
              p.ev.start,
              orderHarmony,
              direction([el("words", esc(symbol))], { placement: "above", staff: staffOfStream(p.stream), id: `chord-${pi}-${++chordIds}` }),
            );
        } else if (markId === "lyric") {
          const lines = Array.isArray(data.lines) ? (data.lines as ({ text?: unknown; syllabic?: unknown } | null)[]) : [];
          lyricsOf.set(
            k,
            lines
              .map((l, i) =>
                l && typeof l.text === "string" && l.text
                  ? el("lyric", (typeof l.syllabic === "string" ? el("syllabic", l.syllabic) : "") + el("text", esc(l.text)), { number: i + 1 })
                  : "",
              )
              .join(""),
          );
        }
      }
    }

    // guitar palm mute: a dashed span over runs of consecutive onsets that carry it
    const onsets = [...new Set(part.notes.map((n) => n.start))].sort((a, b) => a - b);
    const pmAt = new Map<number, ScoreNote>();
    for (const n of part.notes) if (marks.notes[n.key]?.["guitar.pm"] && !pmAt.has(n.start)) pmAt.set(n.start, n);
    const dashes = allocator();
    for (let i = 0; i < onsets.length; i++) {
      if (!pmAt.has(onsets[i])) continue;
      let j = i;
      while (j + 1 < onsets.length && pmAt.has(onsets[j + 1])) j++;
      const first = start(pmAt.get(onsets[i])!.key);
      const lastEnd = endOf(pmAt.get(onsets[j])!.key);
      if (first && lastEnd) {
        const number = dashes(first.m, lastEnd.m);
        if (number) {
          addPre(
            first.stream,
            first.m,
            first.ev.start,
            orderStart,
            direction([el("words", "P.M."), el("dashes", "", { type: "start", number })], { placement: "above", staff: staffOfStream(first.stream) }),
          );
          addAt(lastEnd.stream, lastEnd.m, lastEnd.tick, orderStop, direction([el("dashes", "", { type: "stop", number })], { placement: "above" }));
        } else skip("palm mute span (more than 16 at once)", where);
      }
      i = j;
    }

    // range marks: slurs and hairpins
    const slurs = allocator();
    const wedges = allocator();
    const pedals = allocator();
    for (const r of marks.ranges) {
      if (!partNoteKeys.has(r.from) && !partNoteKeys.has(r.to)) continue;
      if (!partNoteKeys.has(r.from) || !partNoteKeys.has(r.to)) {
        skip(`${r.mark} across parts`, where);
        continue;
      }
      let from = start(r.from);
      let to = start(r.to);
      if (!from || !to) continue;
      let [a, b] = [r.from, r.to];
      if (to.ev.start < from.ev.start) {
        [from, to] = [to, from];
        [a, b] = [b, a];
      }
      if (r.mark === "slur") {
        if (a === b) {
          skip("slur within one note", where);
          continue;
        }
        const number = slurs(from.m, to.m);
        if (!number) skip("slur (more than 16 at once)", where);
        else {
          of(a).slurStart.push(number);
          of(b).slurStop.push(number);
        }
      } else if (r.mark === "hairpin") {
        const crescendo = r.data.direction !== "diminuendo";
        const number = wedges(from.m, a === b ? (endOf(a)?.m ?? from.m) : to.m);
        if (!number) {
          skip("hairpin (more than 16 at once)", where);
          continue;
        }
        const staff = staffOfStream(from.stream);
        addPre(
          from.stream,
          from.m,
          from.ev.start,
          orderStart,
          direction([el("wedge", "", { type: crescendo ? "crescendo" : "diminuendo", number })], { placement: "below", staff }),
        );
        if (a === b) {
          const end = endOf(a)!;
          addAt(end.stream, end.m, end.tick, orderStop, direction([el("wedge", "", { type: "stop", number })], { placement: "below", offset: -1 }));
        } else addPre(to.stream, to.m, to.ev.start, orderStop, direction([el("wedge", "", { type: "stop", number })], { placement: "below" }));
      } else if (r.mark === "pedal") {
        const end = endOf(b);
        const number = pedals(from.m, end?.m ?? to.m);
        if (!end || !number) {
          skip("pedal (more than 16 at once)", where);
          continue;
        }
        const staff = staffOfStream(from.stream);
        const mark = (type: string) => direction([el("pedal", "", { type, line: "yes" })], { placement: "below", staff });
        addPre(from.stream, from.m, from.ev.start, orderStart, mark("start"));
        for (const t of Array.isArray(r.data.retakes) ? (r.data.retakes as number[]) : []) {
          const tick = from.ev.start + Math.round(t * TICKS_PER_BEAT);
          const onset = streams[from.stream].events.flat().find((e) => e.start === tick && tick < end.tick);
          if (onset) addPre(from.stream, onset.measure, tick, orderStart, mark("change"));
          else skip("pedal retake that is not on a note", where);
        }
        addAt(end.stream, end.m, end.tick, orderStop, mark("stop"));
      } else if (r.mark === "rit" || r.mark === "accel") {
        const end = endOf(b);
        const number = dashes(from.m, end?.m ?? to.m);
        if (!end || !number) {
          skip(`${r.mark === "rit" ? "rit." : "accel."} (more than 16 at once)`, where);
          continue;
        }
        addPre(
          from.stream,
          from.m,
          from.ev.start,
          orderStart,
          direction(
            [
              el("words", r.mark === "rit" ? "rit." : "accel."),
              el("dashes", "", { type: "start", number }),
              // MusicXML has no tempo ramp (<sound tempo> is a step that would also rewrite the written tempo): the target rides in an <other-direction>.
              ...(typeof r.data.target === "number" ? [el("other-direction", `${TARGET_TAG}${num(r.data.target)}`)] : []),
            ],
            {
              placement: "above",
              staff: staffOfStream(from.stream),
            },
          ),
        );
        addAt(end.stream, end.m, end.tick, orderStop, direction([el("dashes", "", { type: "stop", number })], { placement: "above" }));
      } else skip(`range mark ${r.mark}`, where);
    }

    // frets for the tab staff
    const tabSpec = specs.find(isTab);
    const fretFor = (ev: Event): (Fret | undefined)[] => {
      const keys = ev.keys;
      const stated = keys.map((k) => doc.frets[k.noteId]);
      if (!tabSpec) return keys.map(() => undefined);
      if (options.fingering === "explicit") return stated;
      const tuning = tabSpec.tab;
      const fixed = new Map<number, Fret>();
      keys.forEach((k, i) => {
        if (stated[i]) fixed.set(i, stated[i]!);
      });
      return finger(
        keys.map((k) => k.pitch - transpose),
        tuning,
        fixed,
      );
    };

    // ---- the part's measures
    const total = measures.length;
    const measureXml: string[] = [];
    const tupletNumber = 1;
    for (let m = 0; m < total; m++) {
      const bar = measures[m];
      let body = "";
      const marksHere: MeasureMarks = doc.repeats[m] ?? {};
      body += barlineXml(doc.repeats, m, total, "left");
      if (m === 0) body += attributesXml(part, specs, key, bar, divisions);
      else if (changed(measures, m)) body += el("attributes", timeXml(bar));
      // measure-level directions in the first stream
      if (m === 0 && pi === 0 && doc.tempo > 0)
        body += direction([el("metronome", el("beat-unit", "quarter") + el("per-minute", num(doc.tempo)))], {
          placement: "above",
          sound: el("sound", "", { tempo: num(doc.tempo) }),
        });
      if (pi === 0) body += tempoChangesXml(doc, m, divisions);
      if (marksHere.segno) body += direction([el("segno")], { placement: "above", sound: el("sound", "", { segno: "segno" }) });
      if (marksHere.coda) body += direction([el("coda")], { placement: "above", sound: el("sound", "", { coda: "coda" }) });

      // a further voice that only rests in this measure is left out; the first voice of a staff is always there
      const written = streams.map((s, si) => streams.findIndex((x) => x.staff === s.staff) === si || (s.events[m] ?? []).some((e) => !e.rest));
      const lastWritten = written.lastIndexOf(true);
      streams.forEach((s, si) => {
        if (!written[si]) return;
        const slot = slots[si][m];
        const events = s.events[m] ?? [];
        let cursor = 0;
        const groupSeen = new Set<string>();
        events.forEach((ev, i) => {
          const at = ev.start - bar.startTick;
          for (const e of (slot.pre.get(at) ?? []).sort((x, y) => x.order - y.order)) body += e.xml;
          slot.pre.delete(at);
          // tuplet bracket ends
          let tuplet = "";
          if (ev.tuplet) {
            const id = ev.tuplet.id;
            const first = !groupSeen.has(id);
            const last = !events.slice(i + 1).some((e) => e.tuplet?.id === id);
            groupSeen.add(id);
            if (first) tuplet += el("tuplet", "", { type: "start", number: tupletNumber, bracket: "yes" });
            if (last) tuplet += el("tuplet", "", { type: "stop", number: tupletNumber });
          }
          body += eventXml(ev, bar, s, tuplet);
          cursor += ev.length;
        });
        for (const rest of slot.pre.values()) for (const e of rest) body += e.xml; // a direction past the last event
        if (si === 0) {
          if (marksHere.fine) body += direction([el("words", "Fine")], { placement: "above", sound: el("sound", "", { fine: "yes" }) });
          if (marksHere.toCoda) body += direction([el("words", "To Coda")], { placement: "above", sound: el("sound", "", { tocoda: "coda" }) });
          if (marksHere.jump) body += jumpXml(marksHere.jump);
        }
        for (const e of slot.post.sort((x, y) => x.order - y.order)) body += e.xml;
        if (si < lastWritten) body += el("backup", el("duration", String(cursor / step)));
      });
      body += barlineXml(doc.repeats, m, total, "right");
      measureXml.push(el("measure", body, { number: m + 1 }));
    }

    function eventXml(ev: Event, bar: Measure, s: Stream, tuplet: string): string {
      const staff = specs.length > 1 ? el("staff", String(s.staff)) : "";
      const voice = el("voice", String(s.voice));
      const type = el("type", TYPE[ev.duration]) + "<dot/>".repeat(ev.dots);
      const mod = ev.tuplet
        ? el("time-modification", el("actual-notes", String(ev.tuplet.actual)) + el("normal-notes", String(ev.tuplet.normal)))
        : "";
      if (ev.rest) {
        const whole = ev.length === bar.ticks && ev.start === bar.startTick;
        return el(
          "note",
          el("rest", "", { measure: whole ? "yes" : undefined }) +
            el("duration", String(ev.length / step)) +
            voice +
            (whole ? "" : type + mod) +
            staff +
            (tuplet ? el("notations", tuplet) : ""),
        );
      }
      const frets = s.tab ? fretFor(ev) : [];
      return ev.keys
        .map((k, i) => {
          const n = byKey.get(k.noteId);
          const own = perNote.get(k.noteId);
          const notations: string[] = [];
          if (ev.tiedFrom) notations.push(el("tied", "", { type: "stop" }));
          if (ev.tieNext) notations.push(el("tied", "", { type: "start" }));
          if (i === 0 && tuplet) notations.push(tuplet);
          if (s.tab) {
            const f = frets[i];
            if (f) notations.push(el("technical", el("string", String(f.string)) + el("fret", String(f.fret))));
          } else if (own && !ev.tiedFrom) {
            for (const x of own.slurStop) notations.push(el("slur", "", { type: "stop", number: x }));
            for (const x of own.slurStart) notations.push(el("slur", "", { type: "start", number: x }));
            notations.push(...own.notations);
            if (own.ornaments.length) notations.push(el("ornaments", own.ornaments.join("")));
            if (own.technical.length) notations.push(el("technical", own.technical.join("")));
            if (own.articulations.length) notations.push(el("articulations", own.articulations.join("")));
          }
          const velocity =
            n && Number.isFinite(n.velocity) && Math.abs(n.velocity - 0.8) > 1e-9 && !ev.tiedFrom && !s.tab
              ? Math.round(((n.velocity * 127) / 0.9) * 1e6) / 1e6
              : undefined;
          return el(
            "note",
            (i > 0 ? "<chord/>" : "") +
              pitchXml(k) +
              el("duration", String(ev.length / step)) +
              (ev.tiedFrom ? el("tie", "", { type: "stop" }) : "") +
              (ev.tieNext ? el("tie", "", { type: "start" }) : "") +
              voice +
              type +
              (k.accidental ? el("accidental", ACCIDENTAL[k.accidental]) : "") +
              mod +
              staff +
              (notations.length ? el("notations", notations.join("")) : "") +
              (!s.tab && !ev.tiedFrom ? (lyricsOf.get(k.noteId) ?? "") : ""),
            { dynamics: velocity },
          );
        })
        .join("");
    }

    const scoreInstrument = `${id}-I1`;
    const header = el(
      "score-part",
      el("part-name", esc(part.name || info.name)) +
        el("score-instrument", el("instrument-name", info.name) + el("instrument-sound", info.sound), { id: scoreInstrument }) +
        el("midi-instrument", el("midi-channel", String(1 + (pi % 16))) + el("midi-program", String(info.program)), { id: scoreInstrument }),
      { id },
    );
    return { header, body: el("part", measureXml.join("\n"), { id }) };
  }

  /**
   * A drum part as unpitched notes. Each hit is `<unpitched>` at its position on the percussion clef (display step and octave) with a
   * `<notehead>`, an `<instrument>` that names its piece and, in the part list, `<midi-unpitched>` (the MIDI key plus one, as the format counts).
   * The two voices are the hands (voice 1, stems up) and the feet (voice 2, stems down). An accent, a dynamic and an open hi-hat are written;
   * any other mark has no place here and is counted in `skipped`.
   */
  function buildDrumPart(part: ScorePart, pi: number, id: string) {
    const where = `part ${id}`;
    const kit = layoutDrumStaff(
      part.notes.map((n) => ({ id: n.key, pitch: n.pitch, start: n.start, duration: n.duration })),
      map,
    );
    const keys = [...new Set(part.notes.map((n) => n.pitch))].sort((a, b) => a - b);
    const iid = (key: number) => `${id}-I${key}`;
    const byKey = new Map(part.notes.map((n) => [n.key, n]));
    const voices = (["up", "down"] as const).map((voice) => kit.measures.map((m) => m[voice]));
    const step = voices.reduce(
      (g, perMeasure) =>
        perMeasure.reduce((g2, evs) => evs.reduce((g3, ev) => gcd(gcd(g3, ev.length), ev.start - measures[ev.measure].startTick), g2), g),
      measures.reduce((g, bar) => gcd(g, bar.ticks), tempoStep(doc)),
    );
    const divisions = TICKS_PER_BEAT / step;
    const alive = new Set(part.notes.map((n) => n.key));
    for (const k of alive)
      for (const markId of Object.keys(marks.notes[k] ?? {}))
        if (markId !== "accent" && markId !== "dynamic") skip(`mark ${markId} on a drum hit`, where);
    for (const r of marks.ranges) if (alive.has(r.from) || alive.has(r.to)) skip(`range mark ${r.mark} on a drum part`, where);
    for (const p of kit.problems) skip(`key ${p.key} is not in the drum map (written as unknown)`, where);

    const noteXml = (ev: DrumEvent, bar: Measure, voiceNumber: number, tuplet: string): string => {
      const type = el("type", TYPE[ev.duration]) + "<dot/>".repeat(ev.dots);
      const mod = ev.tuplet
        ? el("time-modification", el("actual-notes", String(ev.tuplet.actual)) + el("normal-notes", String(ev.tuplet.normal)))
        : "";
      const voice = el("voice", String(voiceNumber));
      if (ev.rest) {
        const whole = ev.length === bar.ticks && ev.start === bar.startTick;
        return el(
          "note",
          el("rest", "", { measure: whole ? "yes" : undefined }) +
            el("duration", String(ev.length / step)) +
            voice +
            (whole ? "" : type + mod) +
            (tuplet ? el("notations", tuplet) : ""),
        );
      }
      return ev.keys
        .map((k: DrumKey, i) => {
          const n = byKey.get(k.noteId);
          const own = marks.notes[k.noteId] ?? {};
          const [stepName, octave] = (drumForKey(k.pitch)?.position ?? UNKNOWN_POSITION).split("/");
          const notations: string[] = [];
          if (i === 0 && tuplet) notations.push(tuplet);
          if (own.accent) notations.push(el("articulations", el("accent")));
          if (k.articulation === "open") notations.push(el("technical", el("open")));
          const head = k.notehead === "normal" ? "" : el("notehead", k.notehead);
          const velocity =
            n && Number.isFinite(n.velocity) && Math.abs(n.velocity - 0.8) > 1e-9 ? Math.round(((n.velocity * 127) / 0.9) * 1e6) / 1e6 : undefined;
          return el(
            "note",
            (i > 0 ? "<chord/>" : "") +
              el("unpitched", el("display-step", stepName.toUpperCase()) + el("display-octave", octave)) +
              el("duration", String(ev.length / step)) +
              el("instrument", "", { id: iid(k.pitch) }) +
              voice +
              type +
              mod +
              el("stem", ev.voice === "up" ? "up" : "down") +
              head +
              (notations.length ? el("notations", notations.join("")) : ""),
            { dynamics: velocity },
          );
        })
        .join("");
    };

    const measureXml: string[] = [];
    const total = measures.length;
    for (let m = 0; m < total; m++) {
      const bar = measures[m];
      const marksHere: MeasureMarks = doc.repeats[m] ?? {};
      let body = barlineXml(doc.repeats, m, total, "left");
      if (m === 0)
        body += el("attributes", el("divisions", String(divisions)) + timeXml(bar) + el("clef", el("sign", "percussion") + el("line", "2")));
      else if (changed(measures, m)) body += el("attributes", timeXml(bar));
      if (m === 0 && pi === 0 && doc.tempo > 0)
        body += el(
          "direction",
          el("direction-type", el("metronome", el("beat-unit", "quarter") + el("per-minute", num(doc.tempo)))) +
            el("sound", "", { tempo: num(doc.tempo) }),
          { placement: "above" },
        );
      if (pi === 0) body += tempoChangesXml(doc, m, divisions);
      if (marksHere.segno) body += el("direction", el("direction-type", el("segno")) + el("sound", "", { segno: "segno" }), { placement: "above" });
      if (marksHere.coda) body += el("direction", el("direction-type", el("coda")) + el("sound", "", { coda: "coda" }), { placement: "above" });
      const written = voices.map((v) => v[m]);
      const lastVoice = written.findLastIndex((evs) => evs.length > 0);
      written.forEach((events, vi) => {
        if (!events.length) return;
        const seen = new Set<string>();
        let cursor = 0;
        events.forEach((ev, i) => {
          for (const k of ev.keys) {
            const level = String(marks.notes[k.noteId]?.dynamic?.level ?? "");
            if (/^(pp|p|mp|mf|f|ff)$/.test(level)) body += el("direction", el("direction-type", el("dynamics", el(level))), { placement: "below" });
            else if (level) skip(`dynamic ${level}`, where);
          }
          let tuplet = "";
          if (ev.tuplet) {
            const first = !seen.has(ev.tuplet.id);
            const last = !events.slice(i + 1).some((e) => e.tuplet?.id === ev.tuplet!.id);
            seen.add(ev.tuplet.id);
            if (first) tuplet += el("tuplet", "", { type: "start", number: 1, bracket: "yes" });
            if (last) tuplet += el("tuplet", "", { type: "stop", number: 1 });
          }
          body += noteXml(ev, bar, vi + 1, tuplet);
          cursor += ev.length;
        });
        if (vi === 0) {
          if (marksHere.fine)
            body += el("direction", el("direction-type", el("words", "Fine")) + el("sound", "", { fine: "yes" }), { placement: "above" });
          if (marksHere.toCoda)
            body += el("direction", el("direction-type", el("words", "To Coda")) + el("sound", "", { tocoda: "coda" }), { placement: "above" });
          if (marksHere.jump) body += jumpXml(marksHere.jump);
        }
        if (vi < lastVoice) body += el("backup", el("duration", String(cursor / step)));
      });
      body += barlineXml(doc.repeats, m, total, "right");
      measureXml.push(el("measure", body, { number: m + 1 }));
    }
    const header = el(
      "score-part",
      el("part-name", esc(part.name || MXML_INSTRUMENT.drums.name)) +
        keys.map((k) => el("score-instrument", el("instrument-name", esc(drumForKey(k)?.name ?? `Unpitched ${k}`)), { id: iid(k) })).join("") +
        keys.map((k) => el("midi-instrument", el("midi-channel", "10") + el("midi-unpitched", String(k + 1)), { id: iid(k) })).join(""),
      { id },
    );
    return { header, body: el("part", measureXml.join("\n"), { id }) };
  }

  // ---- the document
  const head =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n`;
  const xml =
    head +
    el(
      "score-partwise",
      "\n" +
        (doc.title ? el("work", el("work-title", esc(doc.title))) + "\n" : "") +
        identificationXml() +
        el("part-list", partXml.map((p) => p.header).join("\n")) +
        "\n" +
        partXml.map((p) => p.body).join("\n") +
        "\n",
      { version: "4.0" },
    ) +
    "\n";
  return { xml, skipped: [...skipped.values()].sort((a, b) => a.what.localeCompare(b.what) || a.where.localeCompare(b.where)) };

  // ---- helpers that need `doc`
  /** App metadata as miscellaneous fields (the last child of `<identification>`); nothing when there is none. */
  function identificationXml(): string {
    const fields = Object.entries(doc.metadata ?? {});
    if (!fields.length) return "";
    return el("identification", el("miscellaneous", fields.map(([name, value]) => el("miscellaneous-field", esc(value), { name })).join(""))) + "\n";
  }
  function attributesXml(part: ScorePart, specs: readonly StaffSpec[], key: number, bar: Measure, divisions: number): string {
    return el(
      "attributes",
      el("divisions", String(divisions)) +
        el("key", el("fifths", String(key)) + (doc.key.mode ? el("mode", esc(doc.key.mode)) : "")) +
        timeXml(bar) +
        (specs.length > 1 ? el("staves", String(specs.length)) : "") +
        specs
          .map((s, i) =>
            isTab(s)
              ? el("clef", el("sign", "TAB") + el("line", "5"), { number: specs.length > 1 ? i + 1 : undefined })
              : clefXml(s, specs.length > 1 ? i + 1 : undefined),
          )
          .join("") +
        specs
          .map((s, i) =>
            isTab(s)
              ? el(
                  "staff-details",
                  el("staff-lines", String(s.tab.length)) +
                    [...s.tab]
                      .reverse()
                      .map((p, line) => tuningXml(p, line + 1))
                      .join(""),
                  { number: i + 1 },
                )
              : "",
          )
          .join("") +
        (part.transpose ? transposeXml(part.transpose) : ""),
    );
  }
}

function changed(measures: readonly Measure[], m: number): boolean {
  const a = measures[m];
  const b = measures[m - 1];
  return a.numerator !== b.numerator || a.denominator !== b.denominator;
}

const timeXml = (bar: Measure): string => el("time", el("beats", String(bar.numerator)) + el("beat-type", String(bar.denominator)));

const JUMP_WORDS: Record<string, [string, Record<string, string>]> = {
  dc: ["D.C.", { dacapo: "yes" }],
  dcAlFine: ["D.C. al Fine", { dacapo: "yes" }],
  dcAlCoda: ["D.C. al Coda", { dacapo: "yes" }],
  ds: ["D.S.", { dalsegno: "segno" }],
  dsAlFine: ["D.S. al Fine", { dalsegno: "segno" }],
  dsAlCoda: ["D.S. al Coda", { dalsegno: "segno" }],
};

function jumpXml(jump: string): string {
  const j = JUMP_WORDS[jump];
  if (!j) return "";
  return el("direction", el("direction-type", el("words", j[0])) + el("sound", "", j[1]), { placement: "above" });
}

/** The barline of one side of a measure: repeat signs, the ending bracket and the final bar. */
function barlineXml(repeats: RepeatMarks, m: number, total: number, side: "left" | "right"): string {
  const marks = (i: number): MeasureMarks => repeats[i] ?? {};
  const own = marks(m);
  if (side === "left") {
    const volta = own.volta;
    if (!own.startRepeat && !volta) return "";
    return el(
      "barline",
      (own.startRepeat ? el("bar-style", "heavy-light") : "") +
        (volta ? el("ending", "", { number: volta.passes.join(", "), type: "start" }) : "") +
        (own.startRepeat ? el("repeat", "", { direction: "forward" }) : ""),
      { location: "left" },
    );
  }
  // a volta ends at its last measure, wherever it started
  let ending = "";
  for (const [key, value] of Object.entries(repeats)) {
    const v = value?.volta;
    if (v && Number(key) + (v.measures ?? 1) - 1 === m)
      ending = el("ending", "", { number: v.passes.join(", "), type: own.endRepeat ? "stop" : "discontinue" });
  }
  const last = m === total - 1;
  if (!own.endRepeat && !ending && !last) return "";
  return el(
    "barline",
    (own.endRepeat || last ? el("bar-style", "light-heavy") : "") +
      ending +
      (own.endRepeat ? el("repeat", "", { direction: "backward", times: own.endRepeat.times }) : ""),
    { location: "right" },
  );
}
