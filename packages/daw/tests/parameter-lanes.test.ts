import { describe, expect, test } from "vitest";
import { Project, mixerDeviceId, openDawProject, rackDeviceId, saveDawProject, splitMixerDeviceId, type ParameterLane } from "../src";
import { mergeGestureSpan } from "../src/gesture";
import { WEBCLAP_LANE_STEP_SECONDS, laneEvents } from "../src/lane-targets";

/**
 * Lanes of every automatable value: built-in rack effects, WebCLAP devices and the track mixer. The model rules (what a lane takes, what it follows, what moves it) are pure.
 */
const filter = { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 } as const;
const delay = { id: "dl", type: "delay", enabled: true, wet: 0.5, delayTime: 0.25, feedback: 0.3 } as const;
const eq = {
  id: "eq",
  type: "eq",
  enabled: true,
  wet: 1,
  bands: [
    { frequency: 100, gain: 0, q: 1 },
    { frequency: 1000, gain: 0, q: 1 },
  ],
} as const;
const ramp = (to: number, from = 0) => [
  { time: 0, value: from, shape: "linear" as const },
  { time: 4, value: to, shape: "linear" as const },
];

function song() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  const bus = project.addTrack("Reverb", "bus");
  const other = project.addTrack("Drums", "audio");
  project.setTrackEffects(track.id, [filter, delay, eq]);
  project.setTrackRouting(track.id, { outputBusId: null, sends: [{ busId: bus.id, gain: 0.5 }] });
  const device = project.addDevice(track.id, {
    kind: "webclap",
    pluginId: "com.example.synth",
    name: "Synth",
    vendor: "v",
    version: "1",
    bundleUrl: "/synth.wclap",
    parameters: [
      { id: "3", name: "Cutoff", min: 0, max: 127, default: 64, value: 64, step: 1 },
      { id: "9", name: "Detune", min: -1, max: 1, default: 0, value: 0 },
    ],
  });
  return { project, track, bus, other, device, mixer: mixerDeviceId(track.id), at: (slot: string) => rackDeviceId(track.id, slot) };
}
const lanes = (project: Project, index = 0) => project.tracks[index].parameterAutomation;
const ids = (project: Project) => lanes(project).map((lane) => `${lane.deviceId} ${lane.parameterId}`);
/** The lanes as one comparable string, in a fixed order: Undo puts a restored lane after the others, so the order of two states can differ. */
const laneSet = (project: Project) =>
  JSON.stringify([...lanes(project)].sort((a, b) => `${a.deviceId} ${a.parameterId}`.localeCompare(`${b.deviceId} ${b.parameterId}`)));

describe("the mixer device id", () => {
  test("joins the track and ::mixer, and splits back", () => {
    expect(mixerDeviceId("track1")).toBe("track1::mixer");
    expect(splitMixerDeviceId("track1::mixer")).toEqual({ trackId: "track1" });
    expect(splitMixerDeviceId("track1:slot")).toBeUndefined();
    expect(splitMixerDeviceId("::mixer")).toBeUndefined();
    expect(splitMixerDeviceId("a:b::mixer")).toBeUndefined();
  });
});

