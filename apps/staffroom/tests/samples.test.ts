/**
 * The sample sets as the app builds them: every file in the manifest exists, the layers pick what the dynamics marks
 * mean (velocity compared as the MIDI byte over 127, as the sampler does), the zones the loader builds are accepted
 * by the saved sampler, and loops and layers survive a `.dawproject` save and open.
 */
import { existsSync, readFileSync } from "node:fs";
import { openDawProject, saveDawProject } from "@audiorective/daw/dawproject";
import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { buildKitZones, buildZones, INSTRUMENT_SOUNDS, keyRanges, type KitManifest, layersOf, type ManifestEntry, neededRoots } from "../src/samples";
import { type InstrumentId, LEVEL_FACTOR, LEVELS } from "@audiorective/score";
import { instrumentName } from "../src/names";

const dir = new URL("../public/samples/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")) as Record<string, ManifestEntry>;
const byte = (v: number) => Math.round(v * 127) / 127;

/** The layers a note of this velocity sounds. */
const layerNames = (entry: ManifestEntry, velocity: number) =>
  layersOf(entry)
    .filter((l) => l.lowVelocity <= byte(velocity) && byte(velocity) <= l.highVelocity)
    .map((l) => l.name);

const fake = async () => ({ sampleRate: 8000, data: new Float32Array(8000 * 3).map((_, i) => 0.1 * Math.sin(i / 7)) });
const set = (id: InstrumentId) => ({ sample: INSTRUMENT_SOUNDS[id].sample, name: instrumentName(id), release: INSTRUMENT_SOUNDS[id].release });

describe("the manifest", () => {
  it("lists only files that exist, with sound loop points where a zone loops", () => {
    for (const [name, entry] of Object.entries(manifest)) {
      for (const layer of layersOf(entry))
        for (const z of layer.zones) {
          const file = Array.isArray(entry) ? `${name}/${z.root}.mp3` : `${name}/${layer.name}/${z.root}.flac`;
          expect(existsSync(new URL(file, dir)), file).toBe(true);
          if (z.loopStart !== undefined) {
            expect(z.loopEnd!, file).toBeGreaterThan(z.loopStart + 0.5); // a loop of at least half a second
            expect(z.loopEnd!, file).toBeLessThan(3.2); // inside the file, which is at most about 3 s
          }
        }
    }
  });

  it("makes every sustained instrument a layered, looped set, and leaves the ones that die away one-shot", () => {
    for (const set of ["flute", "clarinet", "trumpet", "violin", "viola", "cello", "choir"]) {
      const entry = manifest[set];
      expect(Array.isArray(entry), set).toBe(false);
      for (const layer of layersOf(entry)) for (const z of layer.zones) expect(z.loopStart, `${set} ${z.root}`).toBeDefined();
    }
    for (const set of ["piano", "nylon", "clean", "drive", "bass"]) expect(Array.isArray(manifest[set]), set).toBe(true);
  });

  it("covers the keyboard with each layer's zones, without gaps or overlap", () => {
    for (const entry of Object.values(manifest))
      for (const layer of layersOf(entry)) {
        const ranges = keyRanges(layer.zones.map((z) => z.root));
        expect(ranges[0].lowNote).toBe(0);
        expect(ranges.at(-1)!.highNote).toBe(127);
        ranges.slice(1).forEach((r, i) => expect(r.lowNote).toBe(ranges[i].highNote + 1));
      }
  });

  it("covers every velocity with exactly one layer", () => {
    for (const entry of Object.values(manifest)) for (let b = 0; b <= 127; b++) expect(layerNames(entry, b / 127)).toHaveLength(1);
  });
});

describe("dynamics pick layers", () => {
  // the velocities the dynamics marks write on a note of the default velocity 0.8 (velocity and default modes)
  const written = Object.fromEntries(LEVELS.map((l) => [l, Math.min(1, 0.8 * LEVEL_FACTOR[l])]));
  const pick = (id: InstrumentId) => Object.fromEntries(LEVELS.map((l) => [l, layerNames(manifest[INSTRUMENT_SOUNDS[id].sample], written[l])[0]]));

  it("clarinet: pp and p soft, mp and mf medium, f and ff loud", () => {
    expect(pick("clarinet")).toEqual({ pp: "soft", p: "soft", mp: "medium", mf: "medium", f: "loud", ff: "loud" });
  });

  it("trumpet: pp, p and mp soft; mf, f and ff loud", () => {
    expect(pick("trumpet")).toEqual({ pp: "soft", p: "soft", mp: "soft", mf: "loud", f: "loud", ff: "loud" });
  });

  it("an unmarked note (velocity 0.8) and the gain mode (velocity untouched) sit in the middle or loud layer, not the softest", () => {
    expect(layerNames(manifest.clarinet, 0.8)).toEqual(["medium"]);
    expect(layerNames(manifest.trumpet, 0.8)).toEqual(["loud"]);
  });
});

