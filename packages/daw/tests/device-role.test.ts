import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Project, instrumentDevice, openDawProject, saveDawProject } from "../src";

const plugin = (name: string) =>
  ({ kind: "webclap", pluginId: `org.example.${name}`, name, vendor: "", version: "", bundleUrl: `/${name}.wclap` }) as const;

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

  test("is the file's deviceRole, and an effect another application put on an instrument track is read", () => {
    const project = new Project();
    const keys = project.addTrack("Keys", "midi");
    project.addDevice(keys.id, { ...plugin("synth"), role: "instrument" });
    project.addDevice(keys.id, { ...plugin("reverb"), role: "effect" });
    const bytes = saveDawProject(project);
    const entries = unzipSync(bytes);
    const xml = strFromU8(entries["project.xml"]);
    expect([...xml.matchAll(/deviceName="(\w+)"[^>]*deviceRole="(\w+)"/g)].map(([, name, role]) => [name, role])).toEqual([
      ["synth", "instrument"],
      ["reverb", "audioFX"],
    ]);
    const roles = (file: Uint8Array) => openDawProject(file).project.tracks[0].devices.map(({ name, role }) => [name, role]);
    expect(roles(bytes)).toEqual([
      ["synth", "instrument"],
      ["reverb", "effect"],
    ]);
    // A note effect has no place in the model and stays out, as before.
    entries["project.xml"] = strToU8(xml.replace('deviceRole="audioFX"', 'deviceRole="noteFX"'));
    expect(roles(zipSync(entries))).toEqual([["synth", "instrument"]]);
  });
});