describe("a lane on each kind of target", () => {
  test("a built-in rack effect: filter, delay and equalizer parameters, wet included; add, replace, remove", () => {
    const { project, at } = song();
    const wanted: Array<[string, string, number, number]> = [
      [at("lp"), "frequency", 200, 8000],
      [at("lp"), "q", 1, 5],
      [at("lp"), "wet", 1, 0.25],
      [at("dl"), "delayTime", 0.1, 0.5],
      [at("dl"), "feedback", 0, 0.9],
      [at("dl"), "wet", 0.5, 0.1],
      [at("eq"), "band1.gain", 0, -12],
      [at("eq"), "band0.frequency", 100, 400],
      [at("eq"), "band1.q", 1, 4],
      [at("eq"), "wet", 1, 0.5],
    ];
    for (const [deviceId, parameterId, from, to] of wanted)
      project.edit(`Lane ${parameterId}`, () => project.setParameterAutomation(deviceId, parameterId, ramp(to, from)));
    expect(lanes(project)).toHaveLength(wanted.length);
    expect(lanes(project)[0]).toEqual({
      deviceId: at("lp"),
      parameterId: "frequency",
      points: [expect.anything(), { time: 4, value: 8000, shape: "hold" }],
    });
    project.edit("Replace", () => project.setParameterAutomation(at("lp"), "frequency", [{ time: 1, value: 500, shape: "hold" }]));
    expect(lanes(project)[0].points).toEqual([{ time: 1, value: 500, shape: "hold" }]);
    project.edit("Remove", () => project.setParameterAutomation(at("lp"), "frequency", []));
    expect(lanes(project)).toHaveLength(wanted.length - 1);
    project.dispose();
  });

  test("a WebCLAP device: a parameter of its table, in its range", () => {
    const { project, device } = song();
    project.edit("Lane", () =>
      project.setParameterAutomation(device.id, "3", [
        { time: 0, value: 0, shape: "linear" },
        { time: 2, value: 127, shape: "hold" },
      ]),
    );
    expect(lanes(project)).toEqual([
      {
        deviceId: device.id,
        parameterId: "3",
        points: [
          { time: 0, value: 0, shape: "linear" },
          { time: 2, value: 127, shape: "hold" },
        ],
      },
    ]);
    expect(project.cells.history.value.undo).toBe("Lane");
    project.undo();
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("the track mixer: pan and the level of an existing send", () => {
    const { project, mixer, bus } = song();
    project.edit("Pan", () =>
      project.setParameterAutomation(mixer, "pan", [
        { time: 0, value: -1, shape: "linear" },
        { time: 4, value: 1, shape: "hold" },
      ]),
    );
    project.edit("Send", () =>
      project.setParameterAutomation(mixer, `send:${bus.id}`, [
        { time: 0, value: 0, shape: "linear" },
        { time: 4, value: 2, shape: "hold" },
      ]),
    );
    expect(ids(project)).toEqual([`${mixer} pan`, `${mixer} send:${bus.id}`]);
    expect(project.tracks[0].pan).toBe(0);
    project.dispose();
  });
});

describe("what a lane refuses", () => {
  test("values outside the parameter's range, with the range in the message", () => {
    const { project, at, mixer, bus, device } = song();
    expect(() => project.setParameterAutomation(mixer, "pan", [{ time: 0, value: 1.5, shape: "hold" }])).toThrow('values from -1 to 1 for "pan"');
    expect(() => project.setParameterAutomation(mixer, `send:${bus.id}`, [{ time: 0, value: -0.1, shape: "hold" }])).toThrow("values of 0 or more");
    expect(() => project.setParameterAutomation(at("eq"), "band0.gain", [{ time: 0, value: 30, shape: "hold" }])).toThrow("values from -24 to 24");
    expect(() => project.setParameterAutomation(at("lp"), "frequency", [{ time: 0, value: 10, shape: "hold" }])).toThrow("values from 20 to 20000");
    expect(() => project.setParameterAutomation(device.id, "3", [{ time: 0, value: 128, shape: "hold" }])).toThrow("values from 0 to 127");
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("a switch, an unknown parameter, an unknown device, the volume and a send that does not exist", () => {
    const { project, at, mixer, device, other } = song();
    const p = [{ time: 0, value: 0, shape: "hold" as const }];
    expect(() => project.setParameterAutomation(at("lp"), "enabled", p)).toThrow(
      'parameter "enabled" is a switch and cannot take an automation lane; set it with setDeviceParameter.',
    );
    expect(() => project.setParameterAutomation(at("lp"), "mode", p)).toThrow('parameter "mode" is a switch');
    expect(() => project.setParameterAutomation(at("dl"), "q", p)).toThrow(
      'Project effect "dl" has no parameter "q" to automate; it has "wet", "delayTime", "feedback".',
    );
    expect(() => project.setParameterAutomation(mixer, "volume", p)).toThrow(
      'the volume of "' + mixer + '" has its own curve; use setVolumeAutomation.',
    );
    expect(() => project.setParameterAutomation(mixer, "send:nope", p)).toThrow(`has no parameter "send:nope" to automate; it has "pan", "send:`);
    expect(() => project.setParameterAutomation(mixerDeviceId(other.id), "pan", p)).not.toThrow();
    expect(() => project.setParameterAutomation("ghost::mixer", "pan", p)).toThrow('needs an existing device; "ghost::mixer" does not exist');
    expect(() => project.setParameterAutomation(device.id, "77", p)).toThrow(`Project device "${device.id}" has no parameter "77" to automate.`);
    expect(() => project.setParameterAutomation(at("nope"), "wet", p)).toThrow("does not exist");
    project.dispose();
  });

  test("a WebCLAP device whose table is empty has no known range yet", () => {
    const { project, track } = song();
    const bare = project.addDevice(track.id, { kind: "webclap", pluginId: "x", name: "X", vendor: "", version: "", bundleUrl: "/x.wclap" });
    expect(() => project.setParameterAutomation(bare.id, "1", [{ time: 0, value: 0, shape: "hold" }])).toThrow("has no parameter table yet");
    project.dispose();
  });

  test("a parameter a rack macro drives, and a macro onto one that has a lane", () => {
    const { project, track, at } = song();
    project.setTrackRackPreset(track.id, {
      effects: [filter, delay, eq],
      macros: [{ id: "tone", value: 0, targets: [{ slotId: "lp", parameter: "frequency", min: 200, max: 4000 }] }],
    });
    expect(() => project.setParameterAutomation(at("lp"), "frequency", [{ time: 0, value: 300, shape: "hold" }])).toThrow(
      'Project effect parameter "frequency" is driven by macro "tone" and cannot take an automation lane',
    );
    project.setParameterAutomation(at("lp"), "q", [{ time: 0, value: 2, shape: "hold" }]);
    expect(() =>
      project.setTrackRackPreset(track.id, {
        effects: [filter, delay, eq],
        macros: [{ id: "tone", value: 0, targets: [{ slotId: "lp", parameter: "q", min: 1, max: 4 }] }],
      }),
    ).toThrow('Project macro "tone" cannot drive effect parameter "q" of "lp" while it has an automation lane; remove the lane first.');
    project.dispose();
  });
});

describe("a lane follows its target", () => {
  test("removing a rack slot removes its lanes in the same edit, and Undo brings them back", () => {
    const { project, track, at } = song();
    project.setParameterAutomation(at("lp"), "frequency", ramp(5000, 100));
    project.setParameterAutomation(at("eq"), "band1.gain", ramp(6));
    const was = laneSet(project);
    project.edit("Remove filter", () => project.setTrackEffects(track.id, [delay, eq]));
    expect(ids(project)).toEqual([`${at("eq")} band1.gain`]);
    // An equalizer with one band no longer has band1.
    project.edit("Shrink eq", () => project.setTrackEffects(track.id, [delay, { ...eq, bands: [eq.bands[0]] }]));
    expect(lanes(project)).toEqual([]);
    project.undo();
    project.undo();
    expect(laneSet(project)).toBe(was);
    project.dispose();
  });

  test("changing a built-in slot's type removes its lane; keeping the type keeps it", () => {
    const { project, track, at } = song();
    project.setParameterAutomation(at("lp"), "wet", ramp(1, 0));
    project.setTrackEffects(track.id, [{ ...filter, frequency: 2000, wet: 0.2 }, delay, eq]);
    expect(lanes(project)).toHaveLength(1);
    project.setTrackEffects(track.id, [{ ...delay, id: "lp" }, eq]);
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("removing a WebCLAP device removes its lanes in the same edit, and Undo brings them back", () => {
    const { project, device } = song();
    project.setParameterAutomation(device.id, "9", ramp(1, -1));
    const was = laneSet(project);
    project.edit("Remove synth", () => project.removeDevice(device.id));
    expect(lanes(project)).toEqual([]);
    project.undo();
    expect(laneSet(project)).toBe(was);
    expect(project.tracks[0].devices).toHaveLength(1);
    project.redo();
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("removing a send (setTrackRouting) removes its level lane; pan stays; Undo brings it back", () => {
    const { project, track, mixer, bus } = song();
    project.setParameterAutomation(mixer, `send:${bus.id}`, ramp(2));
    project.setParameterAutomation(mixer, "pan", ramp(1, -1));
    const was = laneSet(project);
    project.edit("Drop send", () => project.setTrackRouting(track.id, { outputBusId: null, sends: [] }));
    expect(ids(project)).toEqual([`${mixer} pan`]);
    project.undo();
    expect(laneSet(project)).toBe(was);
    // A changed level keeps the lane; the send going away with its bus does not.
    project.setTrackRouting(track.id, { outputBusId: null, sends: [{ busId: bus.id, gain: 1 }] });
    expect(lanes(project)).toHaveLength(2);
    project.edit("Remove bus", () => project.removeTrack(bus.id));
    expect(ids(project)).toEqual([`${mixer} pan`]);
    project.undo();
    expect(lanes(project)).toHaveLength(2);
    project.dispose();
  });

  test("removing the track removes its lanes with it", () => {
    const { project, track, mixer } = song();
    project.setParameterAutomation(mixer, "pan", ramp(1, -1));
    project.removeTrack(track.id);
    expect(project.tracks.flatMap((item) => item.parameterAutomation)).toEqual([]);
    project.dispose();
  });
});

describe("a lane moves with ripple delete and an inserting copy, whatever it drives", () => {
  const long = (high: number, low = 0) => [
    { time: 0, value: low, shape: "hold" as const },
    { time: 30, value: high / 2, shape: "hold" as const },
    { time: 50, value: high, shape: "hold" as const },
  ];

  test("rippleDelete moves a rack, a WebCLAP and a mixer lane like the volume curve", () => {
    const { project, track, mixer, device, at, bus } = song();
    project.setVolumeAutomation(track.id, [
      { time: 0, value: 1, shape: "hold" },
      { time: 30, value: 0.5, shape: "hold" },
      { time: 50, value: 0.25, shape: "hold" },
    ]);
    project.setParameterAutomation(at("lp"), "frequency", long(4000, 100));
    project.setParameterAutomation(device.id, "3", long(100));
    project.setParameterAutomation(mixer, "pan", long(1, -1));
    project.setParameterAutomation(mixer, `send:${bus.id}`, long(2));
    project.edit("Cut", () => project.rippleDelete({ startSeconds: 10, endSeconds: 20 }));
    const volume = project.tracks[0].volumeAutomation.map((p) => p.time);
    expect(lanes(project)).toHaveLength(4);
    for (const lane of lanes(project)) expect(lane.points.map((p) => p.time)).toEqual(volume);
    expect(project.undo().status).toBe("applied");
    expect(lanes(project).map((lane) => lane.points.map((p) => p.time))).toEqual([
      [0, 30, 50],
      [0, 30, 50],
      [0, 30, 50],
      [0, 30, 50],
    ]);
    project.dispose();
  });

  test("an inserting copyRange moves them too", () => {
    const { project, mixer, device, at } = song();
    project.setParameterAutomation(at("dl"), "feedback", [
      { time: 0, value: 0, shape: "hold" },
      { time: 4, value: 0.5, shape: "hold" },
    ]);
    project.setParameterAutomation(device.id, "9", [
      { time: 0, value: 0, shape: "hold" },
      { time: 4, value: 1, shape: "hold" },
    ]);
    project.setParameterAutomation(mixer, "pan", [
      { time: 0, value: 0, shape: "hold" },
      { time: 4, value: 1, shape: "hold" },
    ]);
    const receipt = project.applyEdits({
      expectedVersion: project.cells.version.value,
      label: "Insert",
      ops: [{ type: "copyRange", range: { startBeat: 2, endBeat: 4 }, atBeat: 4, placement: "insert", as: "copy" }],
    });
    expect(receipt.status).toBe("applied");
    for (const lane of lanes(project)) expect(lane.points.at(-1)).toMatchObject({ time: 5 });
    project.dispose();
  });
});

describe("the setParameterAutomation operation for every target", () => {
  const apply = (project: Project, ops: unknown[]) =>
    project.applyEdits({ expectedVersion: project.cells.version.value, label: "Lanes", ops: ops as never });

  test("takes a rack effect, a plug-in and a mixer, in one Undo step", () => {
    const { project, at, device, mixer, bus } = song();
    const receipt = apply(project, [
      {
        type: "setParameterAutomation",
        deviceId: at("lp"),
        parameterId: "frequency",
        points: [
          { atSeconds: 0, value: 200 },
          { atBeat: 4, value: 2000 },
        ],
      },
      { type: "setParameterAutomation", deviceId: device.id, parameterId: "3", points: [{ atSeconds: 1, value: 10, shape: "hold" }] },
      { type: "setParameterAutomation", deviceId: mixer, parameterId: "pan", points: [{ atSeconds: 0, value: -0.5 }] },
      { type: "setParameterAutomation", deviceId: mixer, parameterId: `send:${bus.id}`, points: [{ atSeconds: 0, value: 0.2 }] },
    ]);
    expect(receipt.status).toBe("applied");
    expect(lanes(project)).toHaveLength(4);
    project.undo();
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });

  test("rejects what the model rejects, with the op index", () => {
    const { project, at, mixer, device } = song();
    const cases: Array<[unknown, string, string]> = [
      [
        { type: "setParameterAutomation", deviceId: "ghost::mixer", parameterId: "pan", points: [] },
        "device-not-found",
        'Device "ghost::mixer" does not exist',
      ],
      [{ type: "setParameterAutomation", deviceId: mixer, parameterId: "volume", points: [] }, "edit-failed", "use setVolumeAutomation"],
      [
        { type: "setParameterAutomation", deviceId: mixer, parameterId: "pan", points: [{ atSeconds: 0, value: 2 }] },
        "edit-failed",
        "values from -1 to 1",
      ],
      [{ type: "setParameterAutomation", deviceId: at("lp"), parameterId: "mode", points: [] }, "edit-failed", "is a switch"],
      [
        { type: "setParameterAutomation", deviceId: device.id, parameterId: "3", points: [{ atSeconds: 0, value: 500 }] },
        "edit-failed",
        "values from 0 to 127",
      ],
    ];
    for (const [op, code, text] of cases) {
      const receipt = apply(project, [op]);
      expect(receipt).toMatchObject({ status: "rejected", code, opIndex: 0 });
      if (receipt.status === "rejected") expect(receipt.reason).toContain(text);
    }
    expect(lanes(project)).toEqual([]);
    project.dispose();
  });
});

describe("a direct send level write", () => {
  test("makes no version and no Undo step outside an edit, and is one inside it", () => {
    const { project, track, bus } = song();
    const version = project.cells.version.value;
    const revision = project.cells.revision.value;
    project.setTrackSendGain(track.id, bus.id, 0.8);
    expect(project.tracks[0].routing.sends).toEqual([{ busId: bus.id, gain: 0.8 }]);
    expect(project.cells.version.value).toBe(version);
    expect(project.cells.revision.value).toBeGreaterThan(revision);
    expect(project.cells.history.value.undo).toBeUndefined?.();
    project.edit("Send", () => project.setTrackSendGain(track.id, bus.id, 0.3));
    expect(project.cells.history.value.undo).toBe("Send");
    expect(() => project.setTrackSendGain(track.id, "ghost", 1)).toThrow("Project send gain needs an existing send and a non-negative value.");
    expect(() => project.setTrackSendGain(track.id, bus.id, -1)).toThrow(RangeError);
    project.dispose();
  });
});

describe("lanes in a .dawproject file", () => {
  test("every kind is saved and reopened equal; a file without them opens unchanged", () => {
    const { project, track, at, device, mixer, bus } = song();
    const plain = openDawProject(saveDawProject(project));
    expect(plain.project.tracks.find((item) => item.id === track.id)!.parameterAutomation).toEqual([]);
    plain.project.dispose();
    project.setParameterAutomation(at("eq"), "band0.gain", ramp(6, -6));
    project.setParameterAutomation(at("dl"), "wet", ramp(1));
    project.setParameterAutomation(device.id, "3", ramp(100));
    project.setParameterAutomation(mixer, "pan", ramp(1, -1));
    project.setParameterAutomation(mixer, `send:${bus.id}`, ramp(2));
    const saved = saveDawProject(project);
    const opened = openDawProject(saved);
    expect(opened.warnings).toEqual([]);
    const reopened = opened.project.tracks.find((item) => item.id === track.id)!;
    expect(JSON.stringify(reopened.parameterAutomation)).toBe(JSON.stringify(lanes(project)));
    expect(reopened.parameterAutomation as readonly ParameterLane[]).toHaveLength(5);
    project.dispose();
    opened.project.dispose();
  });
});

describe("the timed values of a WebCLAP lane", () => {
  const pts = (list: Array<[number, number, ("linear" | "hold")?]>) =>
    list.map(([time, value, shape]) => ({ time, value, shape: shape ?? ("linear" as const) }));

  test("a ramp is a value every step, the first and the last exactly", () => {
    const events = laneEvents(
      pts([
        [0, 0],
        [0.05, 5, "hold"],
      ]),
      10,
    );
    expect(events.map(({ when }) => Number(when.toFixed(6)))).toEqual([10, 10.01, 10.02, 10.03, 10.04, 10.05]);
    expect(events.map(({ value }) => Number(value.toFixed(6)))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(WEBCLAP_LANE_STEP_SECONDS).toBe(0.01);
  });

  test("a hold segment is one value, and a repeated value is not sent again", () => {
    expect(
      laneEvents(
        pts([
          [0, 3, "hold"],
          [1, 3, "hold"],
          [2, 4, "hold"],
        ]),
        0,
      ),
    ).toEqual([
      { when: 0, value: 3 },
      { when: 2, value: 4 },
    ]);
  });

  test("a stepped value is fitted by `snap`, so a staircase repeats nothing", () => {
    const events = laneEvents(
      pts([
        [0, 0],
        [0.1, 1, "hold"],
      ]),
      0,
      Math.round,
    );
    expect(events).toEqual(
      [
        { when: 0, value: 0 },
        { when: expect.closeTo(0.05, 6), value: 1 },
        { when: 0.1, value: 1 },
      ].filter((_, index) => index !== 2),
    );
  });
});

describe("what a gesture writes over a lane", () => {
  const lane = (list: Array<[number, number]>) => list.map(([time, value]) => ({ time, value, shape: "linear" as const }));

  test("replaces the points inside the recorded span and keeps the ones outside", () => {
    const merged = mergeGestureSpan(
      lane([
        [0, 0],
        [1, 1],
        [2, 2],
        [3, 3],
        [4, 4],
      ]),
      [
        { time: 1.5, value: 9 },
        { time: 2.5, value: 8 },
      ],
    );
    expect(merged).toEqual(
      lane([
        [0, 0],
        [1, 1],
        [1.5, 9],
        [2.5, 8],
        [3, 3],
        [4, 4],
      ]),
    );
  });

  test("the span's own ends are replaced, and samples at one time collapse to the last", () => {
    expect(
      mergeGestureSpan(
        lane([
          [1, 1],
          [2, 2],
        ]),
        [
          { time: 2, value: 5 },
          { time: 2, value: 7 },
        ],
      ),
    ).toEqual(
      lane([
        [1, 1],
        [2, 7],
      ]),
    );
    expect(
      mergeGestureSpan(
        [],
        [
          { time: 0, value: 1 },
          { time: 0, value: 2 },
        ],
      ),
    ).toEqual(lane([[0, 2]]));
  });
});
