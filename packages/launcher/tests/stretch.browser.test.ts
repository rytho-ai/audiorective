/**
 * A `warp: "stretch"` clip follows the transport tempo through a Signalsmith Stretch node with its pitch kept.
 *
 * One live run holds the scenario: a 4-beat loop recorded at 90 BPM (a 2 ms 3 kHz click on every beat plus a steady 440 Hz tone) is launched on a bar at 120 BPM, wraps its loop once,
 * is replaced on a beat by a second stretch clip whose scene sets 150 BPM, wraps again and is stopped on a beat. Every click must be heard at its beat of the transport's own timeline
 * (the grid of the tempo curve the clock plays), none may be missing or extra, and the tone must stay at 440 Hz at both tempos. A failure names the scenario and the time of the onset.
 */
import { Clock } from "@audiorective/clock";
import { afterEach, describe, expect, test } from "vitest";
import { ClipLauncher, type StretchFactory } from "../src/ClipLauncher";
import type { ClipSpec } from "../src/types";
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

test("a stretch clip stays on the grid when the node is told of a loop wrap 700 ms late", async () => {
  const context = new AudioContext({ sampleRate: RATE });
  const clock = new Clock({ context, bpm: 120 });
  const real = (await import("signalsmith-stretch")).default as unknown as StretchFactory;
  let changes = 0;
  let late = 0;
  const factory: StretchFactory = async (...args) => {
    const node = await real(...args);
    const schedule = node.schedule.bind(node);
    node.schedule = async (change) => {
      if (++changes === 2) {
        late = change.output;
        while (context.currentTime < late + 0.7) await sleep(5);
      }
      return schedule(change);
    };
    return node;
  };
  const launcher = new ClipLauncher(
    { lead: [{ buffer: material(context), loop: true, bpm: SRC_BPM, warp: "stretch" }] },
    { context, stretch: factory },
  );
  const lead = launcher.tracks.lead!;
  lead.connect(context.destination);
  cleanups.push(async () => {
    clock.stop();
    launcher.dispose();
    await context.close();
  });
  clock.attach(launcher);
  await context.resume();
  await launcher.prepare([lead.clips[0]!]);
  const capture = await LiveCapture.on(context, lead, 1);
  const { timeline } = clock;
  lead.clips[0]!.launch();
  clock.start(context.currentTime + 0.3);
  while (timeline.timeToBeat(context.currentTime) < 5.6) await sleep(20);
  const wrap = timeline.beatToTime(BEATS);
  const grid = Array.from({ length: 5 }, (_, k) => timeline.beatToTime(k + 1 + CLICK));
  clock.stop();
  const { first, data, dropouts } = await capture.stop();
  expect(late, "the delayed change is the wrap").toBeCloseTo(wrap, 3);
  const heard = clicks(data[0]!, first);
  const captured = grid.filter((time) => !dropouts.some((gap) => time >= gap.startFrame / RATE - 0.01 && time <= gap.endFrame / RATE + 0.01));
  const unaided = captured.filter((time) => time > late && time < late + 0.7);
  expect(unaided.length, "the recording lost both clicks between the wrap and its late change, so it cannot judge the wrap").toBeGreaterThan(0);
  const errors = captured.map((time) => Math.min(...heard.map((click) => Math.abs(click - time))));
  expect(Math.max(...errors), "seconds off the beat").toBeLessThan(0.005);
}, 30_000);

