import { describe, expect, test } from "vitest";
import { Project, defineEffect, openDawProject, effectDeviceId, saveDawProject, type ParameterLane, type CustomSlot } from "../src";

const fx = defineEffect({
  id: "demo.shaper",
  name: "Shaper",
  parameters: [
    { id: "drive", name: "Drive", min: 0, max: 10, default: 2 },
    { id: "mix", name: "Mix", min: -1, max: 1, default: 0 },
  ],
  create: () => {
    throw new Error("not built in a pure test");
  },
});

function song() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "audio");
  project.setTrackEffects(track.id, [
    { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 },
    fx.slot({ id: "shape" }),
  ]);
  return { project, track, id: effectDeviceId(track.id, "shape"), builtIn: effectDeviceId(track.id, "lp") };
}
const lanes = (project: Project) => project.tracks[0].parameterAutomation;
const ramp = [
  { time: 0, value: 0, shape: "linear" as const },
  { time: 4, value: 10, shape: "linear" as const },
];

describe("Project.setParameterAutomation", () => {
  test("starts empty on every track", () => {
    const project = new Project();
    expect(project.addTrack("A", "audio").parameterAutomation).toEqual([]);
    project.dispose();
  });

  test("sets, replaces and removes a lane, each one Undo step with a new version, and stores the last point as hold", () => {
    const { project, id } = song();
    const v0 = project.cells.version.value;
    project.edit("Add lane", () => project.setParameterAutomation(id, "drive", [ramp[1], ramp[0]]));
    expect(lanes(project)).toEqual([{ deviceId: id, parameterId: "drive", points: [ramp[0], { ...ramp[1], shape: "hold" }] }]);
    const v1 = project.cells.version.value;
    expect(v1).not.toBe(v0);
    expect(project.undo().status).toBe("applied");
    expect(lanes(project)).toEqual([]);
    expect(project.redo().status).toBe("applied");
    expect(lanes(project)).toHaveLength(1);

    project.edit("Replace lane", () => project.setParameterAutomation(id, "drive", [{ time: 1, value: 5, shape: "hold" }]));
    expect(lanes(project)[0].points).toEqual([{ time: 1, value: 5, shape: "hold" }]);
    expect(project.cells.version.value).not.toBe(v1);
    project.undo();
    expect(lanes(project)[0].points).toHaveLength(2);

    project.edit("Remove lane", () => project.setParameterAutomation(id, "drive", []));
    expect(lanes(project)).toEqual([]);
    expect(project.undo().status).toBe("applied");
    expect(lanes(project)).toHaveLength(1);
    project.dispose();
  });

  test("the same lane or removing an absent one changes nothing", () => {
    const { project, id } = song();
    project.setParameterAutomation(id, "drive", ramp);
    const version = project.cells.version.value;
    project.setParameterAutomation(id, "drive", ramp);
    project.setParameterAutomation(id, "mix", []);
    expect(project.cells.version.value).toBe(version);
    project.dispose();
  });

  test("two lanes are independent and one Undo reverts only its own", () => {
    const { project, id } = song();
    project.edit("Drive", () => project.setParameterAutomation(id, "drive", ramp));
    project.edit("Mix", () => project.setParameterAutomation(id, "mix", [{ time: 0, value: -1, shape: "hold" }]));
    project.edit("Clear mix", () => project.setParameterAutomation(id, "mix", []));
    expect(lanes(project).map((lane) => lane.parameterId)).toEqual(["drive"]);
    project.undo();
    expect(lanes(project).map((lane) => lane.parameterId)).toEqual(["drive", "mix"]);
    project.undo();
    project.undo();
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("rejects an unknown device, a switch, a WebCLAP device without a table, an unknown parameter and an invalid point", () => {
    const { project, track, id, builtIn } = song();
    const device = project.addDevice(track.id, { kind: "webclap", pluginId: "a", name: "A", vendor: "v", version: "1", bundleUrl: "/a.wclap" });
    const before = project.cells.version.value;
    expect(() => project.setParameterAutomation("nope:shape", "drive", ramp)).toThrow('needs an existing device; "nope:shape" does not exist');
    expect(() => project.setParameterAutomation("shape", "drive", ramp)).toThrow(`an effect is addressed as "${id}"`);
    expect(() => project.setParameterAutomation(builtIn, "enabled", ramp)).toThrow(
      'parameter "enabled" is a switch and cannot take an automation lane',
    );
    expect(() => project.setParameterAutomation(builtIn, "mode", ramp)).toThrow('parameter "mode" is a switch');
    expect(() => project.setParameterAutomation(device.id, "1", ramp)).toThrow(`Project device "${device.id}" has no parameter table yet`);
    expect(() => project.setParameterAutomation(id, "nope", ramp)).toThrow(
      'Project effect "shape" has no parameter "nope" to automate; it has "wet", "drive", "mix".',
    );
    expect(() => project.setParameterAutomation(id, "drive", [{ time: 0, value: 11, shape: "hold" }])).toThrow(
      'needs finite unique times and values from 0 to 10 for "drive"',
    );
    expect(() => project.setParameterAutomation(id, "drive", [{ time: 0, value: -0.1, shape: "hold" }])).toThrow(RangeError);
    expect(() => project.setParameterAutomation(id, "drive", [{ time: -1, value: 1, shape: "hold" }])).toThrow(RangeError);
    expect(() => project.setParameterAutomation(id, "drive", [{ time: 0, value: Infinity, shape: "hold" }])).toThrow(RangeError);
    expect(() => project.setParameterAutomation(id, "drive", [{ time: 0, value: 1, shape: "step" as never }])).toThrow(RangeError);
    expect(() =>
      project.setParameterAutomation(id, "drive", [
        { time: 1, value: 1, shape: "hold" },
        { time: 1, value: 2, shape: "hold" },
      ]),
    ).toThrow(RangeError);
    expect(project.cells.version.value).toBe(before);
    project.dispose();
  });

  test("setDeviceParameter on an automated parameter keeps the lane", () => {
    const { project, id } = song();
    project.setParameterAutomation(id, "drive", ramp);
    project.setDeviceParameter(id, "drive", 3);
    expect(lanes(project)).toHaveLength(1);
    project.dispose();
  });
});

describe("a lane follows its slot", () => {
  const withLane = () => {
    const made = song();
    made.project.setParameterAutomation(made.id, "drive", ramp);
    made.project.setParameterAutomation(made.id, "mix", [{ time: 2, value: 0.5, shape: "hold" }]);
    return made;
  };
  const shape = (over: Partial<CustomSlot> = {}): CustomSlot => ({ ...fx.slot({ id: "shape" }), ...over });
  const filter = { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 } as const;

  test("removing the slot removes its lanes in the same edit, and Undo brings both back", () => {
    const { project, track } = withLane();
    const was = JSON.stringify(project.tracks[0]);
    project.edit("Remove shaper", () => project.setTrackEffects(track.id, [filter]));
    expect(lanes(project)).toEqual([]);
    expect(project.undo().status).toBe("applied");
    expect(JSON.stringify(project.tracks[0])).toBe(was);
    expect(project.redo().status).toBe("applied");
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("changing the slot's effect removes its lanes; keeping the effect keeps them", () => {
    const { project, track } = withLane();
    project.setTrackEffects(track.id, [filter, shape({ wet: 0.5, enabled: false })]);
    expect(lanes(project)).toHaveLength(2);
    project.edit("Retype", () => project.setTrackEffects(track.id, [filter, shape({ effect: "demo.other" })]));
    expect(lanes(project)).toEqual([]);
    project.undo();
    expect(lanes(project)).toHaveLength(2);
    project.dispose();
  });

  test("a table edit that removes a parameter removes that lane only", () => {
    const { project, track } = withLane();
    const slot = shape();
    project.setTrackEffects(track.id, [filter, { ...slot, parameters: slot.parameters.filter((row) => row.id === "drive") }]);
    expect(lanes(project).map((lane) => lane.parameterId)).toEqual(["drive"]);
    project.dispose();
  });

  test("a table edit that narrows a range under existing points is rejected and changes nothing", () => {
    const { project, track } = withLane();
    const slot = shape();
    const narrow = (max: number) => ({
      ...slot,
      parameters: slot.parameters.map((row) => (row.id === "drive" ? { ...row, max, default: 1, value: 1 } : row)),
    });
    const version = project.cells.version.value;
    expect(() => project.setTrackEffects(track.id, [filter, narrow(8)])).toThrow(
      'Project effect "shape" parameter "drive" cannot change its range to 0..8 while its automation lane has 10 at 4 s; change or remove the lane first.',
    );
    expect(() => project.setTrackEffectPreset(track.id, { effects: [filter, narrow(8)] })).toThrow(RangeError);
    expect(project.cells.version.value).toBe(version);
    project.setTrackEffects(track.id, [filter, narrow(12)]);
    expect(lanes(project)).toHaveLength(2);
    project.dispose();
  });

  test("removing the track's effects through a preset drops the lanes", () => {
    const { project, track } = withLane();
    project.setTrackEffectPreset(track.id, { effects: [filter] });
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("Undo of a lane edit conflicts only with a later change to the same lane", () => {
    const { project, id } = withLane();
    project.edit("Clear drive", () => project.setParameterAutomation(id, "drive", []));
    project.edit("Move mix", () => project.setParameterAutomation(id, "mix", [{ time: 3, value: 0.1, shape: "hold" }]));
    // The newest step is the mix change; undoing it leaves the drive removal in place.
    expect(project.undo().status).toBe("applied");
    expect(lanes(project).map((lane) => lane.parameterId)).toEqual(["mix"]);
    expect(lanes(project)[0].points).toEqual([{ time: 2, value: 0.5, shape: "hold" }]);
    project.dispose();
  });
});

describe("a lane moves with ripple delete and an inserting copy", () => {
  const long = [
    { time: 0, value: 0, shape: "hold" as const },
    { time: 30, value: 5, shape: "hold" as const },
    { time: 50, value: 10, shape: "hold" as const },
  ];
  const volume = [
    { time: 0, value: 1, shape: "hold" as const },
    { time: 30, value: 0.5, shape: "hold" as const },
    { time: 50, value: 0.25, shape: "hold" as const },
  ];

  test("rippleDelete moves the lane exactly like the volume curve", () => {
    const { project, track, id } = song();
    project.setVolumeAutomation(track.id, volume);
    project.setParameterAutomation(id, "drive", long);
    project.edit("Cut", () => project.rippleDelete({ startSeconds: 10, endSeconds: 20 }));
    const moved = project.tracks[0];
    expect(moved.parameterAutomation[0].points.map((p) => p.time)).toEqual(moved.volumeAutomation.map((p) => p.time));
    expect(moved.parameterAutomation[0].points).toEqual([
      { time: 0, value: 0, shape: "hold" },
      { time: 10, value: 0, shape: "hold" },
      { time: 20, value: 5, shape: "hold" },
      { time: 40, value: 10, shape: "hold" },
    ]);
    expect(project.undo().status).toBe("applied");
    expect(lanes(project)[0].points).toEqual(long);
    project.dispose();
  });

  test("an inserting copyRange moves the lane like the volume curve", () => {
    const { project, track, id } = song();
    project.setVolumeAutomation(track.id, [
      { time: 0, value: 1, shape: "hold" },
      { time: 4, value: 0.5, shape: "hold" },
    ]);
    project.setParameterAutomation(id, "drive", [
      { time: 0, value: 0, shape: "hold" },
      { time: 4, value: 10, shape: "hold" },
    ]);
    const receipt = project.applyEdits({
      expectedVersion: project.cells.version.value,
      label: "Insert",
      ops: [{ type: "copyRange", range: { startBeat: 2, endBeat: 4 }, atBeat: 4, placement: "insert", as: "copy" }],
    });
    expect(receipt.status).toBe("applied");
    const [lane] = lanes(project);
    expect(lane.points.map((p) => p.time)).toEqual(project.tracks[0].volumeAutomation.map((p) => p.time));
    expect(lane.points.at(-1)).toEqual({ time: 5, value: 10, shape: "hold" });
    expect(project.undo().status).toBe("applied");
    expect(lanes(project)[0].points.map((p) => p.time)).toEqual([0, 4]);
    project.dispose();
  });
});

describe("the setParameterAutomation operation", () => {
  test("takes positions in beats or seconds and is one Undo step", () => {
    const { project, id } = song();
    const receipt = project.applyEdits({
      expectedVersion: project.cells.version.value,
      label: "Sweep",
      ops: [
        {
          type: "setParameterAutomation",
          deviceId: id,
          parameterId: "drive",
          points: [
            { atBeat: 0, value: 0 },
            { atSeconds: 1, value: 10, shape: "hold" },
          ],
        },
      ],
    });
    expect(receipt.status).toBe("applied");
    expect(lanes(project)[0].points).toEqual([
      { time: 0, value: 0, shape: "linear" },
      { time: 1, value: 10, shape: "hold" },
    ]);
    expect(project.cells.history.value.undo).toBe("Sweep");
    project.undo();
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("an invalid one is rejected with its opIndex and changes nothing", () => {
    const { project, id, builtIn } = song();
    const apply = (ops: unknown[]) => project.applyEdits({ expectedVersion: project.cells.version.value, label: "Bad", ops: ops as never });
    const good = { type: "setTrackName", trackId: project.tracks[0].id, name: "X" };
    const cases: Array<[unknown, string, string]> = [
      [{ type: "setParameterAutomation", deviceId: "x:y", parameterId: "drive", points: [] }, "device-not-found", 'Device "x:y" does not exist'],
      [
        { type: "setParameterAutomation", deviceId: builtIn, parameterId: "enabled", points: [] },
        "edit-failed",
        "is a switch and cannot take an automation lane",
      ],
      [{ type: "setParameterAutomation", deviceId: id, parameterId: "nope", points: [] }, "edit-failed", 'has no parameter "nope" to automate'],
      [
        { type: "setParameterAutomation", deviceId: id, parameterId: "drive", points: [{ atSeconds: 0, value: 99 }] },
        "edit-failed",
        "values from 0 to 10",
      ],
      [
        { type: "setParameterAutomation", deviceId: id, parameterId: "drive", points: [{ atSeconds: 0, value: 1, extra: 1 }] },
        "invalid-operation",
        "unknown field",
      ],
      [
        { type: "setParameterAutomation", deviceId: id, parameterId: "drive", points: [], extra: 1 },
        "invalid-operation",
        "allowed: type, deviceId, parameterId, points",
      ],
    ];
    for (const [op, code, text] of cases) {
      const receipt = apply([good, op]);
      expect(receipt).toMatchObject({ status: "rejected", code, opIndex: 1 });
      if (receipt.status === "rejected") expect(receipt.reason).toContain(text);
    }
    expect(project.tracks[0].name).toBe("Keys");
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });
});

describe("lanes in a .dawproject file", () => {
  test("save and open keep every lane, and a file without lanes opens with none", () => {
    const { project, track, id } = song();
    const plain = openDawProject(saveDawProject(project));
    expect(plain.warnings).toEqual([]);
    expect(plain.project.tracks[0].parameterAutomation).toEqual([]);
    plain.project.dispose();

    project.setParameterAutomation(id, "drive", ramp);
    project.setParameterAutomation(id, "mix", [
      { time: 0.5, value: -1, shape: "hold" },
      { time: 2, value: 1, shape: "hold" },
    ]);
    const opened = openDawProject(saveDawProject(project));
    expect(opened.warnings).toEqual([]);
    const reopened = opened.project.tracks.find((item) => item.id === track.id)!;
    expect(reopened.parameterAutomation).toEqual(lanes(project) as readonly ParameterLane[]);
    expect(JSON.stringify(reopened.parameterAutomation)).toBe(JSON.stringify(lanes(project)));
    expect(JSON.stringify(openDawProject(saveDawProject(opened.project)).project.tracks[0].parameterAutomation)).toBe(JSON.stringify(lanes(project)));
    project.dispose();
    opened.project.dispose();
  });
});
