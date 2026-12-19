import { describe, expect, it } from "vitest";
import type { Project } from "@audiorective/daw/project";
import { exportMidiFile, importMidiFile, Project as ProjectClass } from "@audiorective/daw/project";
import { appRegistry } from "../src/app-marks";
import {
  marksExt,
  midiClipsOf,
  readOperation,
  setDynamicsMode,
  setMarkOperation,
  syncScore,
  writeRangeOperation,
  type MidiProjectClip,
} from "../src/binding";
import { builtinMarks } from "../src/score/builtin";
import { ENV as BASE, guitarProject, soundFor, note } from "./helpers";

const ENV = { registry: appRegistry(), beatsPerSecond: BASE.beatsPerSecond };
function register(project: Project) {
  project.operations.register(setMarkOperation(midiClipsOf, () => ENV));
  project.operations.register(readOperation(() => ENV));
}
const call = (project: Project, args: object, author = "agent") => project.operations.call("score.setMark", args as never, { author });
const four = [
  { pitch: 60, start: 0, duration: 1 },
  { pitch: 62, start: 1, duration: 1 },
  { pitch: 64, start: 2, duration: 1 },
  { pitch: 65, start: 3, duration: 1 },
];
const idsOf = (project: Project) => (project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value.map((n) => n.id);
const velocitiesOf = (project: Project) => (project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value.map((n) => +n.velocity.toFixed(4));

describe("the dynamics marks are built in", () => {
  it("dynamic is a note mark and hairpin a range mark", () => {
    expect(builtinMarks.find((m) => m.id === "dynamic")?.attachTo).toBe("note");
    expect(builtinMarks.find((m) => m.id === "hairpin")?.attachTo).toBe("range");
  });

  it("an accent and a dynamic multiply velocity", () => {
    const n = note(60, 0, 2);
    expect(soundFor([n], { [n.id]: { accent: {}, dynamic: { level: "f" } } }).get(n.id)!.velocity).toBeCloseTo(1.44, 6);
  });
});

describe("dynamics through score.setMark", () => {
  it("checks the level and the direction", () => {
    const { project } = guitarProject(four);
    register(project);
    const ids = idsOf(project);
    expect(() => call(project, { mark: "dynamic", noteIds: ids, data: { level: "loud" } })).toThrow(/one of/);
    expect(() => call(project, { mark: "dynamic", noteIds: ids })).toThrow(/required/);
    expect(() => call(project, { mark: "hairpin", range: { from: ids[0], to: ids[2] }, data: { direction: "sideways" } })).toThrow(/one of/);
  });

  it("p then a crescendo to f writes the ramp into the velocities, as one undo step each", () => {
    const { project } = guitarProject(four);
    register(project);
    const ids = idsOf(project);
    call(project, { mark: "dynamic", noteIds: [ids[0]], data: { level: "p" } });
    call(project, { mark: "dynamic", noteIds: [ids[3]], data: { level: "f" } });
    call(project, { mark: "hairpin", range: { from: ids[0], to: ids[3] }, data: { direction: "crescendo" } });
    // levels 0.6, 0.8, 1, 1.2 on a base of 0.8
    expect(velocitiesOf(project)).toEqual([0.48, 0.64, 0.8, 0.96]);
    expect(project.cells.historyEntries.value).toHaveLength(3);
    project.undo({ author: "agent" });
    expect(velocitiesOf(project)).toEqual([0.48, 0.48, 0.48, 0.96]);
    project.undo({ author: "agent" });
    project.undo({ author: "agent" });
    expect(velocitiesOf(project)).toEqual([0.8, 0.8, 0.8, 0.8]);
  });

  it("a dynamic marked after a note was edited by someone else steps back on that note", () => {
    const { project, clip } = guitarProject(four);
    register(project);
    const ids = idsOf(project);
    call(project, { mark: "dynamic", noteIds: [ids[0]], data: { level: "p" } });
    project.applyEdits({
      expectedVersion: project.overview().version,
      label: "velocity",
      author: "you",
      ops: [{ type: "editNotes", clip: { clipId: clip.id }, notes: [{ id: ids[2], velocity: 0.3 }] }],
    });
    project.edit("sync", () => syncScore(project, ENV), { author: "you" });
    expect(velocitiesOf(project)).toEqual([0.48, 0.48, 0.3, 0.48]);
  });

  it("settles the mode per song and keeps it in the marks", () => {
    const { project } = guitarProject(four);
    register(project);
    const ids = idsOf(project);
    call(project, { mark: "dynamic", noteIds: [ids[0]], data: { level: "p" } });
    project.edit("mode", () => setDynamicsMode(project, ENV, "gain"), { author: "you" });
    expect(project.extension(marksExt).value.settings).toEqual({ dynamicsMode: "gain" });
    expect(velocitiesOf(project)).toEqual([0.8, 0.8, 0.8, 0.8]); // the velocity layer is handed back
    expect((project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value[0].expression?.gain?.[0]).toEqual({ time: 0, value: 0.6 });
    project.edit("mode", () => setDynamicsMode(project, ENV, undefined), { author: "you" });
    expect(velocitiesOf(project)).toEqual([0.48, 0.48, 0.48, 0.48]);
    expect((project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value[0].expression).toBeUndefined();
  });

  it("read lists dynamics and the two ends of a hairpin", () => {
    const { project } = guitarProject(four);
    register(project);
    const ids = idsOf(project);
    call(project, { mark: "dynamic", noteIds: [ids[0]], data: { level: "p" } });
    call(project, { mark: "hairpin", range: { from: ids[0], to: ids[3] }, data: { direction: "crescendo" } });
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain(
      `piano-right m1: C4 q {p, crescendo begins} @${ids[0]} | D4 q @${ids[1]} | E4 q @${ids[2]} | F4 q {crescendo ends} @${ids[3]}`,
    );
  });
});

describe("a MIDI file carries the velocities score wrote", () => {
  // Four notes at 0.8; p on the first, f on the third. In velocity mode the file holds the scaled velocities,
  // in gain mode it holds the base velocities, because the loudness is then a gain curve the file does not carry.
  function exported(mode: "velocity" | "gain" | "both" | undefined) {
    const { project } = guitarProject(four);
    register(project);
    const ids = idsOf(project);
    if (mode) project.edit("mode", () => setDynamicsMode(project, ENV, mode), { author: "you" });
    call(project, { mark: "dynamic", noteIds: [ids[0]], data: { level: "p" } });
    call(project, { mark: "dynamic", noteIds: [ids[2]], data: { level: "f" } });
    const back = new ProjectClass({ title: "back", bpm: 84, signature: [4, 4] });
    importMidiFile(back, exportMidiFile(project));
    return (back.tracks[0].clips[0] as MidiProjectClip).midi.notes.value.map((n) => +n.velocity.toFixed(2));
  }

  it("velocity mode: the scaled velocities (p 0.6 x 0.8, f 1.2 x 0.8)", () => {
    expect(exported("velocity")).toEqual([0.48, 0.48, 0.96, 0.96]);
  });
  it("default mode: the same, because steps are velocity", () => {
    expect(exported(undefined)).toEqual([0.48, 0.48, 0.96, 0.96]);
  });
  it("gain mode: the base velocities, the level lives in a gain curve", () => {
    expect(exported("gain")).toEqual([0.8, 0.8, 0.8, 0.8]);
  });
  it("both mode: velocity at the square root of the factor", () => {
    expect(exported("both")).toEqual([0.62, 0.62, 0.87, 0.87]); // 0.8 x sqrt(0.6) and 0.8 x sqrt(1.2), as MIDI levels
  });
});

describe("an agent rewriting a bar keeps the velocity layer working", () => {
  function rewriteSetup() {
    const { project, clip } = guitarProject(four);
    register(project);
    project.operations.register(writeRangeOperation(() => ENV));
    const ids = idsOf(project);
    call(project, { mark: "accent", noteIds: [ids[1]] }); // 0.8 -> 0.96
    const write = (velocity: number | undefined) =>
      project.operations.call(
        "score.writeRange",
        { clipId: clip.id, from: 0, to: 4, notes: four.map((n) => ({ ...n, ...(velocity === undefined ? {} : { velocity }) })) },
        { author: "agent" },
      );
    return { project, ids, write };
  }

  it("a rewrite that gives the base velocity again leaves the scaled velocity and the mark", () => {
    const { project, ids, write } = rewriteSetup();
    write(0.8);
    expect(velocitiesOf(project)).toEqual([0.8, 0.96, 0.8, 0.8]);
    expect(project.extension(marksExt).value.notes[ids[1]]).toEqual({ accent: {} });
  });

  it("a rewrite that gives no velocity changes nothing either", () => {
    const { project, write } = rewriteSetup();
    write(undefined);
    expect(velocitiesOf(project)).toEqual([0.8, 0.96, 0.8, 0.8]);
  });

  it("a rewrite that gives another velocity wins, and score steps back from that note", () => {
    const { project, write } = rewriteSetup();
    write(0.5);
    expect(velocitiesOf(project)).toEqual([0.5, 0.5, 0.5, 0.5]);
    const result = project.edit("sync", () => syncScore(project, ENV), { author: "you" });
    expect(result.detached).toEqual([idsOf(project)[1]]);
    expect(velocitiesOf(project)).toEqual([0.5, 0.5, 0.5, 0.5]);
  });
});