test("a stretch clip launched too near its bar line starts late and still on the grid", async () => {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const clock = new Clock({ context, bpm: 120 });
  const launcher = new ClipLauncher(
    { lead: [{ buffer: material(context), loop: true, bpm: SRC_BPM, warp: "stretch" }] },
    { context, quantize: "1m" },
  );
  const master = new GainNode(context);
  master.connect(context.destination);
  const clip = launcher.tracks.lead!.clips[0]!;
  launcher.tracks.lead!.connect(master);
  cleanups.push(async () => {
    clock.stop();
    launcher.dispose();
    await context.close();
  });
  clock.attach(launcher);
  await context.resume();
  const capture = await LiveCapture.on(context, master, 1);
  const { timeline } = clock;
  clock.start(context.currentTime + 0.1);
  await launcher.prepare([clip]);

  // 10 to 50 ms before a bar line: nearer than the node needs to have the head of the clip
  let line = 0;
  for (let tries = 0; !line && tries < 5000; tries++) {
    const beat = timeline.timeToBeat(context.currentTime);
    const next = Math.ceil(beat / 4) * 4;
    if (next > 0 && next - beat < 0.1 && next - beat > 0.02) line = next;
    else await sleep(4);
  }
  clip.launch();
  while (timeline.timeToBeat(context.currentTime) < line + 5) await sleep(20);
  const late = clip.startedAt.value! - timeline.beatToTime(line);
  const grid = Array.from({ length: 4 }, (_, k) => timeline.beatToTime(line + 1 + k + CLICK));
  clock.stop();
  const { first, data, dropouts } = await capture.stop();
  expect(late, "the launch was near enough to its line to come in late").toBeGreaterThan(0.03);
  const heard = clicks(data[0]!, first);
  const errors = grid
    .filter((time) => !dropouts.some((gap) => time >= gap.startFrame / RATE - 0.01 && time <= gap.endFrame / RATE + 0.01))
    .map((time) => Math.min(...heard.map((click) => Math.abs(click - time))));
  expect(errors.length).toBeGreaterThan(0);
  expect(Math.max(...errors), "seconds off the beat").toBeLessThan(0.005);
}, 30_000);

test("a mono clip leaves the stretcher as mono: a panner after it gives it the level of the plain clip", async () => {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const clock = new Clock({ context, bpm: SRC_BPM });
  const buffer = material(context);
  const launcher = new ClipLauncher(
    {
      tone: [
        { buffer, loop: true, bpm: SRC_BPM, warp: false },
        { buffer, loop: true, bpm: SRC_BPM, warp: "stretch" },
      ],
    },
    { context, quantize: "none" },
  );
  const panner = new StereoPannerNode(context);
  panner.connect(context.destination);
  launcher.tracks.tone!.connect(panner);
  cleanups.push(async () => {
    clock.stop();
    launcher.dispose();
    await context.close();
  });
  clock.attach(launcher);
  await context.resume();
  await launcher.prepare([launcher.tracks.tone!.clips[1]!]);
  const capture = await LiveCapture.on(context, panner, 2);
  clock.start(context.currentTime + 0.05);
  const levels: number[] = [];
  const spans: Array<[number, number]> = [];
  for (const clip of launcher.tracks.tone!.clips) {
    clip!.launch();
    const from = context.currentTime + 0.5;
    while (context.currentTime < from + 0.6) await sleep(20);
    spans.push([from, from + 0.5]);
  }
  const { first, data } = await capture.stop();
  for (const [from, to] of spans) {
    // the middle of the samples by size: the clicks do not count
    const sizes = data[0]!
      .slice(Math.round(from * RATE) - first, Math.round(to * RATE) - first)
      .map(Math.abs)
      .sort();
    levels.push(sizes[Math.floor(sizes.length / 2)]!);
  }
  expect(levels[0]).toBeGreaterThan(0.02);
  expect(levels[1]! / levels[0]!).toBeGreaterThan(0.95);
  expect(levels[1]! / levels[0]!).toBeLessThan(1.05);
}, 30_000);

