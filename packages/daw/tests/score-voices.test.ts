/** Two voices on one staff: `score.setVoice`, voices in `score.writeRange`, the read-out and MusicXML. */
import { builtinRegistry } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import {
  exportScore,
  importScore,
  midiClipsOf,
  partsExt,
  readOperation,
  setMarkOperation,
  readScoreDoc,
  setVoiceOperation,
  voicesExt,
  writeDrumPatternOperation,
  writeRangeOperation,
  type ScoreEnv,
} from "../src/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: 2 });

function project(instrument: "piano" | "drums" = "piano") {
  const p = new Project({ title: "Piece", bpm: 120, signature: [4, 4] });
  const track = p.addTrack("Piano", "midi");
  p.addMidiClip(track.id, { duration: 8, notes: [] }, 0);
  p.extension(partsExt).set({ [track.id]: instrument });
  p.operations.register(writeRangeOperation(env));
  p.operations.register(writeDrumPatternOperation(env));
  p.operations.register(setVoiceOperation());
  p.operations.register(readOperation(env));
  p.clearHistory();
  return p;
}
const clipId = (p: Project) => midiClipsOf(p)[0].id;
const read = (p: Project) => p.operations.call<string>("score.read", {});
const ids = (p: Project) => midiClipsOf(p)[0].midi.notes.value.map((n) => n.id);

/** A held bass under four moving notes, all below middle C: one staff (the left hand). */
const HELD = [
  { pitch: 36, start: 0, duration: 4 },
  { pitch: 52, start: 0, duration: 1 },
  { pitch: 53, start: 1, duration: 1 },
  { pitch: 55, start: 2, duration: 1 },
  { pitch: 57, start: 3, duration: 1 },
];

describe("voices on one staff", () => {
  it("reads a held note under moving notes as two voices, the held note at its full length", () => {
    const p = project();
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: HELD });
    const text = read(p);
    expect(text).toMatch(/piano-left m1 v1: E3 q @.* \| F3 q @.* \| G3 q @.* \| A3 q @/);
    expect(text).toMatch(/piano-left m1 v2: C2 w @/);
    expect(
      text
        .split("\n")
        .filter((l) => l.startsWith("piano-left m1"))
        .join("\n"),
    ).not.toContain("~");
  });

  it("sets a voice in one undo step under the caller's author, and clears it back to the automatic rule", () => {
    const p = project();
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [{ pitch: 48, start: 0, duration: 4 }] });
    const [a] = ids(p);
    expect(read(p)).toMatch(/piano-left m1: C3 w @/);
    p.clearHistory();
    const out = p.operations.call<{ changed: { id: string; voice: number | string }[] }>(
      "score.setVoice",
      { voices: { [a]: 2 } },
      { author: "agent" },
    );
    expect(out.changed).toEqual([{ id: a, voice: 2 }]);
    expect(p.extension(voicesExt).value).toEqual({ [a]: 2 });
    expect(read(p)).toMatch(/piano-left m1 v1: r w\npiano-left m1 v2: C3 w @/);
    expect(p.undo({ author: "agent" }).status).toBe("applied");
    expect(p.extension(voicesExt).value).toEqual({});
    p.redo({ author: "agent" });
    p.operations.call("score.setVoice", { voices: { [a]: null } }, { author: "agent" });
    expect(p.extension(voicesExt).value).toEqual({});
    expect(read(p)).toMatch(/piano-left m1: C3 w @/);
  });

  it("refuses a bad voice, an unknown note and a drum hit, and changes nothing", () => {
    const p = project();
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [{ pitch: 48, start: 0, duration: 4 }] });
    const [a] = ids(p);
    expect(() => p.operations.call("score.setVoice", { voices: { [a]: 3 } })).toThrow(/must be 1, 2 or null/);
    expect(() => p.operations.call("score.setVoice", { voices: { nope: 2 } })).toThrow(/No note "nope"/);
    expect(() => p.operations.call("score.setVoice", { voices: { [a]: 2, nope: 2 } })).toThrow(/No note "nope"/);
    expect(() => p.operations.call("score.setVoice", { voices: {} })).toThrow(/at least one note/);
    expect(p.extension(voicesExt).value).toEqual({});
    const d = project("drums");
    d.operations.call("score.writeDrumPattern", { clipId: clipId(d), fromMeasure: 1, pattern: "hh: xxxxxxxx" });
    expect(() => d.operations.call("score.setVoice", { voices: { [ids(d)[0]]: 2 } })).toThrow(/drum hit/);
  });

  it("takes a voice in writeRange, keeps it when a note stays, and drops it with the note", () => {
    const p = project();
    const notes = [
      { pitch: 36, start: 0, duration: 4, voice: 2 as const },
      { pitch: 52, start: 0, duration: 1, voice: 1 as const },
    ];
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes });
    const stored = p.extension(voicesExt).value;
    expect(Object.values(stored).sort()).toEqual([1, 2]);
    // the same notes again, with no voice: they stay and keep theirs
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: notes.map(({ voice: _v, ...n }) => n) });
    expect(p.extension(voicesExt).value).toEqual(stored);
    // null clears one
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [{ pitch: 36, start: 0, duration: 4, voice: null }] });
    expect(Object.values(p.extension(voicesExt).value)).toEqual([]);
    expect(() =>
      p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [{ pitch: 36, start: 0, duration: 1, voice: 3 }] }),
    ).toThrow(/voice/);
  });

  it("keeps the voices through MusicXML", () => {
    const p = project();
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: HELD });
    const xml = exportScore(p).xml;
    expect(xml).toContain("<backup>");
    const q = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    importScore(q, xml, { env: env() });
    const back = readScoreDoc(q);
    const clip = back.parts[0].notes;
    expect(Object.fromEntries(clip.map((n) => [n.pitch, back.voices?.[n.key]]))).toEqual({ 36: 2, 52: 1, 53: 1, 55: 1, 57: 1 });
    q.operations.register(readOperation(env));
    expect(q.operations.call<string>("score.read", {})).toMatch(/piano-left m1 v2: C2 w @/);
  });
});