describe("the zones the loader builds", () => {
  it("are accepted by the saved sampler, with their loops and velocity ranges", async () => {
    const project = new Project();
    const track = project.addTrack("Clarinet", "midi");
    const zones = await buildZones(manifest.clarinet, set("clarinet"), fake);
    expect(zones).toHaveLength(33);
    project.setTrackSampler(track.id, { zones });
    const saved = project.tracks[0].sampler!.zones;
    expect(saved.every((z) => z.loopStart !== undefined && z.loopEnd! > z.loopStart!)).toBe(true);
    expect(new Set(saved.map((z) => `${z.lowVelocity}-${z.highVelocity}`)).size).toBe(3);
    expect(new Set(saved.map((z) => z.id)).size).toBe(33);
  });

  it("keep their loops and layers through a .dawproject save and open", async () => {
    const project = new Project();
    for (const id of ["clarinet", "trumpet", "flute"] as const) {
      const track = project.addTrack(instrumentName(id), "midi");
      project.setTrackSampler(track.id, { zones: await buildZones(manifest[id], set(id), fake) });
    }
    const reopened = openDawProject(saveDawProject(project)).project;
    expect(reopened.tracks).toHaveLength(3);
    reopened.tracks.forEach((t, i) => {
      const before = project.tracks[i].sampler!.zones;
      const after = t.sampler!.zones;
      expect(after).toHaveLength(before.length);
      before.forEach((z, k) => {
        expect(after[k].loopStart).toBeCloseTo(z.loopStart!, 4);
        expect(after[k].loopEnd).toBeCloseTo(z.loopEnd!, 4);
        expect(after[k].lowVelocity).toBeCloseTo(z.lowVelocity ?? 0, 3);
        expect(after[k].highVelocity).toBeCloseTo(z.highVelocity ?? 1, 3);
        expect(after[k].rootNote).toBe(z.rootNote);
      });
    });
  });
});

describe("the first set of a score", () => {
  const piano = manifest.piano as number[];
  const zonesFor = async (id: InstrumentId, low: number, high: number) =>
    buildZones(manifest[INSTRUMENT_SOUNDS[id].sample], set(id), fake, { low, high });
  /** The root a note plays on in a set: the zone whose keys hold it (one layer). */
  const rootOf = (zones: { rootNote?: number; lowNote?: number; highNote?: number }[], note: number) =>
    zones.find((z) => z.lowNote! <= note && note <= z.highNote!)!.rootNote;

  it("picks the roots the notes sound on, plus half a zone each side, and the notes sound on the same roots as in the full set", async () => {
    const roots = neededRoots(piano, 60, 67);
    expect(roots).toEqual([56, 60, 64, 68]);
    const full = await buildZones(manifest.piano, set("piano"), fake);
    const first = await zonesFor("piano", 60, 67);
    expect(first).toHaveLength(roots.length);
    for (let note = 60; note <= 67; note++) expect(rootOf(first, note), `note ${note}`).toBe(rootOf(full, note));
  });

  it("still covers the whole keyboard: a note outside the span plays from the nearest root, shifted", async () => {
    const first = await zonesFor("piano", 60, 67);
    expect(Math.min(...first.map((z) => z.lowNote!))).toBe(0);
    expect(Math.max(...first.map((z) => z.highNote!))).toBe(127);
    for (let note = 0; note <= 127; note++)
      expect(
        first.filter((z) => z.lowNote! <= note && note <= z.highNote!),
        `note ${note}`,
      ).toHaveLength(1);
    expect(rootOf(first, 30)).toBe(56);
    expect(rootOf(first, 100)).toBe(68);
  });

  it("takes every velocity layer of a layered set, each with its own roots", async () => {
    const first = await zonesFor("clarinet", 70, 74);
    expect(new Set(first.map((z) => z.lowVelocity)).size).toBe(3);
    const counts = [0, 1, 2].map((i) => first.filter((z) => z.id!.includes(["soft", "medium", "loud"][i])).length);
    expect(counts.every((n) => n > 0 && n < 11)).toBe(true);
  });

  it("is the whole set when the notes span the keyboard", async () => {
    expect(await zonesFor("piano", 0, 127)).toHaveLength(piano.length);
  });

  it("takes only the drums the pattern hits, and the zones keep their ids", async () => {
    const kit = JSON.parse(readFileSync(new URL("drums/manifest.json", dir), "utf8")) as KitManifest;
    const all = await buildKitZones(kit, { name: "Drums" }, fake);
    const some = await buildKitZones(kit, { name: "Drums" }, fake, undefined, new Set([36, 38, 42]));
    expect(new Set(some.map((z) => z.rootNote))).toEqual(new Set([36, 38, 42]));
    expect(some.length).toBeLessThan(all.length);
    const ids = new Set(all.map((z) => z.id));
    expect(some.every((z) => ids.has(z.id))).toBe(true);
  });
});
