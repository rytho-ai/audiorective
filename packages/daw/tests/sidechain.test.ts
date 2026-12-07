import { describe, expect, test } from "vitest";
import { Project, checkTrackLoops, defineEffect, openDawProject, saveDawProject, type EffectSlot } from "../src";

const ducker = defineEffect({
  id: "ducker",
  name: "Ducker",
  parameters: [{ id: "depth", name: "Depth", min: 0, max: 60, default: 8 }],
  create: () => {
    throw new Error("not built in this test");
  },
});

/** A kick, a pad with a ducker insert, a drum bus and a master-bound return. */
function song() {
  const project = new Project();
  const kick = project.addTrack("Kick", "audio", { id: "kick" });
  const pad = project.addTrack("Pad", "midi", { id: "pad" });
  const drums = project.addTrack("Drums", "bus", { id: "drums" });
  project.setTrackEffects(pad.id, [ducker.slot({ id: "duck" })]);
  return { project, kick, pad, drums };
}

describe("sidechain on an insert", () => {
  test("is saved on the slot by input name, with the pre-fader tap by default, in one Undo step", () => {
    const { project } = song();
    const before = project.cells.version.value;
    project.edit("Key the pad", () => project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick" }));
    const slot = project.tracks[1]!.effects[0]!;
    expect(slot.sidechain).toEqual({ sidechain: { trackId: "kick", tap: "pre-fader", label: "Kick" } });
    expect(project.cells.version.value).not.toBe(before);
    expect(project.trackSidechains("pad")).toEqual([
      { slotId: "duck", jack: "sidechain", source: { trackId: "kick", tap: "pre-fader", label: "Kick" } },
    ]);
    project.undo();
    expect(project.tracks[1]!.effects[0]!.sidechain).toBeUndefined();
    project.redo();
    expect(project.tracks[1]!.effects[0]!.sidechain?.sidechain?.tap).toBe("pre-fader");
    project.dispose();
  });

  test("takes a post-fader tap, replaces a source, and clears with null", () => {
    const { project } = song();
    project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick", tap: "post-fader" });
    expect(project.tracks[1]!.effects[0]!.sidechain!.sidechain).toEqual({ trackId: "kick", tap: "post-fader", label: "Kick" });
    project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "drums", tap: "pre-fader" });
    expect(project.tracks[1]!.effects[0]!.sidechain!.sidechain!.trackId).toBe("drums");
    project.setEffectSidechain("pad", "duck", "sidechain", null);
    expect(project.tracks[1]!.effects[0]!.sidechain).toBeUndefined();
    project.dispose();
  });

  test("writing what the slot already has changes nothing", () => {
    const { project } = song();
    project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick", tap: "pre-fader" });
    const version = project.cells.version.value;
    project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick" });
    project.setEffectSidechain("pad", "duck", "other", null);
    expect(project.cells.version.value).toBe(version);
    project.dispose();
  });

  test("refuses an unknown track, insert, source or tap and changes nothing", () => {
    const { project } = song();
    expect(() => project.setEffectSidechain("nope", "duck", "sidechain", { trackId: "kick" })).toThrow(/existing track and insert/);
    expect(() => project.setEffectSidechain("pad", "nope", "sidechain", { trackId: "kick" })).toThrow(/existing track and insert/);
    expect(() => project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "ghost" })).toThrow(/existing source track/);
    expect(() => project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick", tap: "pre-fx" as never })).toThrow(/tap/);
    expect(() => project.setEffectSidechain("pad", "duck", "", { trackId: "kick" })).toThrow(/name of the insert's input/);
    expect(project.tracks[1]!.effects[0]!.sidechain).toBeUndefined();
    project.dispose();
  });

  test("a rename changes nothing; removing the source keeps the entry and Undo brings the track back", () => {
    const { project } = song();
    project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick", tap: "post-fader" });
    project.setTrackName("kick", "Bass drum");
    // the entry follows the ID and keeps the new name for the deleted-source message
    expect(project.tracks[1]!.effects[0]!.sidechain!.sidechain).toEqual({ trackId: "kick", tap: "post-fader", label: "Bass drum" });
    project.edit("Remove the kick", () => project.removeTrack("kick"));
    expect(project.tracks.map((track) => track.id)).toEqual(["pad", "drums"]);
    expect(project.tracks[0]!.effects[0]!.sidechain!.sidechain).toEqual({ trackId: "kick", tap: "post-fader", label: "Bass drum" });
    project.undo();
    expect(project.tracks.map((track) => track.id)).toEqual(["kick", "pad", "drums"]);
    expect(project.tracks[1]!.effects[0]!.sidechain!.sidechain).toEqual({ trackId: "kick", tap: "post-fader", label: "Bass drum" });
    project.dispose();
  });

  test("survives save and reopen", async () => {
    const { project } = song();
    project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick", tap: "post-fader" });
    const { project: reopened, warnings } = openDawProject(await saveDawProject(project));
    expect(warnings).toEqual([]);
    expect(reopened.tracks.find((track) => track.id === "pad")!.effects[0]!.sidechain).toEqual({
      sidechain: { trackId: "kick", tap: "post-fader", label: "Kick" },
    });
    expect(reopened.tracks).toEqual(project.tracks);
    reopened.dispose();
    project.dispose();
  });

  test("setTrackEffects keeps a slot's sidechain and validates a new one", () => {
    const { project } = song();
    const slot = { ...ducker.slot({ id: "duck" }), sidechain: { sidechain: { trackId: "kick", tap: "pre-fader" as const } } } satisfies EffectSlot;
    project.setTrackEffects("pad", [slot]);
    expect(project.tracks[1]!.effects[0]!.sidechain!.sidechain!.trackId).toBe("kick");
    expect(() => project.setTrackEffects("pad", [{ ...slot, sidechain: { sidechain: { trackId: "kick", tap: "bad" as never } } }])).toThrow(/tap/);
    project.dispose();
  });
});

