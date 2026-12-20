/** Notes written under another name: `score.setSpelling`, written names in `score.writeRange`, the read-out and MusicXML. */
import { builtinRegistry } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import {
  exportScore,
  importScore,
  midiClipsOf,
  partsExt,
  readOperation,
  readScoreDoc,
  setSpellingOperation,
  spellingExt,
  writeRangeOperation,
  type ScoreEnv,
} from "../src/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: 2 });

function project() {
  const p = new Project({ title: "Piece", bpm: 120, signature: [4, 4] });
  const track = p.addTrack("Piano", "midi");
  p.addMidiClip(track.id, { duration: 8, notes: [] }, 0);
  p.extension(partsExt).set({ [track.id]: "piano" });
  p.operations.register(writeRangeOperation(env));
  p.operations.register(setSpellingOperation());
  p.operations.register(readOperation(env));
  p.clearHistory();
  return p;
}
const clipId = (p: Project) => midiClipsOf(p)[0].id;
const read = (p: Project) => p.operations.call<string>("score.read", {});

describe("score.setSpelling and written names", () => {
  it("writeRange takes a written name: it sets the pitch and the spelling together, and read prints it", () => {
    const p = project();
    p.operations.call(
      "score.writeRange",
      {
        clipId: clipId(p),
        from: 0,
        to: 4,
        notes: [
          { name: "Cb5", start: 0, duration: 1 },
          { pitch: 72, start: 1, duration: 1 },
          { name: "B#3", start: 2, duration: 2 },
        ],
      },
      { author: "agent" },
    );
    expect(midiClipsOf(p)[0].midi.notes.value.map((n) => n.pitch)).toEqual([71, 72, 60]);
    expect(read(p)).toMatch(/piano-right m1: Cb5 q @.* \| C5 q @.* \| B#3 h @/);
  });

  it("refuses a name that is not the given pitch, or has no octave, naming what is accepted", () => {
    const p = project();
    const call = (note: object) => () => p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [note] });
    expect(call({ name: "Cb5", pitch: 70, start: 0, duration: 1 })).toThrow(/Note "Cb5" is MIDI pitch 71/);
    expect(call({ name: "Cb", start: 0, duration: 1 })).toThrow(/not a written note name.*"Cb6"/);
    expect(call({ start: 0, duration: 1 })).toThrow(/needs "pitch".*or "name"/);
  });

  it("sets and clears the spelling of existing notes in one undo step, checked against the pitch", () => {
    const p = project();
    p.operations.call("score.writeRange", {
      clipId: clipId(p),
      from: 0,
      to: 4,
      notes: [
        { pitch: 71, start: 0, duration: 1 },
        { pitch: 61, start: 1, duration: 1 },
      ],
    });
    const [a, b] = midiClipsOf(p)[0].midi.notes.value.map((n) => n.id);
    p.clearHistory();
    const out = p.operations.call<{ changed: { id: string; written: string }[] }>(
      "score.setSpelling",
      { spellings: { [a]: "Cb", [b]: "flat" } },
      { author: "agent" },
    );
    expect(out.changed.map((c) => c.written)).toEqual(["Cb5", "Db4"]);
    expect(read(p)).toContain("Cb5 q");
    expect(p.extension(spellingExt).value).toEqual({ [a]: "Cb", [b]: "flat" });
    expect(p.undo({ author: "agent" }).status).toBe("applied");
    expect(p.extension(spellingExt).value).toEqual({});
    p.redo({ author: "agent" });
    p.operations.call("score.setSpelling", { spellings: { [a]: null } });
    expect(p.extension(spellingExt).value).toEqual({ [b]: "flat" });
    expect(() => p.operations.call("score.setSpelling", { spellings: { [a]: "D" } })).toThrow(
      /not a spelling of MIDI pitch 71. Accepted: "Dbb"|Accepted: "Cb", "B"/,
    );
    expect(() => p.operations.call("score.setSpelling", { spellings: { nope: "Cb" } })).toThrow(/No note "nope"/);
    expect(() => p.operations.call("score.setSpelling", { spellings: { [a]: "sharp" } })).toThrow(/Accepted/);
  });

  it("clears a stored spelling that no longer fits when a note is re-pitched by writeRange", () => {
    const p = project();
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [{ name: "Cb5", start: 0, duration: 1 }] });
    p.operations.call("score.writeRange", { clipId: clipId(p), from: 0, to: 4, notes: [{ pitch: 72, start: 0, duration: 1 }] });
    expect(p.extension(spellingExt).value).toEqual({});
  });

  it("keeps the chosen names through MusicXML", () => {
    const p = project();
    p.operations.call("score.writeRange", {
      clipId: clipId(p),
      from: 0,
      to: 4,
      notes: [
        { name: "Cb5", start: 0, duration: 1 },
        { name: "F##4", start: 1, duration: 1 },
      ],
    });
    const xml = exportScore(p).xml;
    expect(xml).toContain("<alter>-1</alter>");
    const q = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    importScore(q, xml, { env: env() });
    const back = readScoreDoc(q);
    expect(Object.values(back.spelling).sort()).toEqual(["Cb", "F##"]);
  });
});
