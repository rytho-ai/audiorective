/**
 * The drum kit as the app loads it: one one-shot zone per GM key and velocity layer from `public/samples/drums/manifest.json`, the hi-hat
 * choke group, the layers the dynamics pick, and the playback hold that lets a short written hit ring.
 */
import { existsSync, readFileSync } from "node:fs";
import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { KIT_HIHAT_RELEASE, KIT_RELEASE, buildKitZones, type KitManifest } from "../src/samples";
import { createPlayback, partsExt } from "@audiorective/daw/score";
import { DRUM_RING_SECONDS, GM_DRUMS } from "@audiorective/score";

const dir = new URL("../public/samples/drums/", import.meta.url);
const kit = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")) as KitManifest;
const loaded: string[] = [];
const fake = async (path: string) => {
  loaded.push(path);
  return { sampleRate: 44100, data: new Float32Array(441) };
};
const zones = await buildKitZones(kit, { name: "鼓組" }, fake);
const byte = (v: number) => Math.round(v * 127) / 127;
/** The zones a note of this key and velocity sounds, the way the saved sampler picks them. */
const sounding = (key: number, velocity: number) =>
  zones.filter((z) => z.lowNote! <= key && key <= z.highNote! && z.lowVelocity! <= byte(velocity) && byte(velocity) <= z.highVelocity!);

describe("the kit manifest", () => {
  it("names a FLAC file that exists for every layer, and ships its credits and licence note", () => {
    for (const piece of Object.values(kit.pieces)) for (const l of piece.layers) expect(existsSync(new URL(l.file, dir)), l.file).toBe(true);
    expect(existsSync(new URL("CREDITS.md", dir))).toBe(true);
    expect(existsSync(new URL("LICENSES.md", dir))).toBe(true);
    expect(readFileSync(new URL("CREDITS.md", dir), "utf8")).toContain("CC0");
  });
});

describe("the sampler zones of the kit", () => {
  it("has one zone for every key of the drum map, so no drawn hit is silent", () => {
    const keys = new Set(zones.map((z) => z.rootNote));
    for (const piece of GM_DRUMS) for (const key of piece.keys) expect(keys.has(key), `key ${key}`).toBe(true);
    expect(zones.length).toBeLessThanOrEqual(128);
  });

  it("puts each zone on its own key, with every layer of that key's piece", () => {
    for (const z of zones) expect([z.lowNote, z.highNote], z.id).toEqual([z.rootNote, z.rootNote]);
    const snare = zones.filter((z) => z.rootNote === 38);
    expect(snare.map((z) => [z.lowVelocity, z.highVelocity])).toEqual([
      [0, 0.5],
      [0.5, 0.88],
      [0.88, 1],
    ]);
    // Keys the manifest has no file for use the layers of the key they share a piece with.
    expect(zones.filter((z) => z.rootNote === 40).map((z) => z.audio)).toEqual(snare.map((z) => z.audio));
    expect(zones.filter((z) => z.rootNote === 35)).toHaveLength(3);
    expect(zones.filter((z) => z.rootNote === 57)).toHaveLength(3);
    expect(zones.filter((z) => z.rootNote === 39).map((z) => z.highVelocity)).toEqual([0.6, 1]); // the clap has two layers
  });

  it("plays every sample once: no loop points on any zone", () => {
    for (const z of zones) expect([z.loopStart, z.loopEnd], z.id).toEqual([undefined, undefined]);
  });

  it("puts closed, pedal and open hi-hat in one choke group, and nothing else", () => {
    const choked = new Set(zones.filter((z) => z.chokeGroup).map((z) => z.rootNote));
    expect([...choked].sort()).toEqual([42, 44, 46]);
    expect(new Set(zones.filter((z) => z.chokeGroup).map((z) => z.chokeGroup))).toEqual(new Set(["hihat"]));
    expect(kit.chokeGroups.hihat.members).toEqual([42, 44, 46]);
  });

  it("releases a hi-hat in a few milliseconds so the choke is a stop, and the other drums over a quarter second", () => {
    for (const z of zones) expect(z.release, z.id).toBe(z.chokeGroup ? KIT_HIHAT_RELEASE : KIT_RELEASE);
    expect(KIT_HIHAT_RELEASE).toBeLessThan(0.03);
  });

  it("decodes each file once and shares its buffer between the keys that use it", () => {
    expect(new Set(loaded).size).toBe(loaded.length);
    const sd = (key: number) => zones.find((z) => z.rootNote === key && z.lowVelocity === 0.5)!.audio;
    expect(sd(40)).toBe(sd(38));
  });

  it("is accepted by the saved sampler of a Project", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Drums", "midi");
    project.setTrackSampler(track.id, { zones });
    expect(project.tracks[0].sampler?.zones.length).toBe(zones.length);
  });
});

describe("which layer a hit plays", () => {
  const layerOf = (key: number, velocity: number) => sounding(key, velocity).map((z) => z.id!.split("-")[2]);
  it("plays one layer per hit: an unmarked hit (0.8) the medium one, an accent (0.96) the loud one, a pp (0.36) the soft one", () => {
    expect(layerOf(38, 0.8)).toEqual(["medium"]);
    expect(layerOf(38, 0.96)).toEqual(["loud"]);
    expect(layerOf(38, 1)).toEqual(["loud"]);
    expect(layerOf(38, 0.36)).toEqual(["soft"]);
    expect(layerOf(38, 0.64)).toEqual(["medium"]);
  });
  it("answers every velocity of every key with exactly one layer", () => {
    for (const key of new Set(zones.map((z) => z.rootNote!)))
      for (let v = 1; v <= 127; v++) expect(sounding(key, v / 127), `${key}@${v}`).toHaveLength(1);
  });
  it("is silent for a key the kit does not have", () => {
    expect(sounding(60, 0.8)).toEqual([]);
  });
});

describe("playing a short written hit", () => {
  it("holds every drum hit at least a ring long in the playback Project, and leaves the written Project alone", () => {
    const project = new Project({ bpm: 120 });
    const kitTrack = project.addTrack("Drums", "midi");
    const pianoTrack = project.addTrack("Piano", "midi");
    const hits = [
      { pitch: 49, start: 0, duration: 0.5, velocity: 0.8 }, // a crash written as an eighth note
      { pitch: 46, start: 1, duration: 0.25, velocity: 0.8 },
    ];
    project.addMidiClip(kitTrack.id, { duration: 8, notes: hits }, 0);
    project.addMidiClip(pianoTrack.id, { duration: 8, notes: [{ pitch: 60, start: 0, duration: 0.5, velocity: 0.8 }] }, 0);
    project.extension(partsExt).set({ [kitTrack.id]: "drums", [pianoTrack.id]: "piano" });
    const mirror = createPlayback(project);
    const clipOf = (p: Project, id: string) =>
      p.tracks.find((t) => t.id === id)!.clips[0] as Extract<Project["tracks"][number]["clips"][number], { kind: "midi" }>;
    const ring = (DRUM_RING_SECONDS * 120) / 60;
    expect(clipOf(mirror.project, kitTrack.id).midi.notes.value.map((n) => n.duration)).toEqual([ring, ring]);
    expect(clipOf(mirror.project, pianoTrack.id).midi.notes.value.map((n) => n.duration)).toEqual([0.5]);
    expect(clipOf(project, kitTrack.id).midi.notes.value.map((n) => n.duration)).toEqual([0.5, 0.25]);
  });
});