describe("a stretch clip that has to wait", () => {
  const burst = (seconds: number, length: number) => {
    const buffer = new AudioBuffer({ length: Math.round(length * RATE), sampleRate: RATE, numberOfChannels: 1 });
    const x = buffer.getChannelData(0);
    for (let i = 0; i < x.length; i++) x[i] = (i < seconds * RATE ? 0.8 : 0.05) * Math.sin((2 * Math.PI * 500 * i) / RATE);
    return buffer;
  };
  /** A launcher whose first stretch node takes `delay` ms to load. */
  async function rig(delay: number, tracks: (ClipSpec | null)[]) {
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const clock = new Clock({ context, bpm: 120 });
    const real = (await import("signalsmith-stretch")).default as unknown as StretchFactory;
    let first = true;
    const factory: StretchFactory = async (...args) => {
      if (first) await sleep(delay);
      first = false;
      return real(...args);
    };
    const launcher = new ClipLauncher({ lead: tracks }, { context, quantize: "4n", stretch: factory });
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
    return { context, clock, launcher, master, lead: launcher.tracks.lead! };
  }
  const until = async (context: AudioContext, time: number) => {
    while (context.currentTime < time) await sleep(10);
  };

  test("a one-shot that is shorter than the wait is heard late", async () => {
    const { context, clock, launcher, lead } = await rig(700, [{ buffer: burst(0.2, 0.4), loop: false, bpm: 120, warp: "stretch" }]);
    const events: string[] = [];
    for (const type of ["started", "ended"] as const) launcher.addEventListener(type, () => events.push(type));
    clock.start(context.currentTime + 0.05);
    lead.clips[0]!.launch();
    await until(context, context.currentTime + 2);
    expect(events).toEqual(["started", "ended"]);
  });

  test("its follow action keeps the beat it had", async () => {
    const bar = (): ClipSpec => ({ buffer: burst(0.05, 2.2), loop: false, bpm: 120, warp: "stretch" });
    const { context, clock, launcher, lead } = await rig(500, [{ ...bar(), follow: { after: "1m", next: [{ clip: "next" }] } }, bar()]);
    clock.start(context.currentTime + 0.05);
    lead.clips[0]!.launch();
    await until(context, clock.timeline.beatToTime(0) + 1);
    await launcher.prepare([lead.clips[1]!]);
    await until(context, clock.timeline.beatToTime(4.4));
    expect(lead.playing.value).toBe(lead.clips[1]);
    await context.suspend();
    expect(clock.beat - lead.clips[1]!.position!, "the beat the follower counts from").toBeCloseTo(4, 2);
  });

  test("launched at once, alone or as a scene, it begins at its head", async () => {
    const { context, clock, launcher, lead, master } = await rig(0, [{ buffer: burst(0.04, 1), loop: false, bpm: 120, warp: "stretch" }]);
    const clip = lead.clips[0]!;
    await launcher.prepare([clip]);
    clock.start(context.currentTime + 0.05);
    await until(context, context.currentTime + 0.3);
    for (const launch of [() => clip.launch({ quantize: "none" }), () => launcher.launchScene([clip], { quantize: "none" })]) {
      const capture = await LiveCapture.on(context, master, 1);
      launch();
      await until(context, context.currentTime + 0.6);
      const { data } = await capture.stop();
      expect(data[0]!.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0)).toBeGreaterThan(0.5);
      launcher.stopAll({ quantize: "none" });
      await until(context, context.currentTime + 0.2);
    }
  });

  test("launched at once while its node still loads, it begins at its head", async () => {
    const { context, clock, launcher, lead, master } = await rig(400, [{ buffer: burst(0.04, 1), loop: false, bpm: 120, warp: "stretch" }]);
    clock.start(context.currentTime + 0.05);
    await until(context, context.currentTime + 0.2);
    const capture = await LiveCapture.on(context, master, 1);
    launcher.launchScene([lead.clips[0]!], { quantize: "none" });
    await until(context, context.currentTime + 1.2);
    const { data } = await capture.stop();
    expect(data[0]!.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0)).toBeGreaterThan(0.5);
  });

  test("a stereo buffer put into a playing mono clip is heard in stereo", async () => {
    const { context, clock, launcher, lead, master } = await rig(0, [{ buffer: burst(4, 4), loop: true, bpm: 120, warp: "stretch" }]);
    const clip = lead.clips[0]!;
    await launcher.prepare([clip]);
    clock.start(context.currentTime + 0.05);
    clip.launch({ quantize: "none" });
    await until(context, context.currentTime + 0.4);
    const stereo = new AudioBuffer({ length: 4 * RATE, sampleRate: RATE, numberOfChannels: 2 });
    stereo.copyToChannel(burst(4, 4).getChannelData(0), 0);
    clip.configure({ buffer: stereo });
    await until(context, context.currentTime + 0.8);
    const capture = await LiveCapture.on(context, master, 2);
    await until(context, context.currentTime + 0.3);
    const { data } = await capture.stop();
    const peak = (x: Float32Array) => x.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    expect(peak(data[0]!)).toBeGreaterThan(0.6);
    expect(peak(data[1]!)).toBeLessThan(0.05);
  });
});
