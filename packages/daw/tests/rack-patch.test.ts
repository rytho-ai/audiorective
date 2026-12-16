import { describe, expect, test } from "vitest";
import { strFromU8, unzipSync, zipSync } from "fflate";
import type { Patch } from "@audiorective/rack";
import {
  Project,
  effectDeviceId,
  openDawProject,
  portabilityReport,
  patchDeviceId,
  rackSlot,
  saveDawProject,
  splitPatchDeviceId,
  type DeviceParameterRecord,
  type RackSlot,
} from "../src";
import { normalizeEffectPreset, normalizeEffects } from "../src/effect-preset";
import { effectSlotParameters } from "../src/device-parameters";

const patch = (gain = 1): Patch => ({
  version: 1,
  modules: [
    { id: "in", type: "audio-in" },
    { id: "amp", type: "amp", params: { gain } },
    { id: "out", type: "audio-out" },
  ],
  cables: [
    { from: "in.out", to: "amp.in" },
    { from: "amp.out", to: "out.in" },
  ],
});
const gainRow: DeviceParameterRecord = { id: "amp.gain", name: "Gain", min: 0, max: 4, default: 1, value: 99 };
const slot = (over: Partial<Parameters<typeof rackSlot>[0]> = {}): RackSlot => rackSlot({ id: "r", patch: patch(), parameters: [gainRow], ...over });

function song() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.setTrackEffects(track.id, [slot()]);
  return { project, track, device: effectDeviceId(track.id, "r") };
}
const rack = (project: Project) => project.tracks[0].effects[0] as RackSlot;

describe("rackSlot", () => {
  test("freezes the patch and makes every row's value the patch's value", () => {
    const made = slot({ patch: patch(2.5) });
    expect(made).toMatchObject({ id: "r", type: "rack", enabled: true, wet: 1 });
    expect(made.parameters).toEqual([{ id: "amp.gain", name: "Gain", min: 0, max: 4, default: 1, value: 2.5 }]);
    expect(Object.isFrozen(made.patch)).toBe(true);
    expect(Object.isFrozen(made.patch.modules[1].params)).toBe(true);
    // A param the patch leaves out takes the row's default.
    const bare = slot({ patch: { ...patch(), modules: patch().modules.map((m) => (m.id === "amp" ? { id: "amp", type: "amp" } : m)) } });
    expect(bare.parameters[0].value).toBe(1);
    expect(normalizeEffects([made])[0]).toEqual(made);
  });

  test("refuses a patch of the wrong shape, rows for modules it lacks, repeated rows and a value outside the range", () => {
    expect(() => slot({ patch: { version: 2 } as never })).toThrow(/invalid patch/);
    expect(() => slot({ parameters: [{ ...gainRow, id: "ghost.gain" }] })).toThrow('exposes "ghost.gain", but the patch has no module "ghost"');
    expect(() => slot({ parameters: [gainRow, gainRow] })).toThrow('exposes "amp.gain" twice');
    expect(() => slot({ parameters: [{ ...gainRow, id: "gain" }] })).toThrow(/parameter rows need an id/);
    expect(() => slot({ patch: patch(9) })).toThrow("outside its range 0 to 4");
  });
});

describe("a rack slot as an effect", () => {
  test("lists its rows after enabled and wet, and setDeviceParameter writes the patch and the row, one Undo step per value", () => {
    const { project, track, device } = song();
    expect(effectSlotParameters(rack(project)).map(({ id }) => id)).toEqual(["enabled", "wet", "amp.gain"]);
    project.edit("Gain", () => project.setDeviceParameter(device, "amp.gain", 0.25));
    expect(rack(project).patch.modules[1].params).toEqual({ gain: 0.25 });
    expect(rack(project).parameters[0].value).toBe(0.25);
    expect(() => project.setDeviceParameter(device, "amp.gain", 5)).toThrow(RangeError);
    expect(() => project.setDeviceParameter(device, "amp.nope", 1)).toThrow(/no parameter "amp.nope"/);
    project.undo();
    expect(rack(project).parameters[0].value).toBe(1);
    expect(project.tracks.find((item) => item.id === track.id)!.effects[0]).toMatchObject({ patch: patch(1) });
    project.redo();
    expect(rack(project).patch.modules[1].params).toEqual({ gain: 0.25 });
    project.dispose();
  });

  test("a macro and an automation lane can drive an exposed parameter, and not both", () => {
    const { project, track, device } = song();
    const mapping = { slotId: "r", parameter: "amp.gain", min: 0, max: 2 };
    project.setTrackEffectPreset(track.id, { effects: project.tracks[0].effects, macros: [{ id: "m", value: 0.5, targets: [mapping] }] });
    expect(() => project.setParameterAutomation(device, "amp.gain", [{ time: 0, value: 1, shape: "linear" }])).toThrow("driven by macro");
    project.setTrackEffectPreset(track.id, { effects: project.tracks[0].effects, macros: [{ id: "m", value: 0.5, targets: [] }] });
    project.setParameterAutomation(device, "amp.gain", [
      { time: 0, value: 1, shape: "linear" },
      { time: 2, value: 0, shape: "linear" },
    ]);
    expect(project.tracks[0].parameterAutomation).toHaveLength(1);
    expect(() => normalizeEffectPreset({ effects: [slot()], macros: [{ id: "m", value: 0, targets: [{ ...mapping, max: 5 }] }] })).toThrow(
      RangeError,
    );
    // Hiding the row takes its lane with it; a lane outside a new range is refused.
    project.editPatch({ trackId: track.id, slotId: "r" }, patch(), []);
    expect(project.tracks[0].parameterAutomation).toEqual([]);
    project.dispose();
  });
});

