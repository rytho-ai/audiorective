import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import {
  layersExt,
  marksExt,
  readTempo,
  setMark,
  setMarkOperation,
  setTempo,
  setTempoOperation,
  midiClipsOf,
  createPlayback,
} from "@audiorective/daw/score";
import { bpmText, checkBpm, clampBpm } from "@audiorective/score";
import { createScore } from "../src/templates";

const env = (project: { tempoMap: { initialBpm: number } }) => () => ({ registry: appRegistry(), beatsPerSecond: project.tempoMap.initialBpm / 60 });
const setup = (id = "demo") => {
  const { project } = createScore(id);
  project.operations.register(setTempoOperation(env(project)));
  project.operations.register(setMarkOperation(midiClipsOf, env(project)));
  return project;
};
const call = (project: ReturnType<typeof setup>, bpm: unknown, author = "you") =>
  project.operations.call("score.setTempo", { bpm } as never, { author });

describe("the tempo", () => {
  it("accepts 30 to 240 and says what is wrong with anything else", () => {
    expect(checkBpm(30)).toBeNull();
    expect(checkBpm(240)).toBeNull();
    expect(checkBpm(120.5)).toBeNull();
    for (const bad of [29.9, 241, 0, -10, NaN, Infinity, "90", undefined]) expect(checkBpm(bad)).toMatch(/30 to 240/);
    expect(clampBpm(500)).toBe(240);
    expect(clampBpm(3)).toBe(30);
    expect(clampBpm(100.04)).toBe(100);
    expect(bpmText(88)).toBe("88");
    expect(bpmText(120.5)).toBe("120.5");
  });

  it("score.setTempo writes the Project's tempo as one undo step and undo takes it back", () => {
    const project = setup();
    expect(readTempo(project)).toBe(88);
    expect(call(project, 120)).toEqual({ bpm: 120, changes: [] });
    expect(project.tempoMap.initialBpm).toBe(120);
    expect(project.cells.historyEntries.value.filter((e) => e.side === "undo" && e.author === "you")).toHaveLength(1);
    expect(project.undo({ author: "you" }).status).toBe("applied");
    expect(project.tempoMap.initialBpm).toBe(88);
    expect(project.redo({ author: "you" }).status).toBe("applied");
    expect(project.tempoMap.initialBpm).toBe(120);
  });

  it("refuses a tempo out of range and changes nothing", () => {
    const project = setup();
    const version = project.overview().version;
    expect(() => call(project, 29)).toThrow(/30 to 240|at least 30/);
    expect(() => call(project, 241)).toThrow(/30 to 240|at most 240/);
    expect(() => call(project, "fast")).toThrow();
    expect(project.overview().version).toBe(version);
  });

  it("setting the tempo it already has is not a step", () => {
    const project = setup();
    const before = project.cells.historyEntries.value.length;
    project.edit("same", () => void setTempo(project, env(project)(), { bpm: 88 }));
    expect(project.cells.historyEntries.value.length).toBe(before);
  });

  it("marks that sound in time follow the new tempo in the same step", () => {
    const project = setup("guitar");
    const clip = midiClipsOf(project)[0];
    const id = clip.midi.notes.value[0].id;
    project.edit("vibrato", () => void setMark(project, [clip], env(project)(), { mark: "guitar.vibrato", noteIds: [id] }));
    const rate = () => clip.midi.notes.value.find((n) => n.id === id)!.expression!.pitch!;
    const slow = rate().length;
    project.edit("tempo", () => void setTempo(project, env(project)(), { bpm: 200 }), { author: "you" });
    // The curve is in beats; a faster tempo packs more vibrato cycles into the same beats.
    expect(rate().length).not.toBe(slow);
    project.undo({ author: "you" });
    expect(rate().length).toBe(slow);
    expect(Object.keys(project.extension(layersExt).value)).toContain(id);
    expect(project.extension(marksExt).value.notes[id]["guitar.vibrato"]).toEqual({});
  });

  it("the playback Project plays at the new tempo", () => {
    const project = setup();
    const mirror = createPlayback(project);
    expect(mirror.project.tempoMap.initialBpm).toBe(88);
    call(project, 132);
    mirror.refresh();
    expect(mirror.project.tempoMap.initialBpm).toBe(132);
    // 8 bars of 4/4 at 132 bpm: 32 beats take 32 * 60 / 132 seconds.
    expect(mirror.project.tempoMap.beatToSeconds(32)).toBeCloseTo((32 * 60) / 132, 6);
  });
});
