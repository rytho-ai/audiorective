/**
 * A `warp: "stretch"` clip follows the transport tempo through a Signalsmith Stretch node with its pitch kept.
 *
 * One live run holds the scenario: a 4-beat loop recorded at 90 BPM (a 2 ms 3 kHz click on every beat plus a steady 440 Hz tone) is launched on a bar at 120 BPM, wraps its loop once,
 * is replaced on a beat by a second stretch clip whose scene sets 150 BPM, wraps again and is stopped on a beat. Every click must be heard at its beat of the transport's own timeline
 * (the grid of the tempo curve the clock plays), none may be missing or extra, and the tone must stay at 440 Hz at both tempos. A failure names the scenario and the time of the onset.
 */
import { Clock } from "@audiorective/clock";
import { afterEach, expect, test } from "vitest";
import { ClipLauncher } from "../src/ClipLauncher";
import { LiveCapture, sleep } from "./live-capture";

const RATE = 48_000;
const SRC_BPM = 90;
const BEATS = 4;
const CLICK = 0.25;

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** `BEATS` beats at `SRC_BPM`: a Hann-windowed 3 kHz burst of 2 ms centred at beat `k + CLICK`, over a 440 Hz sine of amplitude 0.08. */
function material(context: BaseAudioContext): AudioBuffer {
  const beat = 60 / SRC_BPM;
  const buffer = new AudioBuffer({ length: Math.round(BEATS * beat * RATE), sampleRate: RATE, numberOfChannels: 1 });
  const x = buffer.getChannelData(0);
  for (let i = 0; i < x.length; i++) x[i] = 0.08 * Math.sin((2 * Math.PI * 440 * i) / RATE);
  const half = Math.round(0.001 * RATE);
  for (let k = 0; k < BEATS; k++)
    for (let i = -half; i <= half; i++) {
      const index = Math.round((k + CLICK) * beat * RATE) + i;
      if (index >= 0 && index < x.length) x[index] += 0.9 * (0.5 + 0.5 * Math.cos((Math.PI * i) / half)) * Math.sin((2 * Math.PI * 3000 * i) / RATE);
    }
  void context;
  return buffer;
}

/** The energy-weighted centre (context seconds) of every burst above `threshold`, one per 100 ms. */
function clicks(x: Float32Array, first: number, threshold = 0.15): number[] {
  const out: number[] = [];
  const near = Math.round(0.002 * RATE);
  for (let i = 0; i < x.length; ) {
    if (Math.abs(x[i]!) <= threshold) {
      i++;
      continue;
    }
    let hi = i;
    for (let j = i; j < Math.min(x.length, hi + near + 1); j++) if (Math.abs(x[j]!) > threshold) hi = j;
    let e = 0;
    let m = 0;
    for (let j = Math.max(0, i - near); j < Math.min(x.length, hi + near); j++) {
      e += x[j]! * x[j]!;
      m += x[j]! * x[j]! * j;
    }
    out.push((first + m / e) / RATE);
    i = hi + Math.round(0.1 * RATE);
  }
  return out;
}

/** The frequency of a steady tone in `x` between two context times, from its rising zero crossings; the bursts are left out by choosing the window between two of them. */
function tone(x: Float32Array, first: number, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.max(1, Math.round(from * RATE) - first); i < Math.min(x.length, Math.round(to * RATE) - first); i++)
    if (x[i - 1]! < 0 && x[i]! >= 0) crossings.push(i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!));
  return crossings.length < 3 ? NaN : ((crossings.length - 1) * RATE) / (crossings.at(-1)! - crossings[0]!);
}

