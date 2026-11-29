import { describe, expect, test } from "vitest";
import { Project, defineGenerator, generatorDeviceId, openDawProject, saveDawProject, splitGeneratorDeviceId } from "../src";
import { hash01 } from "@audiorective/core";
import { checkGeneratedNotes, generatorRandom } from "../src/generator";
import { applyAndUndo, fingerprint, reject, version } from "./edit-ops-support";

const melody = defineGenerator({
  id: "test.melody",
  name: "Melody",
  parameters: [
    { id: "density", name: "Density", min: 0, max: 1, default: 0.5 },
    { id: "octave", name: "Octave", min: -2, max: 2, default: 0, step: 1 },
  ],
  generate: ({ fromBeat, values, random }) =>
    random(fromBeat) < values.density ? [{ pitch: 60 + 12 * values.octave, velocity: 0.8, start: fromBeat, duration: 0.5 }] : [],
});
const other = defineGenerator({
  id: "test.other",
  name: "Other",
  parameters: [{ id: "density", name: "Density", min: 0, max: 1, default: 0.5 }],
  generate: () => [],
});

function song() {
  const project = new Project({ bpm: 120 });
  const keys = project.addTrack("Keys", "midi");
  const audio = project.addTrack("Audio", "audio");
  return { project, keys, audio, device: generatorDeviceId(keys.id) };
}
const ramp = [
  { time: 0, value: 0, shape: "linear" as const },
  { time: 4, value: 1, shape: "linear" as const },
];

describe("defineGenerator", () => {
  test("builds valid settings from defaults, a seed and values", () => {
    expect(melody.settings()).toEqual({
      generator: "test.melody",
      seed: 0,
      parameters: [
        { id: "density", name: "Density", min: 0, max: 1, default: 0.5, value: 0.5 },
        { id: "octave", name: "Octave", min: -2, max: 2, default: 0, step: 1, value: 0 },
      ],
    });
    const set = melody.settings({ seed: 7, values: { density: 0.25 } });
    expect(set.seed).toBe(7);
    expect(set.parameters[0].value).toBe(0.25);
    expect(Object.isFrozen(melody) && Object.isFrozen(set) && Object.isFrozen(set.parameters)).toBe(true);
  });

  test("refuses a definition or settings that are not valid", () => {
    const parameters = [{ id: "a", name: "A", min: 0, max: 1, default: 0 }];
    const generate = () => [];
    expect(() => defineGenerator({ id: " ", name: "x", parameters, generate })).toThrow(RangeError);
    expect(() => defineGenerator({ id: "x", name: "x", parameters, generate: undefined as never })).toThrow(TypeError);
    expect(() => defineGenerator({ id: "x", name: "x", parameters: [...parameters, parameters[0]], generate })).toThrow(/unique IDs/);
    expect(() => defineGenerator({ id: "x", name: "x", parameters: [{ ...parameters[0], id: "a:b" }], generate })).toThrow(RangeError);
    expect(() => defineGenerator({ id: "x", name: "x", parameters: [{ ...parameters[0], default: 2 }], generate })).toThrow(RangeError);
    expect(() => melody.settings({ values: { density: 2 } })).toThrow(RangeError);
    expect(() => melody.settings({ values: { nope: 1 } })).toThrow(/no parameter "nope"/);
    expect(() => melody.settings({ seed: Number.NaN })).toThrow(RangeError);
  });

  test("request.random is a repeatable number in [0, 1) from the seed and the key", () => {
    const random = generatorRandom(5);
    expect(random("a")).toBe(random("a"));
    expect(random(3)).toBe(hash01(5, 3));
    expect(random("a")).not.toBe(random("b"));
    expect(generatorRandom(6)("a")).not.toBe(random("a"));
    for (let key = 0; key < 200; key++) {
      expect(random(key)).toBeGreaterThanOrEqual(0);
      expect(random(key)).toBeLessThan(1);
    }
  });

  test("checks the notes a generator returns, keeps the valid ones and names the rest", () => {
    const good = { pitch: 60, velocity: 1, start: 2.5, duration: 1 };
    const { notes, problems } = checkGeneratedNotes(
      [
        good,
        { ...good, pitch: 60.5 },
        { ...good, velocity: 0 },
        { ...good, start: 3 },
        { ...good, start: 1.9 },
        { ...good, duration: 17 },
        { ...good, duration: 0 },
        null,
      ],
      2,
      3,
    );
    expect(notes).toEqual([good]);
    expect(problems).toHaveLength(7);
    expect(checkGeneratedNotes({}, 0, 1).problems[0]).toMatch(/must return an array/);
  });

  test("names a generator device by its track", () => {
    expect(generatorDeviceId("track1")).toBe("track1::generator");
    expect(splitGeneratorDeviceId("track1::generator")).toEqual({ trackId: "track1" });
    expect(splitGeneratorDeviceId("track1::mixer")).toBeUndefined();
    expect(splitGeneratorDeviceId("a:b::generator")).toBeUndefined();
  });
});

