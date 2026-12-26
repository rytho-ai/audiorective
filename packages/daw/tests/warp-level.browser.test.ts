/** A warp changes when a recording sounds, not how loud it is: a mono clip meets the track's pan as mono, warped or not. */
import { afterEach, expect, test } from "vitest";
import { Project, Workspace, renderMixRange, sessionFor } from "../src";

const RATE = 48_000;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const tone = Float32Array.from({ length: RATE * 4 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE));

async function open(project: Project) {
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { workspace, context };
}

test.each([
  ["mono", 1, 0],
  ["mono, panned", 1, 0.5],
  ["stereo", 2, 0],
])("a %s clip keeps its level when it is warped", async (_, channels, pan) => {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Tone", "audio");
  project.setTrackPan(track.id, pan);
  const clip = project.addAudioClip(track.id, { sampleRate: RATE, channels: Array.from({ length: channels }, () => tone) }, 0);
  const { workspace } = await open(project);
  const level = async () => {
    const mix = await renderMixRange(workspace, { expectedVersion: project.cells.version.value, range: { startSeconds: 1, endSeconds: 3 } });
    if (mix.status !== "rendered") throw new Error(mix.reason);
    return mix.audio.channels.map((x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length));
  };
  const plain = await level();
  project.setClipWarp(clip.id, { mode: "stretch" });
  const warped = await level();
  for (const side of [0, 1]) expect(warped[side]! / plain[side]!).toBeCloseTo(1, 1);
});

test("a MIDI slot lasts its own beats wherever the time signature has changed", async () => {
  const project = new Project({ bpm: 480, signature: [4, 4] });
  project.setTimeSignatureChanges([{ beat: 16, numerator: 3, denominator: 4 }]);
  const track = project.addTrack("Keys", "midi");
  project.setTrackSampler(track.id, {
    zones: [{ id: "z", name: "z", audio: { sampleRate: RATE, channels: [tone] }, rootNote: 60, lowNote: 0, highNote: 127, release: 0.01, volume: 1 }],
  });
  const scene = sessionFor(project).addScene();
  const slot = { trackId: track.id, sceneId: scene.id };
  const clip = sessionFor(project).setMidiClip(slot, { duration: 12, notes: [{ pitch: 60, start: 0, duration: 1, velocity: 1 }] });
  const { workspace, context } = await open(project);
  workspace.seek(project.tempoMap.beatToSeconds(16));
  const launched = workspace.sessionClip(track.id, clip.id)!;
  launched.launch();
  await workspace.play();
  let furthest = 0;
  const until = context.currentTime + 1.45; // 12 beats at 480 BPM are 1.5 s, three bars of 3/4 only 1.125 s
  while (context.currentTime < until) {
    furthest = Math.max(furthest, launched.position ?? 0);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(furthest).toBeGreaterThan(10);
});
