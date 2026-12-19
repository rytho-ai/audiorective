import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ScoreDoc } from "../src/score/musicxml";
import { importMusicXml } from "../src/score/musicxml";
import { layoutStaff, type SourceNote, type WrittenEvent } from "../src/score/notation";

export const fixtureText = (name: string) => readFileSync(join(import.meta.dirname, "fixtures/musicxml", `${name}.musicxml`), "utf8");
export const FIXTURES = ["melody", "clarinet", "dynamics", "guitar", "messy", "piano", "repeats", "satb", "tuplets"] as const;
export const loadFixture = (name: string) => importMusicXml(fixtureText(name));

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;

/**
 * A doc with its own note keys replaced by the ones an import gives (part, then time order, higher pitch first), the
 * numbers rounded and the shapes that mean the same made equal, so two docs compare with `toEqual`.
 */
export function canonical(doc: ScoreDoc) {
  const rename = new Map<string, string>();
  const parts = doc.parts.map((p, pi) => {
    const sorted = [...p.notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
    sorted.forEach((n, i) => rename.set(n.key, `p${pi}n${i}`));
    return {
      id: p.id,
      name: p.name,
      instrument: p.instrument,
      staves: p.staves,
      transpose: p.transpose,
      notes: sorted.map((n) => ({ key: rename.get(n.key)!, pitch: n.pitch, start: r6(n.start), duration: r6(n.duration), velocity: r5(n.velocity) })),
    };
  });
  const R = (k: string) => rename.get(k) ?? k;
  const byKey = (o: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(o)
        .map(([k, v]): [string, unknown] => [R(k), v])
        .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })),
    );
  const notes = Object.fromEntries(
    Object.entries(byKey(doc.marks.notes as Record<string, unknown>)).map(([k, m]) => {
      const marks = { ...(m as Record<string, Record<string, unknown>>) };
      if (marks.lyric) {
        const lines = [...(marks.lyric.lines as unknown[])];
        while (lines.length && lines[lines.length - 1] === null) lines.pop();
        marks.lyric = { lines };
      }
      return [k, marks];
    }),
  );
  const ranges = doc.marks.ranges
    .map((r) => ({ mark: r.mark, from: R(r.from), to: R(r.to), data: r.data }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const repeats = Object.fromEntries(
    Object.entries(doc.repeats).map(([m, v]) => [
      m,
      { ...v, ...(v.volta ? { volta: { passes: v.volta.passes, measures: v.volta.measures ?? 1 } } : {}) },
    ]),
  );
  return {
    title: doc.title,
    tempo: doc.tempo,
    key: doc.key,
    timeSignatures: doc.timeSignatures,
    measureCount: doc.measureCount,
    parts,
    marks: { notes, ranges, settings: doc.marks.settings },
    spelling: byKey(doc.spelling),
    frets: byKey(doc.frets),
    repeats,
  };
}

/**
 * The layout of the day plus triplets: the real layout snaps a triplet to the sixteenth grid, so this stands in for
 * the layout that will carry `tuplet`. A beat holding three notes of a third of a beat each becomes three triplet
 * eighths; everything else goes through `layoutStaff`.
 */
export function tripletLayout(
  notes: readonly SourceNote[],
  map: Parameters<typeof layoutStaff>[1],
  spelling: Parameters<typeof layoutStaff>[2],
  key = 0,
  transpose = 0,
): WrittenEvent[][] {
  const third = (n: SourceNote) => Math.abs(n.duration - 1 / 3) < 1e-6;
  const trip = notes.filter(third);
  const rest = notes.filter((n) => !third(n));
  const result = layoutStaff(rest, map, spelling, key, transpose).map((m) => [...m]);
  const beats = [...new Set(trip.map((n) => Math.floor(n.start + 1e-6)))];
  for (const beat of beats) {
    const group = trip.filter((n) => Math.floor(n.start + 1e-6) === beat).sort((a, b) => a.start - b.start);
    const tick = beat * 12;
    const measure = map.measures.findIndex((m) => m.startTick <= tick && tick < m.startTick + m.ticks);
    const events = result[measure];
    const at = events.findIndex((e) => e.rest && e.start === tick && e.length === 12);
    if (at < 0) throw new Error("tripletLayout: expected a quarter rest where the triplet goes");
    const made = group.map((n, i) => ({
      id: `n${tick + i * 4}`,
      measure,
      start: tick + i * 4,
      length: 4,
      duration: "8",
      dots: 0,
      rest: false,
      keys: [{ noteId: n.id, pitch: n.pitch + transpose, key: pitchKey(n.pitch + transpose) }],
      tieNext: false,
      tiedFrom: false,
      tuplet: { actual: 3, normal: 2, id: `t${beat}` },
    }));
    events.splice(at, 1, ...(made as unknown as WrittenEvent[]));
  }
  return result;
}

const NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"];
const pitchKey = (p: number) => `${NAMES[p % 12]}/${Math.floor(p / 12) - 1}`;

export const note = (key: string, pitch: number, start: number, duration: number, velocity = 0.8) => ({ key, pitch, start, duration, velocity });
export const part = (
  id: string,
  name: string,
  instrument: ScoreDoc["parts"][number]["instrument"],
  notes: ReturnType<typeof note>[],
  extra = {},
) => ({
  id,
  name,
  instrument,
  staves: instrument === "piano" || instrument === "guitar" ? 2 : 1,
  transpose: instrument === "guitar" ? 12 : instrument === "clarinet" ? 2 : 0,
  notes,
  ...extra,
});
export const doc = (over: Partial<ScoreDoc> & Pick<ScoreDoc, "parts">): ScoreDoc => ({
  title: "",
  tempo: 120,
  key: { fifths: 0 },
  timeSignatures: [{ measure: 0, numerator: 4, denominator: 4 }],
  measureCount: 1,
  marks: { notes: {}, ranges: [], settings: {} },
  spelling: {},
  frets: {},
  repeats: {},
  ...over,
});

/** A doc that uses every kind of thing the export writes: four parts, three meters, repeats, marks, lyrics. */
export function richDoc(): ScoreDoc {
  // 4/4, 4/4, 3/4, 6/8, 6/8: measures start at beats 0, 4, 8, 11, 14 and the piece ends at 17.
  const violin = [
    note("v0", 72, 0, 1),
    note("v1", 75, 1, 1.5),
    note("v2", 79, 2.5, 0.5, 0.6),
    note("v3", 70, 3, 5), // ties across two bar lines
    note("v4", 78, 8, 1),
    note("v5", 81, 9, 2),
    note("v6", 76, 11, 1.5),
    note("v7", 72, 12.5, 0.5),
    note("v8", 74, 13, 1),
    note("v9", 77, 14, 3),
  ];
  const piano = [
    note("k0", 72, 0, 4), // overlaps the chord below: a second voice
    note("k1", 64, 0, 2),
    note("k2", 67, 0, 2),
    note("k3", 48, 0, 4),
    note("k4", 62, 2, 2),
    note("k5", 41, 4, 4),
    note("k6", 65, 4, 1),
  ];
  const guitar = [note("g0", 52, 0, 1), note("g1", 55, 1, 1), note("g2", 57, 2, 1), note("g3", 59, 3, 1), note("g4", 60, 4, 2), note("g5", 52, 6, 2)];
  const clarinet = [note("c0", 72, 0, 2), note("c1", 74, 2, 2), note("c2", 66, 4, 2)];
  const rich = doc({
    title: "Rich <doc> & more",
    tempo: 90.5,
    key: { fifths: -3, mode: "minor" },
    timeSignatures: [
      { measure: 0, numerator: 4, denominator: 4 },
      { measure: 2, numerator: 3, denominator: 4 },
      { measure: 3, numerator: 6, denominator: 8 },
    ],
    measureCount: 5,
    parts: [
      part("P1", "Violin", "violin", violin),
      part("P2", "Piano", "piano", piano),
      part("P3", "Classical Guitar", "guitar", guitar),
      part("P4", "Clarinet in B♭", "clarinet", clarinet),
    ],
    spelling: { v4: "sharp" },
    frets: {
      g0: { string: 4, fret: 2 },
      g1: { string: 3, fret: 0 },
      g2: { string: 3, fret: 2 },
      g3: { string: 2, fret: 0 },
      g4: { string: 2, fret: 1 },
      g5: { string: 4, fret: 2 },
    },
    marks: {
      notes: {
        v0: {
          dynamic: { level: "mf" },
          staccato: {},
          "app.chord": { symbol: "Cm7" },
          lyric: { lines: [{ text: "Hel", syllabic: "begin" }, null, { text: "Go", syllabic: "single" }] },
        },
        v1: { tenuto: {}, "app.chord": { symbol: "F#dim" }, lyric: { lines: [{ text: "lo", syllabic: "end" }, { text: "wow & <x>" }] } },
        v3: { accent: {}, "app.chord": { symbol: "Bb/D" }, dynamic: { level: "p" } },
        v4: { "app.chord": { symbol: "N.C." } },
        v5: { dynamic: { level: "ff" } },
        v6: { "app.chord": { symbol: "Gsus4" } },
        k0: { dynamic: { level: "pp" }, "app.chord": { symbol: "C" } },
        k3: { dynamic: { level: "f" } },
        g0: { "guitar.legato": {} },
        g2: { "guitar.bend": { semitones: 2 }, "guitar.pm": {} },
        g3: { "guitar.slide": {}, "guitar.pm": {} },
        g4: { "guitar.vibrato": {} },
      },
      ranges: [
        { mark: "slur", from: "v0", to: "v3", data: {} },
        { mark: "slur", from: "v4", to: "v6", data: {} },
        { mark: "hairpin", from: "v4", to: "v5", data: { direction: "crescendo" } },
        { mark: "hairpin", from: "v8", to: "v8", data: { direction: "diminuendo" } },
        { mark: "slur", from: "k0", to: "k4", data: {} },
      ],
      settings: {},
    },
    repeats: {
      0: { startRepeat: true, segno: true },
      1: { endRepeat: { times: 3 }, volta: { passes: [1, 2], measures: 1 } },
      2: { volta: { passes: [3], measures: 1 } },
      3: { toCoda: true, fine: true },
      4: { jump: "dsAlCoda", coda: true },
    },
  });

  return rich;
}

// A small seeded generator: the same docs every run.
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const METERS = [
  [4, 4],
  [3, 4],
  [2, 4],
  [6, 8],
  [5, 4],
] as const;
/** A seeded random doc: random meters, key, instrument and notes that overlap, tie across bars and chord. */
export const randomDoc = (seed: number): ScoreDoc => {
  const r = rng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)];
  const sigs = [{ measure: 0, numerator: 4, denominator: 4 }];
  const first = pick(METERS);
  sigs[0] = { measure: 0, numerator: first[0], denominator: first[1] };
  const measureCount = 3 + Math.floor(r() * 3);
  if (r() < 0.5) {
    const m = pick(METERS.filter((x) => x[0] !== first[0] || x[1] !== first[1]));
    sigs.push({ measure: 1 + Math.floor(r() * (measureCount - 1)), numerator: m[0], denominator: m[1] });
  }
  sigs.sort((a, b) => a.measure - b.measure);
  const instrument = pick(["violin", "piano", "clarinet", "cello", "flute"] as const);
  const total = (() => {
    let beats = 0;
    let sig = sigs[0];
    for (let m = 0; m < measureCount; m++) {
      sig = sigs.find((x) => x.measure === m) ?? sig;
      beats += (sig.numerator * 4) / sig.denominator;
    }
    return beats;
  })();
  const notes: ReturnType<typeof note>[] = [];
  const taken = new Set<string>();
  const count = 4 + Math.floor(r() * 14);
  for (let i = 0; i < count; i++) {
    const start = Math.floor(r() * total * 4) / 4;
    const duration = pick([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5]);
    const pitch = 40 + Math.floor(r() * 45);
    if (taken.has(`${start}|${pitch}`) || start >= total) continue;
    taken.add(`${start}|${pitch}`);
    notes.push(note(`n${i}`, pitch, start, Math.min(duration, total - start), pick([0.8, 0.8, 0.5, 1])));
  }
  const p = part("P1", instrument === "clarinet" ? "Clarinet" : "Part", instrument, notes);
  return doc({ measureCount, timeSignatures: sigs, key: { fifths: Math.floor(r() * 9) - 4 }, tempo: pick([60, 90, 120.5]), parts: [p] });
};
