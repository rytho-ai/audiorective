import { afterEach, expect, test } from "vitest";
import { Project, Workspace } from "../src";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** One audio track holding a 1 s clip at project second 0.5. */
async function setup() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Take", "audio");
  const clip = project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(RATE).fill(0.1)] }, 0.5);
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { workspace, context, clip };
}

/** Read the position and the audio clock either side of it, so a check is made in the audio clock's own terms. */
function sample(workspace: Workspace, context: AudioContext) {
  const before = context.currentTime;
  const position = workspace.auditionPosition();
  return { position, before, after: context.currentTime };
}

test("no audition has no position", async () => {
  const { workspace } = await setup();
  expect(workspace.auditionPosition()).toBeNull();
});

test("a range audition has no position while it loads, then reads its range", async () => {
  const { workspace, context } = await setup();
  const loading = workspace.auditionRange({ start: 0.5, end: 1.5 });
  // The cell is already on, but the audio origin is not fixed yet.
  expect(workspace.cells.auditioningRange.value).not.toBeNull();
  expect(workspace.auditionPosition()).toBeNull();
  await loading;
  const { position } = sample(workspace, context);
  expect(position?.kind).toBe("range");
  expect(position!.seconds).toBeGreaterThanOrEqual(0.5);
  expect(position!.seconds).toBeLessThan(1.5);
});

test("the range position advances with the audio clock", async () => {
  const { workspace, context } = await setup();
  await workspace.auditionRange({ start: 0.5, end: 60 });
  // Before the scheduled start the position sits at the range start, which is a clamp, not a reading: begin once it has moved, and and a 60 s range keeps the wrap far away.
  await expect.poll(() => workspace.auditionPosition()!.seconds, { interval: 5 }).toBeGreaterThan(0.5);
  const a = sample(workspace, context);
  await expect.poll(() => context.currentTime - a.after, { interval: 5 }).toBeGreaterThan(0.2);
  const b = sample(workspace, context);
  const moved = b.position!.seconds - a.position!.seconds;
  // Each read happened somewhere inside its before/after bracket of the audio clock.
  expect(moved).toBeGreaterThanOrEqual(b.before - a.after - 1e-9);
  expect(moved).toBeLessThanOrEqual(b.after - a.before + 1e-9);
});

test("the range position wraps at the range end and stays inside the range", async () => {
  const { workspace } = await setup();
  await workspace.auditionRange({ start: 0.5, end: 0.75 });
  let last = -1;
  let wrapped = false;
  await expect
    .poll(
      () => {
        const seconds = workspace.auditionPosition()!.seconds;
        expect(seconds).toBeGreaterThanOrEqual(0.5);
        expect(seconds).toBeLessThan(0.75);
        if (seconds < last) wrapped = true;
        last = seconds;
        return wrapped;
      },
      { interval: 5, timeout: 3000 },
    )
    .toBe(true);
});

test("a clip audition has no position while it loads, then counts seconds into the clip", async () => {
  const { workspace, context, clip } = await setup();
  const loading = workspace.auditionAudioClip(clip.id);
  expect(workspace.cells.auditioningClip.value).toBe(clip.id);
  expect(workspace.auditionPosition()).toBeNull();
  await loading;
  // Until the scheduled start the position sits at 0, which is a clamp, not a reading: begin once it has moved.
  await expect.poll(() => workspace.auditionPosition()!.seconds, { interval: 5 }).toBeGreaterThan(0);
  const a = sample(workspace, context);
  expect(a.position?.kind).toBe("clip");
  // Clip-local, not project, seconds: the clip sits at project second 0.5.
  expect(a.position!.seconds).toBeLessThan(1);
  await expect.poll(() => context.currentTime - a.after, { interval: 5 }).toBeGreaterThan(0.2);
  const b = sample(workspace, context);
  const moved = b.position!.seconds - a.position!.seconds;
  expect(moved).toBeGreaterThanOrEqual(b.before - a.after - 1e-9);
  expect(moved).toBeLessThanOrEqual(b.after - a.before + 1e-9);
});

test("a clip audition's position never passes the clip's duration and ends with it", async () => {
  const { workspace, clip } = await setup();
  await workspace.auditionAudioClip(clip.id);
  await expect
    .poll(
      () => {
        const position = workspace.auditionPosition();
        if (position) expect(position.seconds).toBeLessThanOrEqual(clip.duration);
        return position;
      },
      { interval: 5, timeout: 4000 },
    )
    .toBeNull();
  expect(workspace.cells.auditioningClip.value).toBeNull();
});

test("a range audition's position is null after it stops", async () => {
  const { workspace } = await setup();
  await workspace.auditionRange({ start: 0.5, end: 1.5 });
  expect(workspace.auditionPosition()).not.toBeNull();
  workspace.stopRangeAudition();
  expect(workspace.auditionPosition()).toBeNull();
});

test("a clip audition's position is null after it stops", async () => {
  const { workspace, clip } = await setup();
  await workspace.auditionAudioClip(clip.id);
  expect(workspace.auditionPosition()).not.toBeNull();
  workspace.stopClipAudition();
  expect(workspace.auditionPosition()).toBeNull();
});

test("a replacing audition hides the old position at once and reports its own once loaded", async () => {
  const { workspace, clip } = await setup();
  await workspace.auditionRange({ start: 0.5, end: 1.5 });
  expect(workspace.auditionPosition()?.kind).toBe("range");
  const replacing = workspace.auditionAudioClip(clip.id);
  expect(workspace.auditionPosition()).toBeNull();
  await replacing;
  expect(workspace.auditionPosition()?.kind).toBe("clip");
  const again = workspace.auditionRange({ start: 0.5, end: 1.5 });
  expect(workspace.auditionPosition()).toBeNull();
  await again;
  expect(workspace.auditionPosition()?.kind).toBe("range");
});

test("the position is not tracked: reading it does not subscribe an effect", async () => {
  const { effect } = await import("@audiorective/core");
  const { workspace } = await setup();
  await workspace.auditionRange({ start: 0.5, end: 1.5 });
  let runs = 0;
  const stop = effect(() => {
    runs++;
    workspace.auditionPosition();
  });
  workspace.stopRangeAudition();
  stop();
  expect(runs).toBe(1);
});
