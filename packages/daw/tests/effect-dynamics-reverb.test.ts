import { describe, expect, test } from "vitest";
import { Project, openDawProject, effectDeviceId, saveDawProject, type EffectSlot } from "../src";
import { normalizeEffects, normalizeEffectPreset, effectMacroRange } from "../src/effect-preset";
import { effectSlotParameters, withEffectParameter } from "../src/device-parameters";

const compressor: EffectSlot = {
  id: "comp",
  type: "compressor",
  enabled: true,
  wet: 1,
  threshold: -30,
  ratio: 6,
  knee: 4,
  attack: 0.01,
  release: 0.2,
};
const limiter: EffectSlot = { id: "lim", type: "limiter", enabled: true, wet: 1, threshold: -2, release: 0.1 };
const reverb: EffectSlot = { id: "verb", type: "reverb", enabled: true, wet: 0.3, decay: 2.5, preDelay: 0.03 };
const bad = (slot: unknown) => () => normalizeEffects([slot as EffectSlot]);

describe("compressor, limiter and reverb slots", () => {
  test("validate their settings inside the stated ranges", () => {
    expect(normalizeEffects([compressor, limiter, reverb])).toEqual([compressor, limiter, reverb]);
    for (const key of ["threshold", "ratio", "knee", "attack", "release"] as const)
      for (const value of [Number.NaN, 1e9, -1e9]) expect(bad({ ...compressor, [key]: value })).toThrow(RangeError);
    expect(bad({ ...compressor, ratio: 0.5 })).toThrow(RangeError);
    expect(bad({ ...compressor, ratio: 21 })).toThrow(RangeError);
    expect(bad({ ...limiter, threshold: 1 })).toThrow(RangeError);
    expect(bad({ ...limiter, release: 0 })).toThrow(RangeError);
    expect(bad({ ...reverb, decay: 0.05 })).toThrow(RangeError);
    expect(bad({ ...reverb, decay: 11 })).toThrow(RangeError);
    expect(bad({ ...reverb, preDelay: -0.1 })).toThrow(RangeError);
    expect(bad({ ...reverb, preDelay: 1.5 })).toThrow(RangeError);
    expect(bad({ id: "x", type: "reverb", enabled: true, wet: 1 })).toThrow(RangeError);
  });

  test("list their parameter rows with ranges and defaults", () => {
    const rows = (slot: EffectSlot) => effectSlotParameters(slot).map(({ id, min, max, default: d, value }) => [id, min, max, d, value]);
    expect(rows(compressor)).toEqual([
      ["enabled", 0, 1, 1, 1],
      ["wet", 0, 1, 1, 1],
      ["threshold", -100, 0, -24, -30],
      ["ratio", 1, 20, 4, 6],
      ["knee", 0, 40, 6, 4],
      ["attack", 0, 1, 0.003, 0.01],
      ["release", 0.001, 5, 0.25, 0.2],
    ]);
    expect(rows(limiter)).toEqual([
      ["enabled", 0, 1, 1, 1],
      ["wet", 0, 1, 1, 1],
      ["threshold", -100, 0, -1, -2],
      ["release", 0.001, 5, 0.05, 0.1],
    ]);
    expect(rows(reverb)).toEqual([
      ["enabled", 0, 1, 1, 1],
      ["wet", 0, 1, 1, 0.3],
      ["decay", 0.1, 10, 1.5, 2.5],
      ["preDelay", 0, 1, 0.01, 0.03],
    ]);
  });

  test("setDeviceParameter sets one value and refuses one out of range", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("A", "audio");
    project.setTrackEffects(track.id, [compressor, limiter, reverb]);
    project.setDeviceParameter(effectDeviceId(track.id, "comp"), "ratio", 10);
    project.setDeviceParameter(effectDeviceId(track.id, "lim"), "threshold", -6);
    project.setDeviceParameter(effectDeviceId(track.id, "verb"), "decay", 4);
    expect(project.tracks[0].effects).toMatchObject([{ ratio: 10 }, { threshold: -6 }, { decay: 4 }]);
    expect(() => project.setDeviceParameter(effectDeviceId(track.id, "comp"), "ratio", 50)).toThrow(RangeError);
    expect(() => project.setDeviceParameter(effectDeviceId(track.id, "verb"), "decay", 0)).toThrow(RangeError);
    expect(withEffectParameter(compressor, "knee", 12)).toMatchObject({ knee: 12 });
  });

  test("take automation lanes on their audio-rate parameters, but not the reverb's decay", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("A", "audio");
    project.setTrackEffects(track.id, [compressor, limiter, reverb]);
    const lane = (slot: string, parameter: string) =>
      project.setParameterAutomation(effectDeviceId(track.id, slot), parameter, [
        { time: 0, value: slot === "verb" && parameter === "preDelay" ? 0.1 : -10, shape: "linear" as const },
        { time: 1, value: slot === "verb" && parameter === "preDelay" ? 0.2 : -20, shape: "hold" as const },
      ]);
    lane("comp", "threshold");
    lane("lim", "threshold");
    lane("verb", "preDelay");
    expect(project.tracks[0].parameterAutomation.map((item) => `${item.deviceId}/${item.parameterId}`)).toHaveLength(3);
    expect(() => lane("verb", "decay")).toThrow(/not audio-rate/);
    expect(() => lane("comp", "enabled")).toThrow(/switch/);
    // A lane outside a new range is refused rather than clamped; a lane follows its slot's type.
    project.setTrackEffects(track.id, [{ ...compressor, id: "comp" }, limiter, { ...reverb, decay: 5 }]);
    expect(project.tracks[0].parameterAutomation).toHaveLength(3);
    project.setTrackEffects(track.id, [limiter, reverb]);
    expect(project.tracks[0].parameterAutomation).toHaveLength(2);
  });

  test("macros reach the audio-rate parameters, not the reverb's decay", () => {
    expect(effectMacroRange(compressor, "threshold")).toEqual([-100, 0]);
    expect(effectMacroRange(compressor, "ratio")).toEqual([1, 20]);
    expect(effectMacroRange(compressor, "release")).toEqual([0.001, 5]);
    expect(effectMacroRange(limiter, "threshold")).toEqual([-100, 0]);
    expect(effectMacroRange(limiter, "knee")).toBeUndefined();
    expect(effectMacroRange(reverb, "preDelay")).toEqual([0, 1]);
    expect(effectMacroRange(reverb, "decay" as never)).toBeUndefined();
    expect(effectMacroRange(reverb, "wet")).toEqual([0, 1]);
    const macro = (slotId: string, parameter: string, min: number, max: number) => ({
      effects: [compressor, limiter, reverb],
      macros: [{ id: "m", value: 0.5, targets: [{ slotId, parameter: parameter as never, min, max }] }],
    });
    expect(normalizeEffectPreset(macro("comp", "threshold", -40, -10)).macros[0].targets).toHaveLength(1);
    expect(normalizeEffectPreset(macro("verb", "preDelay", 0, 0.2)).macros[0].targets).toHaveLength(1);
    expect(() => normalizeEffectPreset(macro("verb", "decay", 0.5, 4))).toThrow(RangeError);
    expect(() => normalizeEffectPreset(macro("comp", "ratio", 0, 4))).toThrow(RangeError);
  });

  test("are saved in the .dawproject and read back, in order, with their lanes and macros", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("A", "audio");
    project.setTrackEffectPreset(track.id, {
      effects: [compressor, limiter, reverb],
      macros: [{ id: "m", value: 0.25, targets: [{ slotId: "comp", parameter: "threshold", min: -40, max: -10 }] }],
    });
    project.setParameterAutomation(effectDeviceId(track.id, "verb"), "preDelay", [
      { time: 0, value: 0.1, shape: "linear" },
      { time: 2, value: 0.2, shape: "hold" },
    ]);
    const { project: opened, warnings } = await openDawProject(await saveDawProject(project));
    expect(warnings).toEqual([]);
    expect(opened.tracks[0].effects).toEqual([compressor, limiter, reverb]);
    expect(opened.tracks[0].effectMacros).toEqual(project.tracks[0].effectMacros);
    expect(opened.tracks[0].parameterAutomation).toEqual(project.tracks[0].parameterAutomation);
    opened.dispose();
    project.dispose();
  });

  test("a saved reverb carries only its numbers, no audio", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("A", "audio");
    project.setTrackEffects(track.id, [reverb]);
    const bytes = await saveDawProject(project);
    const { unzipSync, strFromU8 } = await import("fflate");
    const files = unzipSync(bytes);
    const insert = Object.keys(files).find((path) => path.startsWith("plugins/ar-insert-"))!;
    expect(JSON.parse(strFromU8(files[insert]))).toEqual({ version: 1, effect: reverb });
    expect(Object.keys(files).some((path) => path.startsWith("audio/"))).toBe(false);
    project.dispose();
  });
});
