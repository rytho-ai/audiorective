import { Clock } from "@audiorective/clock";
import { expect, test } from "vitest";
import { ClipLauncher } from "../src/ClipLauncher";

// Scheduling-jitter allowance for "starts now": far below the next `1m` boundary (2 s at the default 120 BPM).
const START_NOW_JITTER = 0.05;

/**
 * Starts a clock with no time while a scene launch waits, and reports what the launcher scheduled.
 * `late` freezes the main thread between `clock.start()` and the first window fill (a microtask) until the audio clock is
 * that many seconds past beat 0, like a slow CI runner.
 */
async function startNow(late: number) {
  const context = new AudioContext({ sampleRate: 48000 });
  await context.resume();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const clock = new Clock({ context });
  const started: number[] = [];
  const scheduled: { when: number; audioNow: number }[] = [];
  const launcher = new ClipLauncher(
    { a: [{ buffer: context.createBuffer(1, 96000, 48000), loop: true }] },
    {
      context,
      quantize: "1m",
      // called synchronously where the launcher commits the launch, so currentTime here is the time it decided against
      onSchedule: ({ when }) => void scheduled.push({ when, audioNow: context.currentTime }),
    },
  );
  launcher.addEventListener("started", (event) => void started.push((event as unknown as { when: number }).when));
  clock.attach(launcher);
  launcher.launchScene(0);
  clock.start();
  const beat0 = clock.timeline.beatToTime(0);
  // Watch the audio clock, not page time: on a loaded runner it once stood still through a 40 ms block. The 2 s limit only stops a hang.
  if (late > 0) for (const end = performance.now() + 2000; context.currentTime < beat0 + late && performance.now() < end; );
  await new Promise((resolve) => setTimeout(resolve, 200));
  clock.dispose();
  launcher.dispose();
  await context.close();
  return { started, scheduled, beat0 };
}

// Launcher rule (commitPending): when = max(beat time, context.currentTime at commit); a beat already past starts now, never in the past.
function expectContract({ started, scheduled, beat0 }: Awaited<ReturnType<typeof startNow>>) {
  expect(started).toHaveLength(1);
  expect(scheduled).toHaveLength(1);
  const { audioNow } = scheduled[0];
  if (beat0 > audioNow) {
    // beat 0 was still ahead when the launch was scheduled: it begins exactly on it
    expect(Math.abs(started[0] - beat0)).toBeLessThan(0.0005);
    return "on-time";
  }
  // beat 0 had already passed (slow machine). `audioNow` and the launcher's own commit-time read are two reads of a live
  // clock the audio thread advances, so under load they can differ by several quanta; assert the contract instead of equality.
  expect(started[0]).toBeGreaterThanOrEqual(beat0); // never in the past
  // Not before the launch was decided. The launcher reads currentTime before `onSchedule` runs, and on a loaded CI runner the
  // audio thread moved 4 quanta between the two reads (started 0.1307 s, audioNow 0.1413 s), so allow the start-now jitter here too.
  expect(started[0]).toBeGreaterThanOrEqual(audioNow - START_NOW_JITTER);
  expect(started[0] - audioNow).toBeLessThan(START_NOW_JITTER); // starts now, not at the next boundary
  return "late";
}

test("a launch waiting for clock.start() with no time begins exactly on beat 0", async () => {
  expectContract(await startNow(0));
});

test("a launch waiting for clock.start() starts now when beat 0 has already passed", async () => {
  const result = await startNow(0.04);
  expect(expectContract(result)).toBe("late");
  expect(result.started[0] - result.beat0).toBeGreaterThan(0.02);
});
