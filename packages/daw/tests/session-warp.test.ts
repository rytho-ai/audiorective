import { expect, test } from "vitest";
import { Project, openDawProject, saveDawProject, sessionFor, type AudioClip } from "../src";
import { sessionWarp } from "../src/internal/session-warp";
import { xsdViolations } from "./helpers/xsd";

// A warped clip copied to a Session slot must keep its warp, and the Session must read one steady speed from it; both survive a save and an open of the file.
test("copyToSlot of a warped clip keeps its mode and markers, gives the Session its overall tempo, and the slot survives save and open", async () => {
  const project = new Project({ title: "Warped slot", bpm: 100 });
  const track = project.addTrack("Loop", "audio");
  // 8 s of recording over 16 beats from beat 4, uneven inside (3 s take 4 beats, then 5 s take 12): the overall speed is 8 s per 16 beats, a 120 BPM recording.
  const audio = { sampleRate: 1000, channels: [Float32Array.from({ length: 8000 }, (_, i) => i / 8000)] };
  const clip = project.addAudioClip(track.id, audio, 4, {
    warp: {
      mode: "stretch",
      markers: [
        { source: 0, beat: 4 },
        { source: 3, beat: 8 },
        { source: 8, beat: 20 },
      ],
    },
  });
  const grid = sessionFor(project);
  const slot = { trackId: track.id, sceneId: grid.addScene().id };
  const copy = grid.copyToSlot(clip.id, slot) as AudioClip & { warp: NonNullable<AudioClip["warp"]> };

  // The copy sits at beat 0 with the same shape, and the original is untouched.
  expect([copy.time, copy.duration, copy.warp.mode]).toEqual([0, 16, "stretch"]);
  expect(copy.warp.markers).toEqual([
    { source: 0, beat: 0 },
    { source: 3, beat: 4 },
    { source: 8, beat: 16 },
  ]);
  expect(project.tracks[0]!.clips).toEqual([clip]);
  const played = sessionWarp(copy);
  expect([played.mode, played.bpm, played.from, played.to]).toEqual(["stretch", 120, 0, 8]);
  expect(sessionWarp({ ...copy, warp: { ...copy.warp, mode: "repitch" } }).mode).toBe("repitch");

  const bytes = saveDawProject(project);
  expect(await xsdViolations([{ name: "warped slot", bytes }])).toEqual([]);
  const reopened = openDawProject(bytes);
  expect(reopened.warnings).toEqual([]);
  const back = sessionFor(reopened.project).audioClipAt(slot)!;
  expect([back.time, back.duration, back.warp?.mode]).toEqual([0, 16, "stretch"]);
  expect(back.warp?.markers).toEqual(copy.warp.markers);
  expect(sessionWarp(back as typeof copy)).toEqual(played);
  reopened.project.dispose();
  project.dispose();
});
