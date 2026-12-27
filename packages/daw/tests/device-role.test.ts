import { describe, expect, test } from "vitest";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { Project, instrumentDevice, openDawProject, saveDawProject } from "../src";
import { captureDeviceRole } from "../src/model";

const plugin = (name: string) =>
  ({ kind: "webclap", pluginId: `org.example.${name}`, name, vendor: "", version: "", bundleUrl: `/${name}.wclap` }) as const;

/** A MIDI track with a synth and a reverb, and an audio track with a delay. */
function file() {
  const project = new Project();
  const keys = project.addTrack("Keys", "midi");
  project.addDevice(keys.id, { ...plugin("synth"), role: "instrument" });
  project.addDevice(keys.id, { ...plugin("reverb"), role: "effect" });
  project.addDevice(project.addTrack("Audio", "audio").id, plugin("delay"));
  const bytes = saveDawProject(project);
  return { bytes, xml: strFromU8(unzipSync(bytes)["project.xml"]) };
}
const roles = (bytes: Uint8Array) => openDawProject(bytes).project.tracks.flatMap((track) => track.devices.map(({ name, role }) => [name, role]));

describe("a device's role", () => {
  test("decides which device plays a MIDI track's notes; one without a role counts as an instrument", () => {
    const project = new Project();
    const keys = project.addTrack("Keys", "midi");
    const audio = project.addTrack("Audio", "audio");
    const player = (id: string) => instrumentDevice(project.tracks.find((track) => track.id === id)!)?.name;
    project.addDevice(keys.id, { ...plugin("reverb"), role: "effect" });
    expect(player(keys.id)).toBeUndefined();
    project.addDevice(keys.id, plugin("unknown"));
    project.addDevice(keys.id, { ...plugin("synth"), role: "instrument" });
    expect(player(keys.id)).toBe("unknown");
    project.addDevice(audio.id, plugin("delay"));
    expect(player(audio.id)).toBeUndefined();
    expect(() => project.addDevice(keys.id, { ...plugin("bad"), role: "both" as never })).toThrow(
      'Project device role must be "instrument" or "effect".',
    );
  });

  test("is the file's deviceRole", () => {
    const { bytes, xml } = file();
    expect([...xml.matchAll(/deviceName="(\w+)"[^>]*deviceRole="(\w+)"/g)].map(([, name, role]) => [name, role])).toEqual([
      ["synth", "instrument"],
      ["reverb", "audioFX"],
      ["delay", "audioFX"],
    ]);
    // Known from the file on every kind of track, so opening it teaches the Workspace nothing new.
    expect(roles(bytes)).toEqual([
      ["synth", "instrument"],
      ["reverb", "effect"],
      ["delay", "effect"],
    ]);
  });

  test("a CLAP effect that another application has on an instrument track stays in the file only", () => {
    const { bytes } = file();
    const entries = unzipSync(bytes);
    for (const name of Object.keys(entries)) if (/audiorective/i.test(name)) delete entries[name];
    const foreign = zipSync(entries);
    const opened = openDawProject(foreign);
    expect(opened.project.tracks[0].devices.map(({ name }) => name)).toEqual(["synth"]);
    expect(strFromU8(unzipSync(saveDawProject(opened.project))["project.xml"])).toContain('deviceName="reverb"');
  });

  test("learned from a running plug-in, it survives Undo and Redo of a later step", () => {
    const project = new Project();
    const keys = project.addTrack("Keys", "midi");
    const first = project.edit("First", () => project.addDevice(keys.id, plugin("one")));
    project.edit("Second", () => project.addDevice(keys.id, plugin("two")));
    captureDeviceRole(project, first.id, "effect");
    const role = () => project.tracks[0].devices.find(({ id }) => id === first.id)?.role;
    project.undo();
    expect(role()).toBe("effect");
    project.redo();
    expect(role()).toBe("effect");
  });
});