describe("score.writeRange with a voice", () => {
  const MELODY = [
    { pitch: 60, start: 0, duration: 1 },
    { pitch: 62, start: 1, duration: 1 },
    { pitch: 64, start: 2, duration: 2 },
  ];
  const write = (p: Project, args: object, author = "agent") =>
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, ...args }, { author });
  const lines = (p: Project) =>
    read(p)
      .split("\n")
      .filter((l) => l.startsWith("piano-"))
      .join("\n");

  it("rewrites the melody in voice 1 and leaves the held bass in voice 2", () => {
    const p = project();
    write(p, { notes: HELD });
    const bassId = ids(p)[0];
    write(p, {
      voice: 1,
      staff: 1,
      notes: [
        { pitch: 55, start: 0, duration: 2 },
        { pitch: 57, start: 2, duration: 2 },
      ],
    });
    const text = lines(p);
    expect(text).toMatch(/piano-left m1 v1: G3 h @\S+ \| A3 h @/);
    expect(text).toMatch(/piano-left m1 v2: C2 w @/);
    expect(ids(p)).toContain(bassId);
    expect(ids(p)).toHaveLength(3);
  });

  it("without voice every voice of the range is replaced, as before", () => {
    const p = project();
    write(p, { notes: HELD });
    write(p, { notes: [{ pitch: 55, start: 0, duration: 2 }] });
    expect(midiClipsOf(p)[0].midi.notes.value.map((n) => n.pitch)).toEqual([55]);
  });

  it("keeps a note that keeps its start and pitch the same note, with its marks", () => {
    const p = project();
    p.operations.register(setMarkOperation(midiClipsOf, env));
    write(p, { notes: HELD });
    const keep = midiClipsOf(p)[0].midi.notes.value.find((n) => n.pitch === 53)!;
    p.operations.call("score.setMark", { mark: "staccato", noteIds: [keep.id] }, { author: "agent" });
    write(p, {
      voice: 1,
      staff: 1,
      notes: [
        { pitch: 53, start: 1, duration: 2 },
        { pitch: 55, start: 3, duration: 1 },
      ],
    });
    const now = midiClipsOf(p)[0].midi.notes.value;
    expect(now.find((n) => n.id === keep.id)).toMatchObject({ pitch: 53, duration: 2 });
    expect(read(p)).toMatch(/F3 q~? \{staccato\}/);
    expect(now.find((n) => n.pitch === 36)?.duration).toBe(4);
  });

  it("writes into voice 2 and pins the voice when the automatic rule would pick voice 1", () => {
    const p = project();
    write(p, { voice: 2, staff: 1, notes: [{ pitch: 36, start: 0, duration: 4 }] });
    const [id] = ids(p);
    expect(p.extension(voicesExt).value).toEqual({ [id]: 2 });
    write(p, { voice: 1, staff: 1, notes: [{ pitch: 52, start: 0, duration: 4 }] });
    expect(lines(p)).toMatch(/v1: E3 w @\S+\npiano-left m1 v2: C2 w @/);
  });

  it("is one undo step under the caller's author", () => {
    const p = project();
    write(p, { notes: HELD });
    p.clearHistory();
    write(p, { voice: 1, staff: 1, notes: [{ pitch: 55, start: 0, duration: 4 }] });
    expect(
      midiClipsOf(p)[0]
        .midi.notes.value.map((n) => n.pitch)
        .sort(),
    ).toEqual([36, 55]);
    expect(p.undo({ author: "agent" }).status).toBe("applied");
    expect(
      midiClipsOf(p)[0]
        .midi.notes.value.map((n) => n.pitch)
        .sort((a, b) => a - b),
    ).toEqual([36, 52, 53, 55, 57]);
  });

  it("names the accepted values when the voice or staff is wrong", () => {
    const p = project();
    expect(() => write(p, { voice: 3, staff: 1, notes: [] })).toThrow(/args\.voice must be one of \[1,2\]/);
    expect(() => write(p, { voice: 1, notes: MELODY })).toThrow(/"staff": 0 \(upper.*"staff": 1 \(lower/);
    expect(() => write(p, { voice: 1, staff: 2, notes: [] })).toThrow(/args\.staff must be one of \[0,1\]/);
    expect(() => write(p, { voice: 1, staff: 1, notes: MELODY })).toThrow(/not on staff 1/);
    expect(() => write(p, { voice: 1, staff: 0, notes: [{ pitch: 72, start: 0, duration: 1, voice: 2 }] })).toThrow(/must be 1 or left out/);
    expect(ids(p)).toEqual([]);
  });

  it("refuses a voice on a drum part", () => {
    const p = project("drums");
    expect(() => write(p, { voice: 1, notes: [{ pitch: 36, start: 0, duration: 1 }] })).toThrow(/drum part has voices of its own/);
  });
});
