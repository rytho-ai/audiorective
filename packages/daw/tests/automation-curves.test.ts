import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { AutomationCurve, type AutomationPoint } from "@audiorective/core/automation";
import { MidiClip, Project, openDawProject, portabilityReport, saveDawProject } from "../src";
import {
  controllerEvents,
  controllerPointsAfterDelete,
  controllerPointsAfterInsert,
  controllerValueAt,
  normalizeControllerLane,
} from "../src/controller-lane";
import { laneEvents } from "../src/lane-targets";

const curveOf = (project: Project, trackId = project.tracks[0].id) =>
  new AutomationCurve(project.tracks.find((track) => track.id === trackId)!.volumeAutomation);
/** The largest gap between two curves over `[from, to]`, as a fraction of `range`. */
function gap(a: AutomationCurve, b: AutomationCurve, from: number, to: number, range = 1): number {
  let worst = 0;
  for (let t = from; t <= to; t += (to - from) / 2000) worst = Math.max(worst, Math.abs(a.valueAt(t) - b.valueAt(t)) / range);
  return worst;
}
const bentUp = (curve: number): AutomationPoint[] => [
  { time: 0, value: 0, shape: "linear", curve },
  { time: 20, value: 1, shape: "linear", curve: -curve },
  { time: 40, value: 0.2, shape: "hold" },
];

describe("curve in the project model", () => {
  test("is stored on a linear point, dropped on hold and when 0, refused out of range, and a repeat of the same points is no change", () => {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("A", "audio");
    project.setVolumeAutomation(track.id, [
      { time: 0, value: 0, shape: "linear", curve: 0.5 },
      { time: 1, value: 1, shape: "linear", curve: 0 },
      { time: 2, value: 0.5, shape: "hold", curve: 0.9 },
      { time: 3, value: 1, shape: "linear", curve: 0.4 },
      { time: 4, value: 0, shape: "linear", curve: 0.4 },
    ]);
    expect(project.tracks[0].volumeAutomation).toStrictEqual([
      { time: 0, value: 0, shape: "linear", curve: 0.5 },
      { time: 1, value: 1, shape: "linear" },
      { time: 2, value: 0.5, shape: "hold" },
      { time: 3, value: 1, shape: "linear", curve: 0.4 },
      { time: 4, value: 0, shape: "hold" },
    ]);
    const version = project.cells.version.value;
    project.setVolumeAutomation(track.id, [...project.tracks[0].volumeAutomation]);
    expect(project.cells.version.value).toBe(version);
    project.setVolumeAutomation(
      track.id,
      project.tracks[0].volumeAutomation.map((point) => (point.time === 0 ? { ...point, curve: 0.6 } : point)),
    );
    expect(project.cells.version.value).not.toBe(version);
    for (const curve of [1.01, -2, NaN, Infinity]) {
      expect(() => project.setVolumeAutomation(track.id, [{ time: 0, value: 1, shape: "linear", curve }])).toThrow(RangeError);
      expect(() => project.setParameterAutomation(`${track.id}::mixer`, "pan", [{ time: 0, value: 0, shape: "linear", curve }])).toThrow(RangeError);
    }
    project.dispose();
  });

  test("a clip gain curve keeps its bend and the plain edit goes through undo", () => {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("A", "audio");
    const clip = project.addAudioClip(track.id, { sampleRate: 100, channels: [new Float32Array(1000).fill(0.5)] }, 0);
    project.edit("Bend gain", () =>
      project.setAudioClipGainAutomation(clip.id, [
        { time: 0, value: 0, shape: "linear", curve: -0.7 },
        { time: 5, value: 1, shape: "hold" },
      ]),
    );
    const read = () => (project.tracks[0].clips[0] as { gainAutomation?: { points: readonly AutomationPoint[] } }).gainAutomation!.points;
    expect(read()[0]).toMatchObject({ curve: -0.7 });
    project.undo();
    expect((project.tracks[0].clips[0] as { gainAutomation?: unknown }).gainAutomation).toBeUndefined();
    project.dispose();
  });
});

