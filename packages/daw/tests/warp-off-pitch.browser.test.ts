import { afterEach, describe, expect, test } from "vitest";
import { TimeStretch } from "@audiorective/effects/time-stretch";
import type { WaveStretchProcessor } from "@audiorective/player";
import { openWorkspace, Project, renderMixRange, saveWorkspace, sessionFor, Workspace, type AudioClip, type WorkspaceOptions } from "../src";
import { findAudioClip } from "../src/project-lookup";

// Turning a "stretch" warp off leaves the clip on a changed-pitch stand-in until the Workspace has rendered it. The clip here is a 440 Hz tone at half speed.
const RATE = 48000;
const context = new AudioContext({ sampleRate: RATE });
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const run of cleanup.splice(0).reverse()) run();
});

/** Rising zero crossings per second of `[from, to)` seconds. */
function hertz(samples: Float32Array, from: number, to: number, rate = RATE): number {
  let count = 0;
  for (let i = Math.floor(from * rate) + 1; i < Math.floor(to * rate); i++) if (samples[i - 1] < 0 && samples[i] >= 0) count++;
  return count / (to - from);
}
const tone = (seconds: number) => ({
  sampleRate: RATE,
  channels: [Float32Array.from({ length: seconds * RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE))],
});

async function song(options: WorkspaceOptions = {}, mode: "stretch" | "repitch" = "stretch") {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Audio", "audio");
  const clip = project.addAudioClip(track.id, tone(2), 0);
  project.setClipWarp(clip.id, { mode });
  project.setTempoChanges([{ beat: 0, bpm: 60 }]);
  project.clearHistory();
  const workspace = await Workspace.create(context, project, options);
  cleanup.push(
    () => project.dispose(),
    () => workspace.dispose(),
  );
  const current = (id = clip.id) => findAudioClip(project, id)!;
  const off = (id = clip.id) => project.edit("Warp off", () => void project.setClipWarp(id, null));
  const pitch = (id = clip.id) => hertz(current(id).channels![0], current(id).duration * 0.3, current(id).duration * 0.7);
  const mix = async (startSeconds = 1, endSeconds = 3) => {
    const result = await renderMixRange(workspace, { expectedVersion: project.cells.version.value, range: { startSeconds, endSeconds } });
    if (result.status !== "rendered") throw new Error(result.reason);
    return { hz: hertz(result.audio.channels[0], 0.2, 1.8), warnings: result.warningEntries.map(({ code }) => code) };
  };
  return { project, track, clip, workspace, current, off, pitch, mix };
}