describe("delay-free loops across buses, sends and sidechains", () => {
  function loopy() {
    const project = new Project();
    project.addTrack("Lead", "audio", { id: "lead" });
    project.addTrack("Group", "bus", { id: "group" });
    project.addTrack("Return", "bus", { id: "return", busRole: "effect" });
    project.setTrackEffects("group", [ducker.slot({ id: "duck" })]);
    project.setTrackEffects("lead", [ducker.slot({ id: "duck" })]);
    return project;
  }

  test("refuses a track keying an insert it feeds, naming the tracks", () => {
    const project = loopy();
    project.setTrackRouting("lead", { outputBusId: "group", sends: [] });
    expect(() => project.setEffectSidechain("lead", "duck", "sidechain", { trackId: "group" })).toThrow(
      /Project sidechain refused: it would close a delay-free loop: "Group" keys "Lead", "Lead" outputs to "Group"/,
    );
    expect(project.tracks[0]!.effects[0]!.sidechain).toBeUndefined();
    project.dispose();
  });

  test("refuses a track keying itself", () => {
    const project = loopy();
    expect(() => project.setEffectSidechain("lead", "duck", "sidechain", { trackId: "lead" })).toThrow(/"Lead" keys "Lead"/);
    project.dispose();
  });

  test("a later send or bus output cannot close a loop through an existing sidechain", () => {
    const project = loopy();
    project.setEffectSidechain("lead", "duck", "sidechain", { trackId: "return" });
    expect(() => project.setTrackRouting("lead", { outputBusId: null, sends: [{ busId: "return", gain: 1 }] })).toThrow(
      /cannot form a cycle: it would close a delay-free loop: "Lead" sends to "Return", "Return" keys "Lead"/,
    );
    project.setTrackRouting("return", { outputBusId: "group", sends: [] });
    expect(() => project.setTrackRouting("lead", { outputBusId: "group", sends: [] })).not.toThrow();
    project.setEffectSidechain("group", "duck", "sidechain", { trackId: "return" });
    // lead -> group -> (keys) nothing back to lead; but group keyed by lead's chain would loop:
    expect(() => project.setEffectSidechain("lead", "duck", "sidechain", { trackId: "group" })).toThrow(/delay-free loop/);
    expect(project.tracks.find((track) => track.id === "lead")!.routing.outputBusId).toBe("group");
    project.dispose();
  });

  test("a loop through a chain of buses is found", () => {
    const project = loopy();
    project.setTrackRouting("lead", { outputBusId: "return", sends: [] });
    project.setTrackRouting("return", { outputBusId: "group", sends: [] });
    expect(() => project.setEffectSidechain("lead", "duck", "sidechain", { trackId: "group" })).toThrow(
      /"Group" keys "Lead", "Lead" outputs to "Return", "Return" outputs to "Group"/,
    );
    project.dispose();
  });

  test("setTrackEffects refuses a slot list whose sidechains close a loop", () => {
    const project = loopy();
    project.setTrackRouting("lead", { outputBusId: "group", sends: [] });
    const looped = { ...ducker.slot({ id: "duck" }), sidechain: { sidechain: { trackId: "group", tap: "pre-fader" as const } } };
    expect(() => project.setTrackEffects("lead", [looped])).toThrow(/Project sidechain refused/);
    expect(() => project.setTrackEffectPreset("lead", { effects: [looped] })).toThrow(/Project sidechain refused/);
    project.dispose();
  });

  test("checkTrackLoops answers in the style of graph.check", () => {
    const project = loopy();
    expect(checkTrackLoops(project.tracks)).toEqual({ ok: true });
    project.setTrackRouting("lead", { outputBusId: "group", sends: [] });
    const verdict = checkTrackLoops(
      project.tracks.map((track) =>
        track.id === "lead"
          ? { ...track, effects: [{ ...track.effects[0]!, sidechain: { sidechain: { trackId: "group", tap: "pre-fader" as const } } }] }
          : track,
      ),
      "group",
    );
    expect(verdict).toMatchObject({ ok: false, reason: "delay-free-loop", loop: ["group", "lead"] });
    project.dispose();
  });

  test("lists the tracks an input can take and why the others cannot", () => {
    const project = loopy();
    project.setTrackRouting("lead", { outputBusId: "group", sends: [] });
    const sources = project.sidechainSources("lead", "duck", "sidechain");
    expect(sources.available.map((track) => track.trackId)).toEqual(["return"]);
    expect(sources.refused.map((track) => track.trackId)).toEqual(["lead", "group"]);
    expect(sources.refused[1]!.reason).toMatch(/"Group" keys "Lead", "Lead" outputs to "Group"/);
    expect(() => project.sidechainSources("lead", "ghost", "sidechain")).toThrow(/existing track and insert/);
    project.dispose();
  });
});

describe("the setEffectSidechain operation", () => {
  test("sets and clears an input as one Undo step, and refuses a loop with the sentence", () => {
    const { project } = song();
    project.setTrackRouting("pad", { outputBusId: "drums", sends: [] });
    const set = project.applyEdits({
      expectedVersion: project.cells.version.value,
      label: "Duck the pad",
      ops: [{ type: "setEffectSidechain", trackId: "pad", slotId: "duck", jack: "sidechain", source: { trackId: "kick", tap: "post-fader" } }],
    });
    expect(set.status).toBe("applied");
    expect(project.tracks[1]!.effects[0]!.sidechain!.sidechain).toEqual({ trackId: "kick", tap: "post-fader", label: "Kick" });
    const refused = project.applyEdits({
      expectedVersion: project.cells.version.value,
      label: "Loop",
      ops: [{ type: "setEffectSidechain", trackId: "pad", slotId: "duck", jack: "sidechain", source: { trackId: "drums" } }],
    });
    expect(refused.status).toBe("rejected");
    expect(JSON.stringify(refused)).toMatch(/delay-free loop/);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[1]!.effects[0]!.sidechain).toBeUndefined();
    project.dispose();
  });
});