describe("Project.setTrackGenerator", () => {
  test("every track starts without one", () => {
    const { project, keys, audio } = song();
    expect(keys.generator).toBeNull();
    expect(audio.generator).toBeNull();
    project.dispose();
  });

  test("is one Undo step with a new version, and the same settings change nothing", () => {
    const { project, keys } = song();
    const v0 = project.cells.version.value;
    project.edit("Generate", () => project.setTrackGenerator(keys.id, melody.settings({ seed: 3 })));
    expect(project.tracks[0].generator).toEqual(melody.settings({ seed: 3 }));
    const v1 = project.cells.version.value;
    expect(v1).not.toBe(v0);
    project.edit("Same", () => project.setTrackGenerator(keys.id, melody.settings({ seed: 3 })));
    expect(project.cells.version.value).toBe(v1);
    expect(project.cells.history.value.undo).toBe("Generate");
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].generator).toBeNull();
    expect(project.redo().status).toBe("applied");
    expect(project.tracks[0].generator?.seed).toBe(3);
    project.edit("Remove", () => project.setTrackGenerator(keys.id, null));
    expect(project.tracks[0].generator).toBeNull();
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].generator?.seed).toBe(3);
    project.dispose();
  });

  test("needs a MIDI track and valid settings; null is accepted anywhere", () => {
    const { project, keys, audio } = song();
    expect(() => project.setTrackGenerator(audio.id, melody.settings())).toThrow(/MIDI track/);
    expect(() => project.setTrackGenerator("nope", melody.settings())).toThrow(/existing track/);
    expect(() => project.setTrackGenerator(keys.id, { ...melody.settings(), generator: "" })).toThrow(RangeError);
    expect(() => project.setTrackGenerator(keys.id, { ...melody.settings(), seed: Infinity })).toThrow(RangeError);
    const bad = melody.settings();
    expect(() => project.setTrackGenerator(keys.id, { ...bad, parameters: [{ ...bad.parameters[0], value: 3 }] })).toThrow(RangeError);
    const v = version(project);
    project.setTrackGenerator(audio.id, null);
    expect(version(project)).toBe(v);
    project.dispose();
  });

  test("a value written with setDeviceParameter is no Undo step and no version, and joins an edit's step", () => {
    const { project, keys, device } = song();
    project.setTrackGenerator(keys.id, melody.settings());
    const v = project.cells.version.value;
    const undo = project.cells.history.value.undo;
    expect(project.setDeviceParameter(device, "density", 0.9)).toBe(0.9);
    expect(project.setDeviceParameter(device, "octave", 1.6)).toBe(2);
    expect(project.tracks[0].generator?.parameters.map((row) => row.value)).toEqual([0.9, 2]);
    expect(project.cells.version.value).toBe(v);
    expect(project.cells.history.value.undo).toBe(undo);
    expect(() => project.setDeviceParameter(device, "density", 2)).toThrow(RangeError);
    expect(() => project.setDeviceParameter(device, "nope", 1)).toThrow(/no parameter "nope"/);
    expect(() => project.setDeviceParameter(generatorDeviceId("nope"), "density", 1)).toThrow(/no generator/);

    project.edit("Tune", () => project.setDeviceParameter(device, "density", 0.1));
    expect(project.cells.version.value).not.toBe(v);
    expect(project.tracks[0].generator?.parameters[0].value).toBe(0.1);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].generator?.parameters[0].value).toBe(0.9);
    project.dispose();
  });
});