describe("editPatch", () => {
  test("is part of the surrounding edit (one Undo step) for a rack insert, and a bare call writes the song without a step", () => {
    const { project, track } = song();
    const next: Patch = { ...patch(), modules: [...patch().modules, { id: "extra", type: "amp" }] };
    project.edit("Add module amp", () => project.editPatch({ trackId: track.id, slotId: "r" }, next));
    expect(rack(project).patch.modules.map((m) => m.id)).toEqual(["in", "amp", "out", "extra"]);
    expect(project.cells.history.value.undo).toBe("Add module amp");
    // The same patch is no change and no step.
    const version = project.cells.version.value;
    project.editPatch({ trackId: track.id, slotId: "r" }, next);
    expect(project.cells.version.value).toEqual(version);
    project.undo();
    expect(rack(project).patch.modules.map((m) => m.id)).toEqual(["in", "amp", "out"]);
    project.redo();
    expect(rack(project).patch.modules.map((m) => m.id)).toEqual(["in", "amp", "out", "extra"]);
    // A write outside project.edit changes the song but records no step: how a knob dragged on a module follows the pointer.
    project.editPatch(
      { trackId: track.id, slotId: "r" },
      { ...next, modules: next.modules.map((m) => (m.id === "amp" ? { ...m, params: { gain: 3 } } : m)) },
    );
    expect(rack(project).patch.modules[1].params).toEqual({ gain: 3 });
    expect(project.cells.history.value.undo).toBe("Add module amp");
    project.dispose();
  });

  test("drops the rows of a removed module and refuses an unknown target or an invalid patch, changing nothing", () => {
    const { project, track } = song();
    const without: Patch = { version: 1, modules: patch().modules.filter((m) => m.id !== "amp"), cables: [] };
    project.edit("Remove amp", () => project.editPatch({ trackId: track.id, slotId: "r" }, without));
    expect(rack(project).parameters).toEqual([]);
    project.undo();
    expect(rack(project).parameters).toHaveLength(1);
    expect(() => project.editPatch({ trackId: "nope", slotId: "r" }, patch())).toThrow("needs an existing track");
    expect(() => project.editPatch({ trackId: track.id, slotId: "missing" }, patch())).toThrow("has no rack effect");
    expect(() => project.editPatch({ trackId: track.id }, patch())).toThrow("has no patch instrument");
    expect(() => project.editPatch({ trackId: track.id, slotId: "r" }, { version: 1, modules: [{ id: "a b", type: "x" }], cables: [] })).toThrow(
      /invalid patch/,
    );
    expect(rack(project).patch).toEqual(patch());
    project.dispose();
  });
});

describe("a patch instrument", () => {
  const instrument: Patch = {
    version: 1,
    modules: [
      { id: "keys", type: "midi-to-cv" },
      { id: "amp", type: "amp", params: { gain: 0.5 } },
      { id: "out", type: "audio-out" },
    ],
    cables: [{ from: "amp.out", to: "out.in" }],
  };

  test("is set on a MIDI track only, listed under its patch device ID and driven like a generator's parameters", () => {
    const project = new Project();
    const keys = project.addTrack("Keys", "midi");
    const audio = project.addTrack("Audio", "audio");
    expect(keys.patch).toBeNull();
    expect(() => project.setTrackPatch(audio.id, { patch: instrument })).toThrow("needs a MIDI track");
    expect(() => project.setTrackPatch(keys.id, { patch: instrument, voices: 99 })).toThrow("voices must be a whole number from 1 to 16");
    project.setTrackPatch(keys.id, { patch: instrument, parameters: [{ ...gainRow, value: 0 }] });
    const device = patchDeviceId(keys.id);
    expect(splitPatchDeviceId(device)).toEqual({ trackId: keys.id });
    expect(splitPatchDeviceId("a:b")).toBeUndefined();
    const set = () => project.tracks.find((item) => item.id === keys.id)!.patch!;
    expect(set()).toMatchObject({ voices: 8, parameters: [{ id: "amp.gain", value: 0.5 }] });
    project.edit("Gain", () => project.setDeviceParameter(device, "amp.gain", 2));
    expect(set().patch.modules[1].params).toEqual({ gain: 2 });
    project.setParameterAutomation(device, "amp.gain", [{ time: 0, value: 1, shape: "linear" }]);
    expect(() => project.setParameterAutomation(device, "amp.other", [{ time: 0, value: 1, shape: "linear" }])).toThrow(/no exposed parameter/);
    project.undo();
    expect(set().parameters[0].value).toBe(0.5);
    // A rack edit goes through editPatch and one step; removing the patch removes its lanes.
    project.edit("Disconnect amp.out from out.in", () => project.editPatch({ trackId: keys.id }, { ...instrument, cables: [] }));
    expect(set().patch.cables).toEqual([]);
    expect(project.cells.history.value.undo).toBe("Disconnect amp.out from out.in");
    project.setTrackPatch(keys.id, null);
    expect(project.tracks.find((item) => item.id === keys.id)!.parameterAutomation).toEqual([]);
    project.dispose();
  });
});

