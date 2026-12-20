/** The pedal, fermata and tempo words reach the playback Project only: its tempo map and controller lanes, never the written Project. */
import { builtinRegistry } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { createPlayback, marksExt, midiClipsOf, partsExt, repeatsExt, setMarkOperation, type ScoreEnv } from "../src/score";

const registry = builtinRegistry();
const env = (): ScoreEnv => ({ registry, beatsPerSecond: 1 });

/** A piano part of sixteen quarter notes (four bars) at 60 bpm. */
function piece() {
  const p = new Project({ title: "Piece", bpm: 60, signature: [4, 4] });
  const track = p.addTrack("Piano", "midi");
  p.addMidiClip(
    track.id,
    { duration: 16, notes: Array.from({ length: 16 }, (_, i) => ({ pitch: 60 + (i % 5), velocity: 0.8, start: i, duration: 1 })) },
    0,
  );
  p.extension(partsExt).set({ [track.id]: "piano" });
  p.operations.register(setMarkOperation(midiClipsOf, env));
  p.clearHistory();
  return { p, track, ids: () => midiClipsOf(p)[0].midi.notes.value.map((n) => n.id) };
}
const lane = (p: Project, trackId: string) => p.tracks.find((t) => t.id === trackId)!.controllerLanes.find((l) => l.controller === 64);
const set = (p: Project, args: object) => p.operations.call("score.setMark", args, { author: "agent" });

describe("playback shaped by marks", () => {
  it("a pedal is a CC64 lane on the playback track and leaves the written Project alone", () => {
    const { p, track, ids } = piece();
    const [first, , , , fifth] = ids();
    set(p, { mark: "pedal", range: { from: first, to: fifth } });
    const before = JSON.stringify([midiClipsOf(p)[0].midi.notes.value, p.tempoMap.changes, p.tracks.map((t) => t.controllerLanes)]);
    const playback = createPlayback(p, { registry });
    expect(lane(playback.project, track.id)!.points.map((x) => [x.time, x.value])).toEqual([
      [0, 127],
      [5, 0],
    ]);
    expect(JSON.stringify([midiClipsOf(p)[0].midi.notes.value, p.tempoMap.changes, p.tracks.map((t) => t.controllerLanes)])).toBe(before);
    expect(createPlayback(p).project.tracks[0].controllerLanes).toEqual([]);
    playback.dispose();
  });

  it("a fermata dips the playback tempo over its note, so the gap to the next onset grows by the factor", () => {
    const { p, ids } = piece();
    set(p, { mark: "fermata", noteIds: [ids()[7]] });
    const playback = createPlayback(p, { registry });
    const map = playback.project.tempoMap;
    expect(map.beatToSeconds(8) - map.beatToSeconds(7)).toBeCloseTo(1.8, 6);
    expect(map.beatToSeconds(7) - map.beatToSeconds(6)).toBeCloseTo(1, 9);
    expect(p.tempoMap.changes).toEqual([]);
    playback.dispose();
  });

  it("a rit. over two bars makes the gaps grow, and the total matches the computed ramp; a tempo returns", () => {
    const { p, ids } = piece();
    const list = ids();
    set(p, { mark: "rit", range: { from: list[4], to: list[11] } });
    set(p, { mark: "atempo", noteIds: [list[12]] });
    const playback = createPlayback(p, { registry });
    const map = playback.project.tempoMap;
    const gaps = Array.from({ length: 8 }, (_, i) => map.beatToSeconds(5 + i) - map.beatToSeconds(4 + i));
    gaps.slice(1).forEach((g, i) => expect(g).toBeGreaterThan(gaps[i]));
    const exact = ((60 * 8) / (48 - 60)) * Math.log(48 / 60);
    expect(Math.abs(map.beatToSeconds(12) - map.beatToSeconds(4) - exact)).toBeLessThan(0.01);
    expect(map.bpmAtBeat(12.5)).toBe(60);
    expect(p.tempoMap.initialBpm).toBe(60);
    playback.dispose();
  });

  it("marks on a repeated pass sound again on that pass", () => {
    const { p, track, ids } = piece();
    set(p, { mark: "pedal", range: { from: ids()[0], to: ids()[1] } });
    p.extension(repeatsExt).set({ 0: { startRepeat: true }, 1: { endRepeat: { times: 2 } } });
    const playback = createPlayback(p, { registry });
    expect(lane(playback.project, track.id)!.points.map((x) => [x.time, x.value])).toEqual([
      [0, 127],
      [2, 0],
      [8, 127],
      [10, 0],
    ]);
    expect(p.extension(marksExt).value.ranges).toHaveLength(1);
    playback.dispose();
  });
});