describe("cuts keep the bend", () => {
  test("ripple delete leaves points before and after as they were, and carries a cut bend on within 1%", () => {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("A", "audio");
    project.addAudioClip(track.id, { sampleRate: 100, channels: [new Float32Array(5000).fill(0.5)] }, 0);
    project.setVolumeAutomation(track.id, bentUp(0.8));
    const original = curveOf(project);
    // 25 s to 30 s lies inside the second (bent) segment: the points after it keep their curves.
    project.rippleDelete({ startSeconds: 25, endSeconds: 30 });
    const after = curveOf(project);
    expect(project.tracks[0].volumeAutomation.find((point) => point.time === 0)?.curve).toBe(0.8);
    for (let t = 0; t < 25; t += 0.05) expect(Math.abs(after.valueAt(t) - original.valueAt(t))).toBeLessThan(0.01);
    for (let t = 25; t < 35; t += 0.05) expect(Math.abs(after.valueAt(t) - original.valueAt(t + 5))).toBeLessThan(0.01);
    project.dispose();
  });

  test("ripple delete across several bent segments, at the ends of one, and of the segment before", () => {
    for (const [start, end] of [
      [5, 12],
      [10, 30],
      [20, 25],
      [2, 38],
    ]) {
      const project = new Project({ bpm: 60 });
      const track = project.addTrack("A", "audio");
      project.addAudioClip(track.id, { sampleRate: 100, channels: [new Float32Array(5000).fill(0.5)] }, 0);
      project.setVolumeAutomation(track.id, bentUp(-0.9));
      const original = curveOf(project);
      project.rippleDelete({ startSeconds: start, endSeconds: end });
      const after = curveOf(project);
      const length = end - start;
      for (let t = 0; t < start - 0.01; t += 0.05)
        expect(Math.abs(after.valueAt(t) - original.valueAt(t)), `${start}-${end} at ${t}`).toBeLessThan(0.01);
      for (let t = start + 0.01; t < 45 - length; t += 0.05)
        expect(Math.abs(after.valueAt(t) - original.valueAt(t + length)), `${start}-${end} at ${t}`).toBeLessThan(0.012);
      project.dispose();
    }
  });

  test("copyRange keeps the bend of the copy and of what follows", () => {
    const project = new Project({ bpm: 60 });
    const track = project.addTrack("A", "audio");
    project.addAudioClip(track.id, { sampleRate: 100, channels: [new Float32Array(5000).fill(0.5)] }, 0);
    project.setVolumeAutomation(track.id, bentUp(0.7));
    const original = curveOf(project);
    const receipt = project.applyEdits({
      expectedVersion: project.cells.version.value,
      label: "Copy",
      ops: [{ type: "copyRange", range: { startBeat: 10, endBeat: 30 }, atBeat: 5, placement: "insert", as: "copy" }],
    });
    expect(receipt.status).toBe("applied");
    const after = curveOf(project);
    // 10..30 s now also plays at 5..25 s; what was after 5 s moves 20 s later.
    for (let t = 5; t < 25; t += 0.05) expect(Math.abs(after.valueAt(t) - original.valueAt(t + 5)), `copy at ${t}`).toBeLessThan(0.012);
    for (let t = 25; t < 60; t += 0.05) expect(Math.abs(after.valueAt(t) - original.valueAt(t - 20)), `later at ${t}`).toBeLessThan(0.012);
    project.dispose();
  });
});

describe("controller lanes with a bend", () => {
  const lane = (curve: number) =>
    normalizeControllerLane({
      expression: "channelController",
      channel: 0,
      controller: 1,
      points: [
        { time: 0, value: 0, shape: "linear", curve },
        { time: 8, value: 127, shape: "hold", curve: 0.5 },
      ],
    });

  test("the lane keeps a curve on a linear point only, refuses a bad one, and its events and value follow the bend", () => {
    const bent = lane(1);
    expect(bent.points[0]).toStrictEqual({ time: 0, value: 0, shape: "linear", curve: 1 });
    expect(bent.points[1]).toStrictEqual({ time: 8, value: 127, shape: "hold" });
    expect(() => lane(1.5)).toThrow(RangeError);
    const straight = controllerEvents("channelController", lane(0).points);
    const events = controllerEvents("channelController", bent.points);
    // A rising bend (curve 1) is above the straight ramp everywhere in the middle.
    expect(controllerValueAt("channelController", bent.points, 2)).toBeGreaterThan(controllerValueAt("channelController", lane(0).points, 2)!);
    expect(controllerValueAt("channelController", bent.points, 4)).toBe(Math.round(127 * 0.5 ** 0.125));
    expect(events.length).toBeGreaterThan(0);
    expect(straight.at(-1)).toEqual(events.at(-1));
  });

  test("delete and insert keep the bend of the points around the cut", () => {
    const points = lane(0.8).points;
    const cut = controllerPointsAfterDelete("channelController", points, 2, 5);
    for (const beat of [0.5, 1, 1.9])
      expect(controllerValueAt("channelController", cut, beat)).toBe(controllerValueAt("channelController", points, beat));
    for (const beat of [2.5, 4, 5]) {
      const was = controllerValueAt("channelController", points, beat + 3)!;
      expect(Math.abs(controllerValueAt("channelController", cut, beat)! - was)).toBeLessThanOrEqual(2);
    }
    const inserted = controllerPointsAfterInsert("channelController", points, 1, 3, 8);
    for (const beat of [1.5, 2.5])
      expect(
        Math.abs(controllerValueAt("channelController", inserted, beat + 7)! - controllerValueAt("channelController", points, beat)!),
      ).toBeLessThanOrEqual(2);
  });

  test("the project stores the lane's bend and the plug-in lane events follow it", () => {
    const project = new Project({ bpm: 120 });
    const keys = project.addTrack("Keys", "midi");
    project.addMidiClip(keys.id, { notes: [], duration: 8 }, 0);
    project.setControllerLane(keys.id, lane(0.6));
    expect(project.tracks[0].controllerLanes[0].points[0].curve).toBe(0.6);
    project.dispose();
    const events = laneEvents(
      [
        { time: 0, value: 0, shape: "linear", curve: 1 },
        { time: 1, value: 1, shape: "hold" },
      ],
      0,
    );
    // The first 10 ms already moved a long way: the steep start is on the staircase.
    expect(events[1].value).toBeGreaterThan(0.2);
    expect(events.at(-1)).toEqual({ when: 1, value: 1 });
    expect(events.every((event, i) => i === 0 || event.when > events[i - 1].when)).toBe(true);
  });
});