describe("generator parameter lanes", () => {
  test("accept a lane on a generator parameter, which is one Undo step, and reject what a lane cannot hold", () => {
    const { project, keys, audio, device } = song();
    expect(() => project.setParameterAutomation(device, "density", ramp)).toThrow(/no generator/);
    project.setTrackGenerator(keys.id, melody.settings());
    expect(project.parameterAutomationTarget(device, "density")).toEqual({ trackId: keys.id, min: 0, max: 1 });
    project.edit("Lane", () => project.setParameterAutomation(device, "density", ramp));
    expect(project.tracks[0].parameterAutomation).toEqual([
      { deviceId: device, parameterId: "density", points: [ramp[0], { ...ramp[1], shape: "hold" }] },
    ]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    expect(project.redo().status).toBe("applied");
    expect(() => project.setParameterAutomation(device, "nope", ramp)).toThrow(/no parameter "nope"/);
    expect(() => project.setParameterAutomation(device, "density", [{ time: 0, value: 2, shape: "hold" }])).toThrow(RangeError);
    expect(() => project.setParameterAutomation(generatorDeviceId(audio.id), "density", ramp)).toThrow(/does not exist/);
    project.dispose();
  });

  test("follow the generator: another definition, or none, removes them; a range that excludes a point is refused", () => {
    const { project, keys, device } = song();
    project.setTrackGenerator(keys.id, melody.settings());
    project.setParameterAutomation(device, "density", ramp);
    project.setParameterAutomation(device, "octave", [{ time: 0, value: 2, shape: "hold" }]);
    expect(project.tracks[0].parameterAutomation).toHaveLength(2);
    // Same definition, new values and a seed: the lanes stay.
    project.setTrackGenerator(keys.id, melody.settings({ seed: 9, values: { density: 0.1 } }));
    expect(project.tracks[0].parameterAutomation).toHaveLength(2);
    // A table whose range excludes a point.
    const tight = melody.settings();
    expect(() =>
      project.setTrackGenerator(keys.id, { ...tight, parameters: [{ ...tight.parameters[0], max: 0.5, value: 0.5 }, tight.parameters[1]] }),
    ).toThrow(/cannot change its range/);
    // A table that drops a parameter drops its lane.
    project.edit("Narrow", () => project.setTrackGenerator(keys.id, { ...tight, parameters: [tight.parameters[0]] }));
    expect(project.tracks[0].parameterAutomation.map((lane) => lane.parameterId)).toEqual(["density"]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].parameterAutomation).toHaveLength(2);
    project.edit("Swap", () => project.setTrackGenerator(keys.id, other.settings()));
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].parameterAutomation).toHaveLength(2);
    project.edit("Remove", () => project.setTrackGenerator(keys.id, null));
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].parameterAutomation).toHaveLength(2);
    project.dispose();
  });
});

