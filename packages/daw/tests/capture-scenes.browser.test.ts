import type { SoundFactory } from "@audiorective/core";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, renderMixRange, renderSession, sessionFor } from "../src";
import type { Project as RecipeProject } from "../src";
import { fillSession } from "./session-slots";

const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const click: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 1000 });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.02 };
};

// The recipe of docs/daw-session.md "Capture a clip-grid performance into the arrangement", verbatim.
function captureScenes(project: RecipeProject, sceneIds: readonly string[], startBeat = 0): number {
  const session = sessionFor(project);
  const tempo = project.tempoMap;
  // Beats or seconds: a recording ends on a whole frame, so its passes can miss the end of a scene by parts of one. That is not another pass.
  const sliver = 1e-3;
  let cursor = startBeat;
  project.edit("Capture scenes", () => {
    for (const sceneId of sceneIds) {
      const end = cursor + session.sceneBeats(sceneId, { atBeat: cursor });
      const startSeconds = tempo.beatToSeconds(cursor);
      const endSeconds = tempo.beatToSeconds(end);
      for (const track of project.tracks) {
        const slot = { trackId: track.id, sceneId };
        const clip = session.clipAt(slot);
        if (!clip || !(clip.duration > 0)) continue;
        if (clip.kind === "midi") {
          const loop = clip.loop;
          const pass = loop ? Math.min(loop.endBeat - loop.startBeat, clip.duration) : clip.duration;
          for (let at = cursor; at < end - sliver; at += pass) {
            let copy = session.copyToArrangement(slot, { atBeat: at });
            if (loop) {
              project.setClipLoop(copy.id, null);
              copy = project.setClipSourceRange(copy.id, { start: loop.startBeat, end: loop.startBeat + pass });
            }
            if (at + pass > end + 1e-9) project.resizeClip(copy.id, { end });
          }
        } else if (clip.warp) {
          // A warped clip is measured in beats.
          for (let at = cursor; at < end - sliver; at += clip.duration) {
            const copy = session.copyToArrangement(slot, { atBeat: at });
            if (at + clip.duration > end + 1e-9) project.resizeClip(copy.id, { end });
          }
        } else {
          // Other audio is measured in seconds.
          for (let at = startSeconds; at < endSeconds - sliver; at += clip.duration) {
            const copy = session.copyToArrangement(slot, { atSeconds: at });
            if (at + clip.duration > endSeconds + 1e-9) project.resizeClip(copy.id, { end: endSeconds });
          }
        }
      }
      cursor = end;
    }
  });
  return cursor;
}

describe("capture scenes into the arrangement", () => {
  test("the recipe's arrangement renders like renderSession of the same scenes", async () => {
    const project = new Project({ bpm: 120 });
    const drums = project.addTrack("Drums", "midi");
    const hats = project.addTrack("Hats", "midi");
    const tone = project.addTrack("Tone", "audio");
    const loop = project.addTrack("Loop", "audio");
    const hit = (start: number) => ({ pitch: 60, velocity: 1, start, duration: 0.25 });
    // Scene 0: six beats (1.5 bars). Scene 1: one bar, with a looped clip. Scene 2: two bars where Hats' one-bar clip repeats and the audio clip (1 s) repeats.
    fillSession(project, drums.id, [
      { duration: 6, notes: [hit(0), hit(4)] },
      { duration: 4, notes: [hit(0.5), hit(2.5)] },
      { duration: 8, notes: [hit(0), hit(4)] },
    ]);
    fillSession(project, hats.id, [null, null, { duration: 4, notes: [hit(2)] }]);
    fillSession(project, tone.id, [
      null,
      null,
      { sampleRate: RATE, channels: [Float32Array.from({ length: RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE))] },
    ]);
    // A warped clip of four beats: in the six-beat scene it repeats once and is cut, in the eight-beat scene it plays twice.
    const ramp = { sampleRate: RATE, channels: [Float32Array.from({ length: RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 330 * i) / RATE))] };
    const session = sessionFor(project);
    while (session.scenes.length < 3) session.addScene();
    const source = project.addAudioClip(loop.id, ramp, 0, {
      warp: {
        mode: "repitch",
        markers: [
          { source: 0, beat: 0 },
          { source: 1, beat: 4 },
        ],
      },
    });
    for (const scene of [session.scenes[0]!, session.scenes[2]!]) session.copyToSlot(source.id, { trackId: loop.id, sceneId: scene.id });
    project.removeClip(source.id);
    const [odd, looped, long] = session.scenes.map((scene) => scene.id) as [string, string, string];
    project.setClipLoop(session.clipAt({ trackId: drums.id, sceneId: looped })!.id, { startBeat: 2, endBeat: 4 });
    expect(session.sceneBeats(odd)).toBe(6);
    expect(session.sceneBeats(looped)).toBe(2);
    expect(session.sceneBeats(long)).toBe(8);

    const instruments = { [drums.id]: { sound: click }, [hats.id]: { sound: click } };
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project, { workletUrl: worklet, instruments });
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    const scenes = [odd, looped, looped, long];
    const rendered = await renderSession(workspace, { scenes, tailSeconds: 0 });
    if (rendered.status !== "rendered") throw new Error(rendered.status);

    const clipsBefore = project.tracks.flatMap((track) => track.clips).length;
    const endBeat = captureScenes(project, scenes);
    expect(project.tracks.flatMap((track) => track.clips).length).toBeGreaterThan(clipsBefore);
    expect(endBeat).toBe(6 + 2 + 2 + 8);
    await workspace.flush();
    const captured = await renderMixRange(workspace, {
      expectedVersion: project.cells.version.value,
      range: { startBeat: 0, endBeat },
      prerollSeconds: 0,
    });
    if (captured.status !== "rendered") throw new Error(captured.status);

    const a = rendered.audio.channels[0]!;
    const b = captured.audio.channels[0]!;
    expect(rendered.durationSeconds).toBe(9);
    expect(b.length).toBe(a.length);
    let worst = 0;
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
    expect(worst).toBeLessThan(1e-4);
    expect(rendered.peakDbFS).toBeGreaterThan(-12);
    // The grid is untouched.
    expect(session.scenes.length).toBe(3);
  }, 120_000);
});