describe("turning a stretch warp off keeps the pitch", () => {
  test("an export right after it has the pitch, with no stretch option, and the version and history do not move", async () => {
    const { project, current, off, mix, clip } = await song();
    off();
    expect(hertz(current().channels![0], 1, 3)).toBeCloseTo(220, -1);
    const version = project.cells.version.value;
    const history = project.cells.historyEntries.value;
    expect(await mix()).toEqual({ hz: expect.closeTo(440, -1), warnings: [] });
    expect(project.cells.version.value).toBe(version);
    expect(project.cells.historyEntries.value).toEqual(history);
    expect(current(clip.id)).toMatchObject({ time: 0, duration: 4, stretch: { ratio: 2 } });
  });

  test("a playing song changes over to the render by itself", async () => {
    const { workspace, off, pitch } = await song();
    await context.resume();
    await workspace.play();
    off();
    await expect.poll(() => Math.round(pitch() / 20) * 20, { timeout: 8000 }).toBe(440);
    const tap = context.createAnalyser();
    tap.fftSize = 16384;
    workspace.output.connect(tap);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(workspace.player.isPlaying.value).toBe(true);
    const live = new Float32Array(tap.fftSize);
    tap.getFloatTimeDomainData(live);
    workspace.output.disconnect(tap);
    expect(hertz(live, 0.02, 0.32)).toBeCloseTo(440, -1.3);
  });

  test("undo and redo step over the render without a conflict and keep the pitch", async () => {
    const { project, workspace, current, off, pitch, mix } = await song();
    off();
    project.edit("Move", () => void project.moveClip(current().id, project.tracks[0].id, 1));
    await workspace.flush();
    expect(pitch()).toBeCloseTo(440, -1);
    expect(project.undo().status).toBe("applied");
    expect((await mix()).hz).toBeCloseTo(440, -1);
    expect(project.undo().status).toBe("applied");
    expect(current().warp).toBeDefined();
    expect(project.redo().status).toBe("applied");
    expect(current().warp).toBeUndefined();
    expect((await mix()).hz).toBeCloseTo(440, -1);
    expect(project.redo().status).toBe("applied");
    expect(current().time).toBe(1);
    await workspace.flush();
    expect(pitch()).toBeCloseTo(440, -1);
  });

  test("a clip cut, copied or put in a slot before its render is ready is rendered too", async () => {
    const { project, track, clip, workspace, off, pitch } = await song();
    off();
    const copy = project.duplicateClip(clip.id, 10);
    const [left, right] = project.splitClip(clip.id, 1.5);
    const session = sessionFor(project);
    const slot = session.copyToSlot(copy.id, { sceneId: session.addScene("A").id, trackId: track.id });
    await workspace.flush();
    for (const { id } of [copy, left, right, slot]) expect(pitch(id)).toBeCloseTo(440, -1.3);
  });

  test("a warp with a tempo step inside keeps the pitch on both sides", async () => {
    const { project, off, mix } = await song();
    project.setTempoChanges([
      { beat: 0, bpm: 120 },
      { beat: 2, bpm: 60 },
    ]);
    off();
    expect((await mix(0, 2)).hz).toBeCloseTo(440, -1.3);
  });

  test("saving stores the render, so it reopens with the pitch and no stretch option", async () => {
    const { workspace, off } = await song();
    off();
    const again = await openWorkspace(context, await saveWorkspace(workspace));
    cleanup.push(() => again.dispose());
    const reopened = again.project.tracks[0].clips[0] as AudioClip;
    expect(hertz(reopened.channels![0], 1, 3)).toBeCloseTo(440, -1);
    expect(again.cells.warnings.value).toEqual([]);
  });

  test("a repitch warp keeps its moved pitch", async () => {
    const { off, mix } = await song({}, "repitch");
    off();
    expect(await mix()).toEqual({ hz: expect.closeTo(220, -1), warnings: [] });
  });

  test("without an engine the clip plays varispeed, and the Workspace and the export say so", async () => {
    const { workspace, off, mix } = await song({ warpStretch: false });
    off();
    expect(await mix()).toEqual({ hz: expect.closeTo(220, -1), warnings: ["stretch.varispeed"] });
    await workspace.flush();
    expect(workspace.cells.warningEntries.value.filter(({ code }) => code === "stretch.varispeed")).toHaveLength(1);
  });

  test("a failing processor warns once per clip and does not hang flush", async () => {
    const stretch: WaveStretchProcessor = { process: () => Promise.reject(new Error("broken")) };
    const { workspace, off, project, current } = await song({ stretch });
    off();
    await workspace.flush();
    await workspace.flush();
    expect(workspace.cells.warningEntries.value.map(({ code }) => code)).toEqual(["stretch.render-failed"]);
    expect(project.undo().status).toBe("applied");
    expect(current().warp).toBeDefined();
  });

  test("an app that renders the clip itself right after turning the warp off is left to it", async () => {
    const engine = await TimeStretch.load();
    cleanup.push(() => engine.dispose());
    const { project, clip, workspace, off, pitch, current } = await song({ stretch: engine });
    off();
    const prepared = await workspace.prepareAudioClipStretch(clip.id, 2, engine);
    project.edit("Stretch", () => void prepared.apply());
    await workspace.flush();
    expect(pitch()).toBeCloseTo(440, -1);
    expect(current().duration).toBe(4);
    expect(workspace.cells.warnings.value).toEqual([]);
  });
});