describe("the setTrackGenerator operation", () => {
  test("sets and removes a generator as one undoable step, and takes the parameter operations on its device", () => {
    const { project, keys, device } = song();
    applyAndUndo(project, [{ type: "setTrackGenerator", trackId: keys.id, generator: melody.settings({ seed: 4 }) }]);
    expect(project.tracks[0].generator?.seed).toBe(4);
    applyAndUndo(project, [{ type: "setDeviceParameter", deviceId: device, parameterId: "density", value: 0.75 }]);
    expect(project.tracks[0].generator?.parameters[0].value).toBe(0.75);
    applyAndUndo(project, [
      {
        type: "setParameterAutomation",
        deviceId: device,
        parameterId: "density",
        points: [
          { atBeat: 0, value: 0 },
          { atBeat: 8, value: 1 },
        ],
      },
    ]);
    expect(project.tracks[0].parameterAutomation).toHaveLength(1);
    applyAndUndo(project, [{ type: "setTrackGenerator", trackId: keys.id, generator: null }]);
    expect(project.tracks[0].generator).toBeNull();
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    project.dispose();
  });

  test("rejects a malformed generator, a missing track, a field it does not take and a device without a generator", () => {
    const { project, keys, audio } = song();
    expect(reject(project, { type: "setTrackGenerator", trackId: keys.id, generator: "x" })).toMatchObject({ code: "invalid-operation" });
    expect(reject(project, { type: "setTrackGenerator", trackId: keys.id, generator: { ...melody.settings(), extra: 1 } })).toMatchObject({
      code: "invalid-operation",
    });
    expect(reject(project, { type: "setTrackGenerator", trackId: "nope", generator: null })).toMatchObject({ code: "track-not-found" });
    expect(reject(project, { type: "setTrackGenerator", trackId: audio.id, generator: melody.settings() })).toMatchObject({ code: "edit-failed" });
    expect(reject(project, { type: "setTrackGenerator", trackId: keys.id, generator: null, seed: 1 })).toMatchObject({ code: "invalid-operation" });
    expect(reject(project, { type: "setDeviceParameter", deviceId: generatorDeviceId(keys.id), parameterId: "density", value: 1 })).toMatchObject({
      code: "device-not-found",
    });
    expect(
      reject(project, { type: "setParameterAutomation", deviceId: generatorDeviceId(keys.id), parameterId: "density", points: [] }),
    ).toMatchObject({
      code: "device-not-found",
    });
    project.dispose();
  });

  test("a snapshot keeps the generator and its lanes", () => {
    const { project, keys, device } = song();
    project.setTrackGenerator(keys.id, melody.settings({ seed: 2 }));
    project.setParameterAutomation(device, "density", ramp);
    const copy = project.snapshot();
    expect(fingerprint(copy)).toBe(fingerprint(project));
    expect(copy.tracks[0].generator).toEqual(project.tracks[0].generator);
    copy.dispose();
    project.dispose();
  });
});

describe("generators in a .dawproject file", () => {
  test("save and open keep each generator and its lanes; a file without generators opens unchanged", () => {
    const { project, keys, device } = song();
    const plain = openDawProject(saveDawProject(project));
    expect(plain.warnings).toEqual([]);
    expect(plain.project.tracks.map((track) => track.generator)).toEqual([null, null]);
    plain.project.dispose();

    project.setTrackGenerator(keys.id, melody.settings({ seed: 11, values: { density: 0.3, octave: -1 } }));
    project.setParameterAutomation(device, "density", ramp);
    const opened = openDawProject(saveDawProject(project));
    expect(opened.warnings).toEqual([]);
    const reopened = opened.project.tracks.find((track) => track.id === keys.id)!;
    expect(JSON.stringify(reopened.generator)).toBe(JSON.stringify(project.tracks[0].generator));
    expect(JSON.stringify(reopened.parameterAutomation)).toBe(JSON.stringify(project.tracks[0].parameterAutomation));
    expect(opened.project.tracks.find((track) => track.id !== keys.id)!.generator).toBeNull();
    expect(JSON.stringify(openDawProject(saveDawProject(opened.project)).project.tracks[0].generator)).toBe(JSON.stringify(reopened.generator));
    project.dispose();
    opened.project.dispose();
  });
});
