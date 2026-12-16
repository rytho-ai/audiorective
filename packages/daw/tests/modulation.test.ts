import { describe, expect, test } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import {
  Project,
  effectDeviceId,
  noModulation,
  openDawProject,
  portabilityReport,
  rackSlot,
  saveDawProject,
  splitRouteTarget,
  type EffectSlot,
} from "../src";
import { effectSlotParameters } from "../src/device-parameters";

const filter: EffectSlot = { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 };
const rack = rackSlot({
  id: "fx.rack",
  patch: {
    version: 1,
    modules: [
      { id: "in", type: "audio-in" },
      { id: "amp", type: "amp", params: { gain: 1 } },
      { id: "out", type: "audio-out" },
    ],
    cables: [
      { from: "in.out", to: "amp.in" },
      { from: "amp.out", to: "out.in" },
    ],
  },
  parameters: [{ id: "amp.gain", name: "Gain", min: 0, max: 4, default: 1, value: 1 }],
});

function song() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Drums", "audio");
  project.setTrackEffects(track.id, [filter]);
  return { project, track };
}
const modulation = (project: Project) => project.tracks[0].modulation;

describe("track modulation: modulators", () => {
  test("a new track has none, and a modulator takes the first free ID of its type", () => {
    const { project, track } = song();
    expect(modulation(project)).toBe(noModulation);
    expect(project.addTrackModulator(track.id, { type: "lfo" })).toBe("lfo1");
    expect(project.addTrackModulator(track.id, { type: "lfo", params: { rate: 4 } })).toBe("lfo2");
    expect(project.addTrackModulator(track.id, { type: "lfo", id: "wobble" })).toBe("wobble");
    expect(modulation(project).patch.modules.map(({ id }) => id)).toEqual(["lfo1", "lfo2", "wobble"]);
    expect(modulation(project).patch.modules[1].params).toEqual({ rate: 4 });
    expect(Object.isFrozen(modulation(project))).toBe(true);
    expect(() => project.addTrackModulator(track.id, { type: "lfo", id: "wobble" })).toThrow(/already has a modulator "wobble"/);
    expect(() => project.addTrackModulator(track.id, { type: "lfo", id: "a b" })).toThrow(/no dot and no whitespace/);
    expect(() => project.addTrackModulator("ghost", { type: "lfo" })).toThrow(/existing track/);
    project.setTrackModulatorParam(track.id, "lfo1", "rate", 0.5);
    expect(modulation(project).patch.modules[0].params).toEqual({ rate: 0.5 });
    expect(() => project.setTrackModulatorParam(track.id, "nope", "rate", 1)).toThrow(/no modulator "nope"/);
    project.dispose();
  });

  test("removing a modulator takes its cables and its routes with it", () => {
    const { project, track } = song();
    project.addTrackModulator(track.id, { type: "song-clock", id: "clock" });
    project.addTrackModulator(track.id, { type: "lfo", id: "lfo" });
    project.editModulation(track.id, {
      ...modulation(project).patch,
      cables: [{ from: "clock.x1", to: "lfo.clock" }],
    });
    project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency", depth: 0.5 });
    project.addTrackModulationRoute(track.id, { from: "clock.phase", to: "lp.q", depth: 0.2 });
    project.removeTrackModulator(track.id, "lfo");
    expect(modulation(project).patch.cables).toEqual([]);
    expect(modulation(project).routes.map(({ from }) => from)).toEqual(["clock.phase"]);
    expect(() => project.removeTrackModulator(track.id, "lfo")).toThrow(/no modulator "lfo"/);
    project.dispose();
  });
});