test("a stretch clip at 120 BPM from a 90 BPM source stays on the grid through a loop wrap, a scene tempo of 150 and a stop, and keeps its pitch", async () => {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const warnings: string[] = [];
  const clock = new Clock({ context, bpm: 120 });
  const spec = { buffer: material(context), loop: true, bpm: SRC_BPM, warp: "stretch" as const };
  const launcher = new ClipLauncher(
    { lead: [spec, spec] },
    { context, quantize: "1m", scenes: [{}, { tempo: 150 }], warn: (message) => warnings.push(message) },
  );
  const master = new GainNode(context);
  master.connect(context.destination);
  launcher.tracks.lead!.connect(master);
  cleanups.push(async () => {
    clock.stop();
    launcher.dispose();
    await context.close();
  });
  clock.attach(launcher);
  await context.resume();
  const capture = await LiveCapture.on(context, master, 1);
  const timeline = clock.timeline;
  const origin = context.currentTime;
  clock.start(origin + 0.3);

  // The conductor of the run: each step is made once the transport has passed its beat.
  const steps: Array<[number, () => void]> = [
    [1.3, () => launcher.tracks.lead!.clips[0]!.launch()], // starts on bar 2, beat 4
    [9.2, () => launcher.launchScene(1, { quantize: "4n" })], // a beat later, on beat 10, with the scene's 150 BPM
    [16.3, () => launcher.stopAll({ quantize: "4n" })], // stops on beat 17
  ];
  while (steps.length && context.currentTime - origin < 20) {
    if (clock.state.value === "playing" && timeline.timeToBeat(context.currentTime) >= steps[0]![0]) steps.shift()![1]();
    await sleep(10);
  }
  expect(steps, "the run did not reach its last step in 20 s").toEqual([]);
  while (timeline.timeToBeat(context.currentTime) < 17.6) await sleep(20);
  const ideal = Array.from({ length: 13 }, (_, k) => timeline.beatToTime(4 + k + CLICK));
  const windows = {
    slow: [timeline.beatToTime(5.4), timeline.beatToTime(6.1)],
    fast: [timeline.beatToTime(11.4), timeline.beatToTime(12.1)],
  } as const;
  clock.stop();
  const { first, data, dropouts } = await capture.stop();

  const at = (time: number) => `${(time - origin).toFixed(2)} s`;
  const heard = clicks(data[0]!, first);
  const gaps = dropouts.map((gap) => [gap.startFrame / RATE - 0.01, gap.endFrame / RATE + 0.01] as const);
  const used = new Set<number>();
  const faults: string[] = [];
  let worst = 0;
  ideal.forEach((time, k) => {
    if (gaps.some(([a, b]) => time >= a && time <= b)) return; // an audio-thread dropout of the page, not of the engine
    const index = heard.findIndex((click, i) => !used.has(i) && Math.abs(click - time) < 0.08);
    if (index < 0) return void faults.push(`no onset heard at ${at(time)} (beat ${4 + k + CLICK})`);
    used.add(index);
    const error = (heard[index]! - time) * 1000;
    worst = Math.max(worst, Math.abs(error));
    if (Math.abs(error) > 5) faults.push(`onset at ${at(time)} (beat ${4 + k + CLICK}) is ${error.toFixed(1)} ms off the grid`);
  });
  heard.forEach((click, i) => {
    if (!used.has(i) && !gaps.some(([a, b]) => click >= a && click <= b)) faults.push(`extra click at ${at(click)}`);
  });
  const slow = tone(data[0]!, first, ...windows.slow);
  const fast = tone(data[0]!, first, ...windows.fast);
  console.info(
    `[launcher stretch] ${ideal.length} onsets, max |error| ${worst.toFixed(2)} ms, tone ${slow.toFixed(1)} Hz at 120 BPM and ${fast.toFixed(1)} Hz at 150 BPM, dropouts ${dropouts.length}`,
  );
  expect(faults, `stretch clip, 120 then 150 BPM scene tempo, loop wraps at beats 8 and 14: ${faults.join("; ")}`).toEqual([]);
  expect(slow, `tone at 120 BPM (${at(windows.slow[0])}) should stay 440 Hz, repitch would give 587`).toBeGreaterThan(440 * 0.98);
  expect(slow).toBeLessThan(440 * 1.02);
  expect(fast, `tone at 150 BPM (${at(windows.fast[0])}) should stay 440 Hz, repitch would give 733`).toBeGreaterThan(440 * 0.98);
  expect(fast).toBeLessThan(440 * 1.02);
  expect(warnings).toEqual([]);
}, 60_000);
