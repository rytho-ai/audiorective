import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { encodeWavBytes } from "@audiorective/core";
import { Project, openDawProject, saveDawProject, type AudioClip, type AudioClipWarp } from "../src";
import { takeOpenedStretches } from "../src/internal/open-stretch";
import { parseTree, projectXmlOf, treeDifferences } from "./helpers/xml-tree";
import { xsdViolations } from "./helpers/xsd";

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/dawproject/${name}`, import.meta.url))));
/** Bitwig's own file: 4 s of 44.1 kHz audio (clicks at 0.5, 1.5, 2.5, 3.5 s) over 8 beats from beat 1, at 100 BPM, warped in beats. */
const B = fixture("b-bitwig-native.dawproject");
const editXml = (archive: Uint8Array, edit: (xml: string) => string) => {
  const entries = unzipSync(archive);
  entries["project.xml"] = strToU8(edit(strFromU8(entries["project.xml"])));
  return zipSync(entries);
};

const ramp = (seconds: number, rate = 1000) => ({
  sampleRate: rate,
  channels: [Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => i / (seconds * rate))],
});
const clipsOf = (project: Project) => project.tracks.flatMap((track) => track.clips).filter((clip): clip is AudioClip => clip.kind === "audio");
const markers = (...pairs: [number, number][]) => pairs.map(([source, beat]) => ({ source, beat }));

function song(extra: { mode?: "stretch" | "repitch"; markers?: AudioClipWarp["markers"]; options?: object; at?: number } = {}) {
  const project = new Project({ title: "Warped", bpm: 100 });
  const track = project.addTrack("Loop", "audio");
  const clip = project.addAudioClip(track.id, ramp(8), extra.at ?? 4, {
    warp: { mode: extra.mode ?? "stretch", markers: extra.markers ?? markers([0, 0], [3, 4], [8, 16]) },
    ...extra.options,
  });
  return { project, track, clip };
}

describe("a warped clip in a .dawproject file", () => {
  test("is written as Warps in beats, one Warp per marker, with no knot for a tempo change", async () => {
    const { project, clip } = song();
    project.setTempoChanges([{ beat: 10, bpm: 140 }]);
    const archive = saveDawProject(project);
    const xml = projectXmlOf(archive);
    expect(xml).toMatch(/<Warps [^>]*timeUnit="beats"/);
    const warps = [...xml.matchAll(/<Warp time="([^"]+)" contentTime="([^"]+)"\/>/g)].map((match) => [Number(match[1]), Number(match[2])]);
    // Marker beats from the clip's start (beat 4), recording seconds as they are.
    expect(warps).toEqual([
      [0, 0],
      [4, 3],
      [16, 8],
    ]);
    expect(xml).toContain(`time="${clip.time}" duration="${clip.duration}"`);
    expect(await xsdViolations([{ name: "warped", bytes: archive }])).toEqual([]);
    project.dispose();
  });

  test("reopens as the same warped clip: markers, beats, window, mode", () => {
    const { project, clip } = song();
    const reopened = openDawProject(saveDawProject(project)).project;
    const [back] = clipsOf(reopened);
    expect(back.warp?.mode).toBe("stretch");
    expect(back.warp?.markers).toHaveLength(3);
    back.warp!.markers.forEach((marker, i) => {
      expect(marker.source).toBeCloseTo(clip.warp!.markers[i].source, 11);
      expect(marker.beat).toBeCloseTo(clip.warp!.markers[i].beat, 11);
    });
    expect(back.time).toBeCloseTo(clip.time, 11);
    expect(back.duration).toBeCloseTo(clip.duration, 11);
    expect(back.sourceOffset).toBe(clip.sourceOffset);
    expect(back.channels![0]).toHaveLength(8000);
    reopened.dispose();
    project.dispose();
  });

  test("a looped clip keeps its loop and its length in the details; the standard form holds the first pass", () => {
    const { project, clip } = song();
    project.setClipLoop(clip.id, { startBeat: 4, endBeat: 8 });
    project.resizeClip(clip.id, { end: 40 });
    const looped = clipsOf(project)[0];
    const archive = saveDawProject(project);
    const reopened = openDawProject(archive).project;
    const [back] = clipsOf(reopened);
    expect(back.loop).toEqual({ startBeat: looped.loop && "startBeat" in looped.loop ? looped.loop.startBeat : 0, endBeat: 8 });
    expect(back.time).toBeCloseTo(looped.time, 11);
    expect(back.duration).toBeCloseTo(36, 9);
    expect(back.sourceOffset).toBe(looped.sourceOffset);
    expect(treeDifferences(parseTree(projectXmlOf(archive)), parseTree(projectXmlOf(saveDawProject(reopened))))).toEqual([]);
    reopened.dispose();
    project.dispose();
  });
});

describe("a clip Bitwig warps in beats", () => {
  test("is read as a warped clip: the file's markers, in beats, with the original window", () => {
    const { project, warnings } = openDawProject(B);
    expect(warnings.join()).not.toMatch(/Audio clip/);
    const [clip] = clipsOf(project);
    expect(clip.stretch).toBeUndefined();
    expect(clip.warp?.mode).toBe("stretch");
    expect(clip.warp?.markers).toEqual([
      { source: 0, beat: 1 },
      { source: 4, beat: 9 },
    ]);
    expect([clip.time, clip.duration, clip.sourceOffset, clip.sampleRate]).toEqual([1, 8, 0, 44_100]);
    expect(clip.channels![0]).toHaveLength(176_400);
    // No render to wait for: the clip is not a stretch.
    expect(takeOpenedStretches(project)).toHaveLength(0);
    // It follows the tempo: 8 beats are 4.8 s at 100 BPM and 4 s at 120.
    expect(project.clipSpanSeconds(clip).end - project.clipSpanSeconds(clip).start).toBeCloseTo(4.8, 9);
    project.setTempoChanges([{ beat: 0, bpm: 120 }]);
    const after = clipsOf(project)[0];
    expect(project.clipSpanSeconds(after).end - project.clipSpanSeconds(after).start).toBeCloseTo(4, 9);
    project.dispose();
  });

  test("an algorithm other than stretch is the repitch mode, kept as the file wrote it", () => {
    const { project } = openDawProject(editXml(B, (xml) => xml.replace('algorithm="stretch"', 'algorithm="raw"')));
    expect(clipsOf(project)[0].warp?.mode).toBe("repitch");
    expect(strFromU8(unzipSync(saveDawProject(project))["project.xml"])).toContain('algorithm="raw"');
    project.dispose();
  });

  test("the Bitwig README fixture: 2.8235 s over 8.00003 beats at 149 BPM, read and saved untouched", () => {
    const archive = zipSync({
      "project.xml": fixture("bitwig-readme/project.xml"),
      "metadata.xml": strToU8("<MetaData><Title>README</Title></MetaData>"),
      "audio/Drumfunk3 170bpm.wav": encodeWavBytes({ sampleRate: 48_000, channels: [new Float32Array(135_530), new Float32Array(135_530)] }),
    });
    const { project } = openDawProject(archive);
    const [clip] = clipsOf(project);
    expect(clip.warp?.mode).toBe("stretch");
    expect(clip.duration).toBeCloseTo(8.00003433227539, 9);
    const span = project.clipSpanSeconds(clip);
    expect(span.end - span.start).toBeCloseTo((8.00003433227539 * 60) / 149, 4);
    expect(treeDifferences(parseTree(projectXmlOf(archive)), parseTree(projectXmlOf(saveDawProject(project))))).toEqual([]);
    project.dispose();
  });
});
