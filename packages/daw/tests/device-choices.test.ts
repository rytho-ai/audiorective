import { describe, expect, test } from "vitest";
import { Project, openDawProject, effectDeviceId, saveDawProject, type EffectSlot } from "../src";
import { effectSlotParameters } from "../src/device-parameters";

function song() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.setTrackEffects(track.id, [
    { id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 },
    { id: "echo", type: "delay", enabled: true, wet: 0.5, delayTime: 0.25, feedback: 0.3 },
  ]);
  return { project, track, lp: effectDeviceId(track.id, "lp"), echo: effectDeviceId(track.id, "echo") };
}
const slot = (project: Project, id: string) => project.tracks[0].effects.find((item) => item.id === id) as EffectSlot & Record<string, unknown>;
const apply = (project: Project, ops: unknown[]) =>
  project.applyEdits({ expectedVersion: project.cells.version.value, label: "Choice", ops: ops as never });

describe("choice rows of a built-in effect", () => {
  test("a filter's mode and every effect's enabled list their choices; numeric rows have none", () => {
    const { project } = song();
    const rows = effectSlotParameters(slot(project, "lp"));
    expect(rows.find((row) => row.id === "mode")).toMatchObject({
      choices: ["lowpass", "highpass"],
      min: 0,
      max: 1,
      step: 1,
      value: 0,
      text: "lowpass",
    });
    expect(rows.find((row) => row.id === "enabled")).toMatchObject({ choices: ["off", "on"], value: 1, text: "on" });
    expect(rows.find((row) => row.id === "frequency")).not.toHaveProperty("choices");
    expect(effectSlotParameters(slot(project, "echo")).find((row) => row.id === "enabled")?.choices).toEqual(["off", "on"]);
    project.dispose();
  });

  test("setDeviceParameter takes a label, still takes its index, and refuses another label naming the choices", () => {
    const { project, lp } = song();
    expect(project.setDeviceParameter(lp, "mode", "highpass")).toBe(1);
    expect(slot(project, "lp").mode).toBe("highpass");
    expect(project.setDeviceParameter(lp, "mode", 0)).toBe(0);
    expect(slot(project, "lp").mode).toBe("lowpass");
    expect(project.setDeviceParameter(lp, "enabled", "off")).toBe(0);
    expect(slot(project, "lp").enabled).toBe(false);
    expect(() => project.setDeviceParameter(lp, "mode", "bandpass")).toThrow(
      'Project device parameter "mode" takes one of the choices: lowpass, highpass; got "bandpass".',
    );
    expect(() => project.setDeviceParameter(lp, "frequency", "high")).toThrow(
      'Project device parameter "frequency" needs a number from 20 to 20000.',
    );
    expect(slot(project, "lp").mode).toBe("lowpass");
    project.dispose();
  });

  test("applyEdits switches the mode by label as one Undo step and rejects a bad label with the choices", () => {
    const { project, lp } = song();
    const receipt = apply(project, [{ type: "setDeviceParameter", deviceId: lp, parameterId: "mode", value: "highpass", expectedValue: "lowpass" }]);
    expect(receipt.status).toBe("applied");
    if (receipt.status === "applied") expect(receipt.deviceParameters).toEqual([{ deviceId: lp, parameterId: "mode", value: 1 }]);
    expect(slot(project, "lp").mode).toBe("highpass");
    expect(project.undo().status).toBe("applied");
    expect(slot(project, "lp").mode).toBe("lowpass");
    const bad = apply(project, [{ type: "setDeviceParameter", deviceId: lp, parameterId: "mode", value: "notch" }]);
    expect(bad).toMatchObject({ status: "rejected", opIndex: 0, code: "invalid-operation" });
    if (bad.status === "rejected") expect(bad.reason).toContain("takes one of the choices: lowpass, highpass");
    const stale = apply(project, [{ type: "setDeviceParameter", deviceId: lp, parameterId: "mode", value: "highpass", expectedValue: "highpass" }]);
    expect(stale.status).toBe("conflict");
    if (stale.status === "conflict") expect(stale.reason).toContain('is "lowpass" now, not the "highpass" you read');
    project.dispose();
  });

  test("automation stays numeric-only: a choice row takes no lane", () => {
    const { project, lp } = song();
    expect(() => project.setParameterAutomation(lp, "mode", [{ time: 0, value: 0 }])).toThrow('parameter "mode" is a switch');
    project.dispose();
  });

  test("a chosen mode survives a .dawproject save and reopen", () => {
    const { project, lp } = song();
    project.edit("Mode", () => project.setDeviceParameter(lp, "mode", "highpass"));
    const reopened = openDawProject(saveDawProject(project));
    expect(reopened.project.tracks[0].effects.find((item) => item.id === "lp")).toMatchObject({ mode: "highpass" });
    expect(effectSlotParameters(reopened.project.tracks[0].effects[0]).find((row) => row.id === "mode")).toMatchObject({
      value: 1,
      text: "highpass",
    });
    reopened.project.dispose();
    project.dispose();
  });
});