describe("a patch in a .dawproject file", () => {
  const state = (bytes: Uint8Array) => JSON.parse(strFromU8(unzipSync(bytes)["audiorective/state.json"]));

  test("a rack insert and a patch instrument save at state version 6 and reopen equal, lanes and macros included", () => {
    const { project, track, device } = song();
    project.setTrackPatch(track.id, {
      patch: {
        version: 1,
        modules: [
          { id: "keys", type: "midi-to-cv" },
          { id: "out", type: "audio-out" },
        ],
        cables: [],
      },
      voices: 4,
    });
    project.setParameterAutomation(device, "amp.gain", [{ time: 0, value: 1, shape: "linear" }]);
    project.setTrackEffectPreset(track.id, {
      effects: project.tracks[0].effects,
      macros: [{ id: "m", value: 0.5, targets: [{ slotId: "r", parameter: "wet", min: 0, max: 1 }] }],
    });
    const saved = saveDawProject(project);
    expect(state(saved).version).toBe(7);
    expect(state(saved).patches[track.id].voices).toBe(4);
    const opened = openDawProject(saved);
    expect(opened.warnings).toEqual([]);
    const [reopened] = opened.project.tracks;
    expect(reopened.effects).toEqual(project.tracks[0].effects);
    expect(reopened.patch).toEqual(project.tracks[0].patch);
    expect(reopened.effectMacros).toEqual(project.tracks[0].effectMacros);
    // Compare entries, not archive bytes: zip headers carry the save time.
    expect(unzipSync(saveDawProject(opened.project))).toEqual(unzipSync(saved));
    opened.project.dispose();
    project.dispose();
  });

  test("a song saved before patches (state version 5, no patches key) opens with no patch instrument", () => {
    const project = new Project();
    project.addTrack("Keys", "midi");
    const files = unzipSync(saveDawProject(project));
    const old = JSON.parse(strFromU8(files["audiorective/state.json"]));
    old.version = 5;
    expect(old).not.toHaveProperty("patches");
    files["audiorective/state.json"] = new TextEncoder().encode(JSON.stringify(old));
    const opened = openDawProject(zipSync(files));
    expect(opened.warnings).toEqual([]);
    expect(opened.project.tracks[0].patch).toBeNull();
    expect(state(saveDawProject(opened.project)).version).toBe(7);
    opened.project.dispose();
    project.dispose();
  });

  test("an invalid saved patch is skipped with a warning and the rest of the song opens", () => {
    const project = new Project();
    const track = project.addTrack("Keys", "midi");
    project.setTrackPatch(track.id, { patch: { version: 1, modules: [{ id: "keys", type: "midi-to-cv" }], cables: [] } });
    const files = unzipSync(saveDawProject(project));
    const broken = JSON.parse(strFromU8(files["audiorective/state.json"]));
    broken.patches[track.id].patch.version = 7;
    files["audiorective/state.json"] = new TextEncoder().encode(JSON.stringify(broken));
    const opened = openDawProject(zipSync(files));
    expect(opened.warnings.join()).toContain("Invalid Audiorective patch instrument on Keys was skipped");
    expect(opened.project.tracks[0].patch).toBeNull();
    opened.project.dispose();
    project.dispose();
  });

  test("the portability report says another DAW cannot play a patch", () => {
    const { project, track } = song();
    project.setTrackPatch(track.id, { patch: { version: 1, modules: [{ id: "keys", type: "midi-to-cv" }], cables: [] } });
    expect(JSON.stringify(portabilityReport(project))).toContain("patch instrument");
    project.dispose();
  });
});
