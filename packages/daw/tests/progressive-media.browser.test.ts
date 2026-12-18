import { ManualTickSource } from "@audiorective/clock";
import { expect, test, vi } from "vitest";
import { AudioMedia, Project, Workspace, renderMixRange, sessionFor } from "../src";

const rate = 48000;
async function song(withIntro = false) {
  const project = new Project({ bpm: 60 });
  const track = project.addTrack("Recording", "audio");
  let deliver!: (bytes: Blob) => void;
  const media = new AudioMedia(
    new Promise<Blob>((resolve) => {
      deliver = resolve;
    }),
    rate,
    1,
    rate * 2,
  );
  const clip = project.addAudioMediaClip(track.id, media, 0);
  if (withIntro) {
    const intro = project.addTrack("Intro", "audio");
    project.addAudioClip(intro.id, { sampleRate: rate, channels: [new Float32Array(rate / 10).fill(0.25)] }, 0);
  }
  const ticks = new ManualTickSource();
  const context = new OfflineAudioContext(2, rate, rate);
  const workspace = await Workspace.create(context as unknown as AudioContext, project, { destination: context.destination, tickSource: ticks });
  // A ramp identifies the source position to within one sample.
  const source = Float32Array.from({ length: rate * 2 }, (_, i) => 0.1 + i / (rate * 4));
  return { media, project, track, clip, context, ticks, workspace, source, deliver: () => deliver(new Blob([source.buffer])) };
}

test.each(["play", "loop", "seek"])("join at the current recording offset after %s", async (mode) => {
  const { workspace, ticks, context, deliver, source } = await song(true);
  try {
    if (mode === "loop") {
      workspace.loop.setRegion({ startBeat: 0.125, endBeat: 0.375 });
      workspace.loop.setEnabled(true);
    }
    await workspace.play();
    ticks.tick();
    const step = 2048;
    const suspend = (frame: number) => context.suspend((frame - 64) / rate);
    let paused = suspend(step);
    const rendering = context.startRendering();
    const arrival = step * 12;
    let position = 0;
    for (let frame = step; frame < rate; frame += step) {
      await paused;
      if (mode === "seek" && frame === step * 4) workspace.seek(1);
      ticks.tick();
      if (frame === arrival) {
        position = workspace.position;
        if (mode === "loop") expect(position).toBeLessThan(0.375);
        if (mode === "seek") expect(position).toBeGreaterThan(1);
        deliver();
      }
      if (frame >= arrival) {
        await workspace.renderSettled();
        expect(workspace.player.isPlaying.value).toBe(true);
        if (frame === arrival) expect(workspace.position).toBe(position);
      }
      if (frame + step < rate) paused = suspend(frame + step);
      await context.resume();
    }
    const output = (await rendering).getChannelData(0);
    expect(output[rate / 20] * Math.SQRT2).toBeCloseTo(0.25, 4);
    expect(output.slice(rate / 4, arrival).every((x) => x === 0)).toBe(true);
    const at = arrival + 1024;
    expect(output[at] * Math.SQRT2).toBeCloseTo(source[Math.round(position * rate) + 1024], 4);
  } finally {
    workspace.dispose();
  }
});

test("one delivery fills a Session copy and preserves an earlier move through undo and redo", async () => {
  const { workspace, project, clip, track, deliver } = await song();
  try {
    const grid = sessionFor(project);
    const slot = grid.copyToSlot(clip.id, { trackId: track.id, sceneId: grid.addScene({ name: "Verse" }).id });
    project.edit("Move", () => project.moveClip(clip.id, track.id, 1));
    await workspace.flush();
    const version = project.cells.version.value;
    expect(project.cells.pendingClipIds.value).toEqual([clip.id, slot.id]);
    const changed = vi.fn();
    const unsubscribe = project.cells.pendingClipIds.subscribe(changed);
    expect(workspace.sessionClip(track.id, slot.id)).toBeNull();
    deliver();
    await expect.poll(() => workspace.sessionClip(track.id, slot.id)).not.toBeNull();
    expect(project.cells.pendingClipIds.value).toEqual([]);
    expect(changed.mock.calls.at(-1)?.[0]).toEqual([]);
    unsubscribe();
    expect(project.cells.version.value).toBe(version);
    project.undo();
    expect(project.tracks[0].clips[0].time).toBe(0);
    project.redo();
    expect(project.tracks[0].clips[0].time).toBe(1);
    expect(project.cells.pendingClipIds.value).toEqual([]);
  } finally {
    workspace.dispose();
  }
});

test("an offline mix includes audio delivered after render starts", async () => {
  const { workspace, project, deliver, source, media } = await song();
  try {
    const reads = vi.spyOn(media, "readFrames");
    const result = renderMixRange(workspace, { expectedVersion: project.cells.version.value, range: { startSeconds: 0, endSeconds: 1 } });
    await expect.poll(() => reads.mock.calls.length).toBeGreaterThan(0);
    deliver();
    const mix = await result;
    if (mix.status !== "rendered") throw new Error("Unexpected edit conflict");
    const { audio } = mix;
    expect(audio.channels[0][audio.sampleRate / 2] * Math.SQRT2).toBeCloseTo(source[rate / 2], 4);
  } finally {
    workspace.dispose();
  }
});