describe("DAWproject", () => {
  const archiveOf = (curve: number) => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("A", "audio");
    project.setVolumeAutomation(track.id, [
      { time: 0, value: 0.2, shape: "linear", curve },
      { time: 4, value: 1.4, shape: "hold" },
    ]);
    const keys = project.addTrack("Keys", "midi");
    project.addMidiClip(keys.id, { notes: [], duration: 8 }, 0);
    project.setControllerLane(keys.id, {
      expression: "channelController",
      channel: 0,
      controller: 1,
      points: [
        { time: 0, value: 0, shape: "linear", curve },
        { time: 8, value: 127, shape: "hold" },
      ],
    });
    return project;
  };
  const volumeRows = (xml: string) =>
    [
      ...xml
        .split('<Points id="')[1]
        .split("</Points>")[0]
        .matchAll(/time="([^"]+)" value="([^"]+)"/g),
    ].map((m) => [Number(m[1]), Number(m[2])]);

  test.each([1, -1, 0.5])("export densifies curve %d into straight points a plain reader plays within 1%", (curve) => {
    const project = archiveOf(curve);
    const saved = saveDawProject(project);
    const xml = strFromU8(unzipSync(saved)["project.xml"]);
    const rows = volumeRows(xml);
    expect(rows.length).toBeGreaterThan(3);
    expect(rows.length).toBeLessThanOrEqual(65);
    // Another DAW sees only the XML: read it as straight points (time in beats at 120 bpm: 2 beats per second).
    const plain = new AutomationCurve(
      rows.map(([beat, value], i) => ({ time: beat / 2, value, shape: i === rows.length - 1 ? ("hold" as const) : ("linear" as const) })),
    );
    expect(gap(plain, curveOf(project), 0, 4, 1.2)).toBeLessThan(0.01);
    // A file without our sidecar reads those points as they are; a reader of ours reads the bend back.
    const stripped = unzipSync(saved);
    delete stripped["audiorective/state.json"];
    const foreign = openDawProject(zipSync(stripped)).project;
    expect(foreign.tracks[0].volumeAutomation.length).toBe(rows.length);
    expect(foreign.tracks[0].volumeAutomation.some((point) => point.curve)).toBe(false);
    expect(gap(curveOf(foreign), curveOf(project), 0, 4, 1.2)).toBeLessThan(0.01);
    const opened = openDawProject(saved).project;
    expect(opened.tracks[0].volumeAutomation).toEqual(project.tracks[0].volumeAutomation);
    expect(opened.tracks.find((track) => track.name === "Keys")!.controllerLanes[0].points[0].curve).toBe(curve);
    // Saving what was opened gives the same file content.
    expect(strFromU8(unzipSync(saveDawProject(opened))["project.xml"])).toBe(xml);
    opened.dispose();
    foreign.dispose();
    project.dispose();
  });

  test("a file edited elsewhere keeps its own points: the bend is used only while the file still holds what was written", () => {
    const project = archiveOf(0.7);
    const files = unzipSync(saveDawProject(project));
    files["project.xml"] = strToU8(
      strFromU8(files["project.xml"]).replace(/(<Points id="[^"]*-automation"[\s\S]*?<RealPoint time="[^"]+" value=")([^"]+)"/, '$10.9"'),
    );
    const opened = openDawProject(zipSync(files)).project;
    expect(opened.tracks[0].volumeAutomation.some((point) => point.curve)).toBe(false);
    expect(opened.tracks[0].volumeAutomation[0].value).toBeCloseTo(0.9, 6);
    opened.dispose();
    project.dispose();
  });

  test("a straight curve writes what it always did, and the portability report names the loss only for a bend", () => {
    const straight = archiveOf(0);
    const xml = strFromU8(unzipSync(saveDawProject(straight))["project.xml"]);
    expect(volumeRows(xml)).toEqual([
      [0, 0.2],
      [8, 1.4],
    ]);
    expect(portabilityReport(straight).limitations.join(" ")).not.toContain("bent automation");
    const bent = archiveOf(0.5);
    expect(portabilityReport(bent).limitations.join(" ")).toContain("bent automation segment");
    straight.dispose();
    bent.dispose();
    // MidiClip is only imported so the clip above stays typed.
    expect(typeof MidiClip).toBe("function");
  });
});
