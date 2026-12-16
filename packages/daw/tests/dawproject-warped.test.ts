import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { encodeWavBytes } from "@audiorective/core";
import { Project, openDawProject, saveDawProject, warpBeatToSource, type AudioClip, type AudioClipWarp } from "../src";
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
const WARPS = /<Warp time="0.0" contentTime="0.0"\/>\s*<Warp time="8.0" contentTime="4.0"\/>/;
const warpPoints = (archive: Uint8Array) =>
  [...projectXmlOf(archive).matchAll(/<Warp time="([^"]+)" contentTime="([^"]+)"\/>/g)].map((match) => [Number(match[1]), Number(match[2])]);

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

  test("the repitch mode is the audio's algorithm", () => {
    const { project } = song({ mode: "repitch" });
    expect(projectXmlOf(saveDawProject(project))).toContain('algorithm="repitch"');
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

  test("a save of a reopened file is the same XML: the round trip is lossless", () => {
    const { project } = song({ options: { envelope: { gain: 0.5, fadeIn: 0.25, fadeOut: 0.5 }, name: "Loop" } });
    const first = saveDawProject(project);
    const reopened = openDawProject(first).project;
    const second = saveDawProject(reopened);
    expect(treeDifferences(parseTree(projectXmlOf(first)), parseTree(projectXmlOf(second)))).toEqual([]);
    const [back] = clipsOf(reopened);
    expect(back.envelope?.gain).toBe(0.5);
    expect(back.envelope?.fadeIn).toBeCloseTo(0.25, 9);
    expect(back.envelope?.fadeOut).toBeCloseTo(0.5, 9);
    reopened.dispose();
    project.dispose();
  });

  test("a clip trimmed on both sides keeps its markers outside the window and its window", () => {
    const { project, clip } = song();
    const trimmed = project.resizeClip(clip.id, { start: 8, end: 14 }) as AudioClip;
    const reopened = openDawProject(saveDawProject(project)).project;
    const [back] = clipsOf(reopened);
    expect(back.sourceOffset).toBeCloseTo(trimmed.sourceOffset, 9);
    expect(back.channels![0]).toHaveLength(trimmed.channels![0].length);
    expect(back.time).toBeCloseTo(trimmed.time, 11);
    expect(back.duration).toBeCloseTo(trimmed.duration, 11);
    expect(back.warp!.markers).toHaveLength(trimmed.warp!.markers.length);
    for (const beat of [8, 10.5, 13.9]) expect(warpBeatToSource(back.warp!, beat)).toBeCloseTo(warpBeatToSource(trimmed.warp!, beat), 9);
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

  test("a tempo change after the save moves the clip in seconds and not in beats", () => {
    const { project } = song();
    const reopened = openDawProject(saveDawProject(project)).project;
    const [back] = clipsOf(reopened);
    const before = reopened.clipSpanSeconds(back);
    reopened.setTempoChanges([{ beat: 0, bpm: 200 }]);
    const after = reopened.clipSpanSeconds(clipsOf(reopened)[0]);
    expect(after.start).toBeCloseTo(before.start / 2, 9);
    expect(after.end - after.start).toBeCloseTo((before.end - before.start) / 2, 9);
    expect(clipsOf(reopened)[0].time).toBeCloseTo(back.time, 12);
    reopened.dispose();
    project.dispose();
  });

  test("a warped clip beside a seconds clip on one track saves and reopens in order", () => {
    const { project, track, clip } = song();
    const plain = project.addAudioClip(track.id, ramp(2), 0);
    project.addAudioClip(track.id, ramp(2), 30);
    const reopened = openDawProject(saveDawProject(project)).project;
    const found = clipsOf(reopened);
    expect(found).toHaveLength(3);
    expect(found.filter((c) => c.warp)).toHaveLength(1);
    expect(reopened.tracks[0].clips.map((c) => reopened.clipSpanSeconds(c).start)).toEqual(
      [...found.map((c) => reopened.clipSpanSeconds(c).start)].sort((a, b) => a - b),
    );
    expect(plain.warp).toBeUndefined();
    void clip;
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

  test("a save that changes nothing is the same file", () => {
    const { project } = openDawProject(B);
    const saved = saveDawProject(project);
    expect(treeDifferences(parseTree(projectXmlOf(B)), parseTree(projectXmlOf(saved)))).toEqual([]);
    expect(unzipSync(saved)["audio/click44.wav"]).toEqual(unzipSync(B)["audio/click44.wav"]);
    project.dispose();
  });

  test("two slopes are two segments, and the save is untouched", () => {
    const archive = editXml(B, (xml) =>
      xml.replace(WARPS, '<Warp time="0.0" contentTime="0.0"/><Warp time="4.0" contentTime="1.0"/><Warp time="8.0" contentTime="4.0"/>'),
    );
    const { project } = openDawProject(archive);
    const [clip] = clipsOf(project);
    expect(clip.warp?.markers).toEqual([
      { source: 0, beat: 1 },
      { source: 1, beat: 5 },
      { source: 4, beat: 9 },
    ]);
    expect(warpBeatToSource(clip.warp!, 3)).toBe(0.5);
    expect(warpBeatToSource(clip.warp!, 7)).toBe(2.5);
    expect(treeDifferences(parseTree(projectXmlOf(archive)), parseTree(projectXmlOf(saveDawProject(project))))).toEqual([]);
    project.dispose();
  });

  test("a tempo change inside the clip adds no marker: the warp stays steady in beats", () => {
    const archive = editXml(B, (xml) =>
      xml.replace(
        '<RealPoint value="100.000000" interpolation="linear" time="0.000000"/>',
        '<RealPoint value="100.000000" interpolation="hold" time="0.000000"/><RealPoint value="200.000000" interpolation="hold" time="5.000000"/>',
      ),
    );
    const { project } = openDawProject(archive);
    expect(project.tempoMap.changes).toEqual([{ beat: 5, bpm: 200 }]);
    const [clip] = clipsOf(project);
    expect(clip.warp?.markers).toHaveLength(2);
    // Beats 1 to 5 last 2.4 s and beats 5 to 9 last 1.2 s: 3.6 s for 4 s of audio.
    const span = project.clipSpanSeconds(clip);
    expect(span.end - span.start).toBeCloseTo(3.6, 9);
    expect(treeDifferences(parseTree(projectXmlOf(archive)), parseTree(projectXmlOf(saveDawProject(project))))).toEqual([]);
    // Moved, the clip's Warps are the same two points: no knot for the tempo change.
    project.moveClip(clip.id, project.tracks[1].id, 3);
    expect(warpPoints(saveDawProject(project))).toEqual([
      [0, 0],
      [8, 4],
    ]);
    project.dispose();
  });

  test("an algorithm other than stretch is the repitch mode, kept as the file wrote it", () => {
    const { project } = openDawProject(editXml(B, (xml) => xml.replace('algorithm="stretch"', 'algorithm="raw"')));
    expect(clipsOf(project)[0].warp?.mode).toBe("repitch");
    expect(strFromU8(unzipSync(saveDawProject(project))["project.xml"])).toContain('algorithm="raw"');
    project.dispose();
  });

  test("moving the clip changes its time only", async () => {
    const { project } = openDawProject(B);
    const [clip] = clipsOf(project);
    project.moveClip(clip.id, project.tracks[1].id, 5);
    const moved = saveDawProject(project);
    expect(treeDifferences(parseTree(projectXmlOf(B)), parseTree(projectXmlOf(moved)))).toEqual([expect.stringMatching(/Clip\[0\]@time$/)]);
    expect(warpPoints(moved)).toEqual(warpPoints(B));
    const back = clipsOf(openDawProject(moved).project)[0];
    expect(back.time).toBe(5);
    expect(back.warp?.markers[0]).toEqual({ source: 0, beat: 5 });
    project.dispose();
  });

  test("trimming, splitting and copying keep the original file and every piece plays what it played", () => {
    const { project } = openDawProject(B);
    const [clip] = clipsOf(project);
    project.setAudioClipEnvelope(clip.id, { gain: 0.5, fadeIn: 0.3, fadeOut: 0.2 });
    project.setClipName(clip.id, "Loop");
    const [head, tail] = project.splitClip(clip.id, 4) as [AudioClip, AudioClip];
    const copy = project.duplicateClip(tail.id, 20) as AudioClip;
    expect([head.time, head.duration, tail.time, tail.duration, copy.time]).toEqual([1, 4, 5, 4, 20]);
    const saved = saveDawProject(project);
    const files = Object.keys(unzipSync(saved)).filter((path) => path.startsWith("audio/"));
    // The pieces of the file's clip share its recording; the copy is a recording of its own (the window it was copied from).
    expect(files).toEqual(["audio/clip4.wav", "audio/click44.wav"]);
    // Each clip's Warps start at the clip's beat 0 and say which second of its file plays there.
    expect(warpPoints(saved)).toEqual([
      [0, 0],
      [4, 2],
      [0, 2],
      [4, 4],
      [0, 0],
      [4, 2],
    ]);
    const reopened = openDawProject(saved).project;
    const clips = clipsOf(reopened);
    expect(clips).toHaveLength(3);
    expect(clips.map((item) => item.warp?.mode)).toEqual(["stretch", "stretch", "stretch"]);
    expect(clips.map((item) => item.time)).toEqual([1, 5, 20]);
    expect(clips[0].envelope).toMatchObject({ gain: 0.5 });
    expect(clips[0].envelope!.fadeIn).toBeCloseTo(0.3, 9);
    expect(clips[0].envelope!.fadeOut).toBe(0);
    expect(reopened.clipName(clips[0].id)).toBe("Loop");
    expect(clips[1].sourceOffset).toBe(2);
    expect(clips[2].sourceOffset).toBe(0);
    expect(warpBeatToSource(clips[2].warp!, 22)).toBe(1);
    reopened.dispose();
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

  test("twenty cycles of split, trim and move leave the speed within 1e-9 of the file's 0.5 s per beat", () => {
    let bytes = B;
    const speeds: number[] = [];
    for (let cycle = 0; cycle < 20; cycle++) {
      const { project } = openDawProject(bytes);
      const found = clipsOf(project);
      expect(found.length).toBeGreaterThan(0);
      for (const clip of found)
        speeds.push(
          ...clip
            .warp!.markers.slice(1)
            .map((marker, i) => (marker.source - clip.warp!.markers[i].source) / (marker.beat - clip.warp!.markers[i].beat)),
        );
      const clip = found.at(-1)!;
      const track = project.tracks.find((item) => item.clips.some((other) => other.id === clip.id))!;
      if (cycle % 4 === 0 && clip.duration > 0.2) {
        const [, right] = project.splitClip(clip.id, clip.duration * (0.31 + cycle / 100));
        project.resizeClip(right.id, { start: right.time + 0.0123457 });
      } else if (cycle % 4 === 1 && clip.duration > 0.1) project.resizeClip(clip.id, { end: clip.time + clip.duration - 0.0234567 });
      else if (cycle % 4 === 2 && clip.duration > 0.1) project.resizeClip(clip.id, { start: clip.time + 0.0171 });
      else project.moveClip(clip.id, track.id, clip.time + 0.37);
      bytes = saveDawProject(project);
      project.dispose();
    }
    expect(speeds.length).toBeGreaterThan(20);
    for (const speed of speeds) expect(Math.abs(speed - 0.5)).toBeLessThan(1e-9);
  }, 60_000);

  test("a warped clip added to a file from another application lands in a beats lane and reopens", () => {
    const { project } = openDawProject(B);
    const track = project.tracks[1];
    project.addAudioClip(track.id, ramp(2, 44_100), 20, { warp: { mode: "repitch", markers: markers([0, 0], [2, 4]) } });
    const saved = saveDawProject(project);
    const reopened = openDawProject(saved).project;
    const found = clipsOf(reopened);
    expect(found.map((clip) => [clip.time, clip.duration, clip.warp?.mode])).toEqual([
      [1, 8, "stretch"],
      [20, 4, "repitch"],
    ]);
    reopened.dispose();
    project.dispose();
  });
});
