/** Tempo changes as data: `score.setTempo` in its three forms, the read-out, MusicXML in and out, and the playback tempo map. */
import { builtinRegistry } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { createPlayback, exportScore, importScore, partsExt, readOperation, readTempoChanges, setTempoOperation, type ScoreEnv } from "../src/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: 2 });

function piece(measures = 24) {
  const p = new Project({ title: "Piece", bpm: 66, signature: [4, 4] });
  const track = p.addTrack("Piano", "midi");
  p.addMidiClip(track.id, { duration: measures * 4, notes: [{ pitch: 60, velocity: 0.8, start: 0, duration: 1 }] }, 0);
  p.extension(partsExt).set({ [track.id]: "piano" });
  p.operations.register(setTempoOperation(env));
  p.operations.register(readOperation(env));
  p.clearHistory();
  return p;
}
const call = (p: Project, args: object) => p.operations.call<{ bpm: number; changes: unknown[] }>("score.setTempo", args, { author: "agent" });

/** The six tempo steps of the recorded piece, as beats: 66, 60 at 60, 66 at 64, 60 at 88, 54 at 90, 50 at 92. */
const LANTERN = [
  { measure: 1, bpm: 66 },
  { measure: 16, beat: 0, bpm: 60 },
  { measure: 17, bpm: 66 },
  { measure: 23, bpm: 60 },
  { measure: 23, beat: 2, bpm: 54 },
  { measure: 24, bpm: 50 },
];

describe("score.setTempo", () => {
  it("one tempo keeps later changes; a tempo from a place adds one there", () => {
    const p = piece();
    expect(call(p, { bpm: 80 })).toEqual({ bpm: 80, changes: [] });
    expect(call(p, { bpm: 60, measure: 16, beat: 2 })).toEqual({ bpm: 80, changes: [{ measure: 16, beat: 2, bpm: 60 }] });
    expect(p.tempoMap.changes).toEqual([{ beat: 62, bpm: 60 }]);
    expect(call(p, { bpm: 70 }).changes).toHaveLength(1);
    expect(call(p, { bpm: 55, measure: 16, beat: 2 }).changes).toEqual([{ measure: 16, beat: 2, bpm: 55 }]);
    expect(call(p, { bpm: 90, measure: 1 }).bpm).toBe(90);
  });

  it("a list replaces every change in one undo step, and the read-out lists them", () => {
    const p = piece();
    const out = call(p, { changes: LANTERN });
    expect(out.bpm).toBe(66);
    expect(p.tempoMap.changes.map((c) => [c.beat, c.bpm])).toEqual([
      [60, 60],
      [64, 66],
      [88, 60],
      [90, 54],
      [92, 50],
    ]);
    expect(p.cells.historyEntries.value.filter((e) => e.side === "undo")).toHaveLength(1);
    expect(p.operations.call<string>("score.read", {})).toContain(
      "Tempo: 66 bpm. Changes: 60 at m16, 66 at m17, 60 at m23, 54 at m23 (beat +2), 50 at m24.",
    );
    expect(p.undo({ author: "agent" }).status).toBe("applied");
    expect(p.tempoMap.changes).toEqual([]);
    expect(readTempoChanges(p)).toEqual([]);
  });

  it("names what is accepted, with an example, when the arguments are wrong", () => {
    const p = piece();
    expect(() => call(p, { changes: [{ measure: 99, bpm: 60 }] })).toThrow(/changes\[0\]: The piece has measures 1 to 24.*Examples:/);
    expect(() => call(p, { changes: [{ measure: 2, beat: 4, bpm: 60 }] })).toThrow(
      /"beat" is the quarter notes from the start of measure 2: from 0 up to \(not including\) 4/,
    );
    expect(() => call(p, { bpm: 60, changes: [] })).toThrow(/Give "changes" alone/);
    expect(() => call(p, { beat: 1, bpm: 60 })).toThrow(/"beat" needs "measure"/);
    expect(() => call(p, {})).toThrow(/30 to 240.*Examples:/);
  });
});

describe("tempo changes in MusicXML and playback", () => {
  it("survive export and import, at the same beats, and are what the playback Project plays", () => {
    const p = piece();
    call(p, { changes: LANTERN });
    const xml = exportScore(p).xml;
    expect([...xml.matchAll(/<sound tempo="([\d.]+)"\/>/g)].map((m) => m[1])).toEqual(["66", "60", "66", "60", "54", "50"]);
    const q = new Project({ title: "blank", bpm: 120, signature: [4, 4] });
    importScore(q, xml, { env: env() });
    expect(q.tempoMap.initialBpm).toBe(66);
    expect(q.tempoMap.changes.map((c) => [c.beat, c.bpm])).toEqual(p.tempoMap.changes.map((c) => [c.beat, c.bpm]));
    const playback = createPlayback(q);
    expect(playback.project.tempoMap.changes.map((c) => [c.beat, c.bpm])).toEqual(q.tempoMap.changes.map((c) => [c.beat, c.bpm]));
    expect(playback.project.tempoMap.beatToSeconds(96)).toBeCloseTo(q.tempoMap.beatToSeconds(96), 9);
    playback.dispose();
  });
});