describe("track modulation: routes", () => {
  test("a route names a modulator's jack and an effect's parameter, with a depth", () => {
    const { project, track } = song();
    project.addTrackModulator(track.id, { type: "lfo", id: "lfo" });
    project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency" });
    expect(modulation(project).routes).toEqual([{ from: "lfo.sin", to: "lp.frequency", depth: 1 }]);
    project.addTrackModulationRoute(track.id, { from: "lfo.tri", to: "lp.frequency", depth: -0.25 });
    expect(modulation(project).routes.map(({ depth }) => depth)).toEqual([1, -0.25]);
    expect(() => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency" })).toThrow(/twice/);
    expect(() => project.addTrackModulationRoute(track.id, { from: "ghost.sin", to: "lp.q" })).toThrow(/no modulator "ghost"/);
    expect(() => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "nope.q" })).toThrow(/does not name an effect parameter/);
    expect(() => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.nope" })).toThrow(/has no parameter "nope"/);
    expect(() => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.enabled" })).toThrow(/switch/);
    expect(() => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.mode" })).toThrow(/switch/);
    expect(() => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.q", depth: 9 })).toThrow(/depth must be/);
    project.setTrackModulationDepth(track.id, "lfo.sin", "lp.frequency", 0.5);
    expect(modulation(project).routes[0].depth).toBe(0.5);
    expect(() => project.setTrackModulationDepth(track.id, "lfo.sin", "lp.frequency", 5)).toThrow(RangeError);
    expect(() => project.setTrackModulationDepth(track.id, "lfo.sin", "lp.q", 1)).toThrow(/no route/);
    project.removeTrackModulationRoute(track.id, "lfo.tri", "lp.frequency");
    expect(modulation(project).routes).toHaveLength(1);
    expect(() => project.removeTrackModulationRoute(track.id, "lfo.tri", "lp.frequency")).toThrow(/no route/);
    project.dispose();
  });

  test("a route can name a rack insert's exposed parameter and an EQ band, whose IDs hold dots", () => {
    const project = new Project();
    const track = project.addTrack("Keys", "audio");
    project.setTrackEffects(track.id, [
      rack,
      { id: "eq", type: "eq", enabled: true, wet: 1, bands: [{ type: "peaking", frequency: 1000, gain: 0, q: 1 }] } as EffectSlot,
    ]);
    project.addTrackModulator(track.id, { type: "env", id: "env" });
    project.addTrackModulationRoute(track.id, { from: "env.env", to: "fx.rack.amp.gain", depth: 0.5 });
    project.addTrackModulationRoute(track.id, { from: "env.env", to: "eq.band0.gain" });
    expect(splitRouteTarget("fx.rack.amp.gain", project.tracks[0].effects)).toEqual({ slotId: "fx.rack", parameterId: "amp.gain" });
    expect(effectSlotParameters(project.tracks[0].effects[0]).map(({ id }) => id)).toContain("amp.gain");
    expect(() => project.addTrackModulationRoute(track.id, { from: "env.env", to: "fx.rack.amp.nope" })).toThrow(/has no parameter/);
    project.dispose();
  });

  test("an effect that goes, or a parameter that stops existing, takes its routes with it", () => {
    const { project, track } = song();
    project.addTrackModulator(track.id, { type: "lfo", id: "lfo" });
    project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency" });
    project.setTrackEffects(track.id, [{ ...filter, frequency: 500 }]);
    expect(modulation(project).routes).toHaveLength(1);
    project.setTrackEffects(track.id, []);
    expect(modulation(project).routes).toEqual([]);
    expect(modulation(project).patch.modules).toHaveLength(1);
    project.dispose();
  });

  test("a base value written by setDeviceParameter leaves the routes alone", () => {
    const { project, track } = song();
    project.addTrackModulator(track.id, { type: "lfo", id: "lfo" });
    project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency", depth: 0.3 });
    const before = modulation(project);
    project.setDeviceParameter(effectDeviceId(track.id, "lp"), "frequency", 2000);
    expect(modulation(project)).toBe(before);
    expect(project.tracks[0].effects[0]).toMatchObject({ frequency: 2000 });
    project.dispose();
  });
});

describe("track modulation: Undo and the file", () => {
  test("each modulator edit is one Undo step, and Redo brings it back", () => {
    const { project, track } = song();
    project.edit("Add modulator", () => project.addTrackModulator(track.id, { type: "lfo", id: "lfo" }));
    project.edit("Route", () => project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency", depth: 0.5 }));
    project.edit("Depth", () => project.setTrackModulationDepth(track.id, "lfo.sin", "lp.frequency", 0.75));
    project.edit("Param", () => project.setTrackModulatorParam(track.id, "lfo", "rate", 3));
    expect(project.cells.history.value.undo).toBe("Param");
    const last = modulation(project);
    project.undo();
    expect(modulation(project).patch.modules[0].params).toBeUndefined();
    expect(modulation(project).routes[0].depth).toBe(0.75);
    project.undo();
    expect(modulation(project).routes[0].depth).toBe(0.5);
    project.undo();
    expect(modulation(project).routes).toEqual([]);
    expect(modulation(project).patch.modules).toHaveLength(1);
    project.undo();
    expect(modulation(project)).toBe(noModulation);
    project.redo();
    project.redo();
    project.redo();
    project.redo();
    expect(modulation(project)).toEqual(last);
    project.edit("Remove", () => project.removeTrackModulator(track.id, "lfo"));
    expect(modulation(project).routes).toEqual([]);
    project.undo();
    expect(modulation(project)).toEqual(last);
    project.dispose();
  });

  test("a song saves its modulation in state.json and opens with the same one; a song without any saves nothing", () => {
    const { project, track } = song();
    expect(JSON.parse(strFromU8(unzipSync(saveDawProject(project))["audiorective/state.json"]))).not.toHaveProperty("modulation");
    project.addTrackModulator(track.id, { type: "song-clock", id: "clock" });
    project.addTrackModulator(track.id, { type: "lfo", id: "lfo", params: { sync: 1, rate: 2 } });
    project.editModulation(track.id, { ...modulation(project).patch, cables: [{ from: "clock.x1", to: "lfo.clock" }] });
    project.addTrackModulationRoute(track.id, { from: "lfo.sin", to: "lp.frequency", depth: 0.6 });
    project.addTrackModulationRoute(track.id, { from: "clock.phase", to: "lp.q", depth: -0.2 });
    const saved = saveDawProject(project);
    const stored = JSON.parse(strFromU8(unzipSync(saved)["audiorective/state.json"]));
    expect(stored.version).toBe(7);
    expect(stored.modulation[track.id].routes).toEqual([
      { from: "lfo.sin", to: "lp.frequency", depth: 0.6 },
      { from: "clock.phase", to: "lp.q", depth: -0.2 },
    ]);
    const opened = openDawProject(saved);
    expect(opened.warnings).toEqual([]);
    expect(opened.project.tracks[0].modulation).toEqual(modulation(project));
    // Compare entries, not archive bytes: zip headers carry the save time.
    expect(unzipSync(saveDawProject(opened.project))).toEqual(unzipSync(saved));
    expect(portabilityReport(project).limitations.join(" ")).toMatch(/modulators and their routes/);
    opened.project.dispose();
    project.dispose();
  });
});
