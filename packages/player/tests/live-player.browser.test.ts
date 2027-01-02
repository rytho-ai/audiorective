import { afterEach, describe, expect, test, vi } from "vitest";
import { LivePlayer } from "../src/LivePlayer";
import { LiveCapture, played, sleep, type Dropout } from "./helpers/live-capture";

const contexts: AudioContext[] = [];
async function rig(sampleRate?: number) {
  const ctx = new AudioContext({ sampleRate });
  contexts.push(ctx);
  await ctx.resume();
  const player = new LivePlayer(ctx);
  await player.ready;
  const capture = await LiveCapture.on(ctx, player.output, 1);
  return { ctx, player, capture };
}
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const ctx of contexts.splice(0)) await ctx.close();
});

/** Makes a change while the audio clock stands still. On a busy machine the player's 10 ms lead can pass first; a buffer source then starts late and stays behind the playhead. */
async function held(ctx: AudioContext, change: () => void) {
  await ctx.suspend();
  change();
  await ctx.resume();
}

/** Makes a change while the audio clock runs, and it moves on by 30 ms while the first buffer source is built. */
function slowly(ctx: AudioContext, change: () => void) {
  const Source = AudioBufferSourceNode;
  let built = 0;
  vi.stubGlobal(
    "AudioBufferSourceNode",
    class extends Source {
      constructor(...args: ConstructorParameters<typeof Source>) {
        super(...args);
        const until = ctx.currentTime + 0.03;
        if (!built++) while (ctx.currentTime < until);
      }
    },
  );
  change();
  expect(built).toBe(1);
}

function makeBuffer(ctx: BaseAudioContext, seconds: number, fn: (t: number, i: number) => number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.round(seconds * ctx.sampleRate), numberOfChannels: 2, sampleRate: ctx.sampleRate });
  const x = new Float32Array(buffer.length);
  for (let i = 0; i < x.length; i++) x[i] = fn(i / ctx.sampleRate, i);
  buffer.copyToChannel(x, 0);
  buffer.copyToChannel(x, 1);
  return buffer;
}
const sine = (ctx: BaseAudioContext, seconds: number, hz = 440) => makeBuffer(ctx, seconds, (t) => 0.5 * Math.sin(2 * Math.PI * hz * t));
/** 3 kHz 2 ms bursts at source times `first + k * spacing`, on silence. */
function bursts(ctx: BaseAudioContext, seconds: number, first: number, spacing: number) {
  return makeBuffer(ctx, seconds, (t) => {
    const k = Math.round((t - first) / spacing);
    const d = t - (first + k * spacing);
    return k >= 0 && Math.abs(d) < 0.001 ? 0.9 * (0.5 + 0.5 * Math.cos((Math.PI * d) / 0.001)) * Math.sin(2 * Math.PI * 3000 * d) : 0;
  });
}

/** Frequency of a near-sine over [a, b) frames by interpolated rising zero crossings. */
function freq(x: Float32Array, a: number, b: number, sr: number): number {
  const at: number[] = [];
  for (let i = Math.max(a, 1); i < Math.min(b, x.length); i++) if (x[i - 1]! <= 0 && x[i]! > 0) at.push(i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!));
  return at.length < 3 ? 0 : ((at.length - 1) * sr) / (at[at.length - 1]! - at[0]!);
}
const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);
const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.slice(a, b).reduce((s, v) => s + v * v, 0) / Math.max(1, b - a));
/** Context frames of each 2 ms burst: the centre of the |x| peak above half the maximum, one per `gap` frames. */
function burstFrames(x: Float32Array, gap: number): number[] {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const out: number[] = [];
  let i = 0;
  while (i < x.length) {
    if (Math.abs(x[i]!) > peak * 0.35) {
      let lo = i,
        hi = i;
      for (let j = i; j < Math.min(x.length, i + 120); j++) if (Math.abs(x[j]!) > peak * 0.35) hi = j;
      out.push((lo + hi) / 2);
      i = hi + gap;
    } else i++;
  }
  return out;
}
/** Largest sample-to-sample step between rendered samples: `dropouts` are the frames a busy machine did not render, in frames of a capture that begins at `first`. */
const maxStep = (x: Float32Array, a: number, b: number, dropouts: readonly Dropout[] = [], first = 0) => {
  let m = 0;
  for (let i = a + 1; i < b; i++) {
    if (dropouts.some(({ startFrame, endFrame }) => first + i >= startFrame && first + i <= endFrame)) continue;
    m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  }
  return m;
};

describe("LivePlayer keylock", () => {
  test("keeps pitch within 2 cents over rates 0.92 to 1.16, and follows rate with keylock off", async () => {
    for (const rate of [0.92, 1, 1.08, 1.16]) {
      const { ctx, player, capture } = await rig();
      await player.load(sine(ctx, 8));
      player.params.keylock.value = true;
      player.params.rate.value = rate;
      player.play();
      await played(ctx, 1900);
      const { first, data } = await capture.stop();
      const sr = ctx.sampleRate;
      const f = freq(data[0]!, Math.round(sr * 1.0), Math.round(sr * 1.8), sr);
      expect(Math.abs(cents(f, 440)), `rate ${rate}: ${f} Hz`).toBeLessThan(2);
      expect(first).toBeGreaterThan(-1);
      player.dispose();
    }
    const { ctx, player, capture } = await rig();
    await player.load(sine(ctx, 8));
    player.params.rate.value = 1.16;
    player.play();
    await played(ctx, 1200);
    const { data } = await capture.stop();
    const f = freq(data[0]!, Math.round(ctx.sampleRate * 0.5), Math.round(ctx.sampleRate * 1.1), ctx.sampleRate);
    expect(Math.abs(cents(f, 440 * 1.16))).toBeLessThan(3);
  }, 30000);

  test("keeps pitch within 2 cents through a live rate ramp", async () => {
    const { ctx, player, capture } = await rig();
    await player.load(sine(ctx, 10));
    player.params.keylock.value = true;
    player.play();
    await played(ctx, 700);
    const t = ctx.currentTime + 0.05;
    player.params.rate.setValueAtTime(0.92, t).linearRampToValueAtTime(1.16, t + 1.5);
    await played(ctx, 2400);
    const { first, data } = await capture.stop();
    const sr = ctx.sampleRate;
    const start = Math.round(t * sr) - first;
    for (let k = 0; k < 6; k++) {
      const a = start + Math.round(sr * (0.1 + k * 0.25));
      const f = freq(data[0]!, a, a + Math.round(sr * 0.2), sr);
      expect(Math.abs(cents(f, 440)), `window ${k}: ${f}`).toBeLessThan(2);
    }
    expect(player.params.rate.value).toBeGreaterThan(1.1);
  }, 20000);
});

describe("LivePlayer position", () => {
  const engines = [
    { name: "buffer source (keylock off)", keylock: false, start: held },
    { name: "buffer source that takes longer than the lead to build", keylock: false, start: slowly },
    { name: "Signalsmith (keylock on)", keylock: true, start: held },
  ];
  for (const { name, keylock, start } of engines) {
    test(`position matches the heard audio within 5 ms, ${name}, rate 1.08, through a loop`, async () => {
      const { ctx, player, capture } = await rig();
      const first = 0.1;
      const spacing = 0.25;
      await player.load(bursts(ctx, 20, first, spacing));
      player.params.keylock.value = keylock;
      player.params.rate.value = 1.08;
      player.seek(1.6);
      player.setLoop({ start: 1.6, end: 3.1 });
      await start(ctx, () => player.play());
      await played(ctx, 5500);
      const sr = ctx.sampleRate;
      const { first: f0, data } = await capture.stop();
      const frames = burstFrames(data[0]!, Math.round(sr * 0.1));
      expect(frames.length).toBeGreaterThan(12);
      let checked = 0;
      let worst = 0;
      for (const frame of frames) {
        const heardAt = (f0 + frame) / sr;
        const pos = player.positionAt(heardAt);
        const k = Math.round((pos - first) / spacing);
        const err = Math.abs(pos - (first + k * spacing));
        if (heardAt < 0.5) continue;
        worst = Math.max(worst, err);
        checked++;
      }
      expect(checked).toBeGreaterThan(10);
      expect(worst, `worst error ${(worst * 1000).toFixed(2)} ms`).toBeLessThan(0.005);
      expect(player.cells.position.value).toBeGreaterThanOrEqual(1.6);
      expect(player.cells.position.value).toBeLessThan(3.1);
      player.dispose();
    }, 20000);
  }

  test("keylock toggled while playing neither jumps nor clicks", async () => {
    const { ctx, player, capture } = await rig();
    const sr = ctx.sampleRate;
    await player.load(bursts(ctx, 20, 0.1, 0.25));
    player.params.rate.value = 1.08;
    // The model is re-anchored at each toggle, so sample it as it runs and read the heard time off that log.
    const log: { t: number; pos: number }[] = [];
    const sampler = setInterval(() => log.push({ t: ctx.currentTime, pos: player.positionAt() }), 5);
    await held(ctx, () => player.play());
    await played(ctx, 900);
    player.params.keylock.value = true;
    await played(ctx, 1200);
    await held(ctx, () => (player.params.keylock.value = false));
    await played(ctx, 1200);
    clearInterval(sampler);
    const { first: f0, data } = await capture.stop();
    let worst = 0;
    let checked = 0;
    for (const frame of burstFrames(data[0]!, Math.round(sr * 0.1))) {
      const heardAt = (f0 + frame) / sr;
      const i = log.findIndex((e) => e.t >= heardAt);
      if (heardAt < 0.6 || i < 1) continue;
      const a = log[i - 1]!;
      const b = log[i]!;
      const pos = a.pos + ((b.pos - a.pos) * (heardAt - a.t)) / Math.max(1e-9, b.t - a.t);
      worst = Math.max(worst, Math.abs(pos - (0.1 + Math.round((pos - 0.1) / 0.25) * 0.25)));
      checked++;
    }
    expect(checked).toBeGreaterThan(8);
    expect(worst, `worst ${(worst * 1000).toFixed(2)} ms`).toBeLessThan(0.006);
  }, 20000);
});

describe("LivePlayer clicks", () => {
  test("a late keylock switch still fades the old voice", async () => {
    const sampleRate = 48000;
    const { ctx, player, capture } = await rig(sampleRate);
    // CI measured a 3.01256x step on a sine (limit 1.35x). A constant signal makes a cut visible at any phase.
    await player.load(makeBuffer(ctx, 8, () => 0.5));
    player.play();
    const started = ctx.currentTime;
    while (ctx.currentTime < started + 0.1) await sleep(10);
    await ctx.suspend();
    const t = ctx.currentTime;
    const before = player.positionAt(t);
    // The main thread read the clock, then stalled for 20 ms before it could schedule the fade.
    const clock = vi.spyOn(ctx, "currentTime", "get").mockReturnValueOnce(t - 0.02);
    player.params.keylock.value = true;
    clock.mockRestore();
    await ctx.resume();
    while (ctx.currentTime < t + 0.06) await sleep(10);
    const { first, data, dropouts } = await capture.stop();
    const at = Math.round(t * sampleRate) - first;
    const x = data[0]!;
    expect(x[at - 1]).toBeCloseTo(0.5);
    const faded = at + Math.round(0.015 * sampleRate);
    const lost = dropouts.filter(({ startFrame, endFrame }) => startFrame <= first + faded && endFrame >= first + at - 1);
    expect(lost, "audio lost during the switch").toEqual([]);
    expect(maxStep(x, at - 1, faded)).toBeLessThan(0.03);
    expect(player.positionAt(t + 0.04)).toBeCloseTo(before + 0.04, 5);
    player.dispose();
  });

  test.each([0, 0.008, 0.02])("seek and pause use the fade deadline after a %s s stall", async (stall) => {
    const sr = 48000;
    const ctx = new OfflineAudioContext(1, sr, sr);
    const player = new LivePlayer(ctx, { stretch: false });
    player.output.connect(ctx.destination);
    await player.load(makeBuffer(ctx, 8, (t) => (t < 1 ? 0.5 : -0.5)));
    player.play();
    const seeking = ctx.suspend(0.2);
    const pausing = ctx.suspend(0.4);
    const rendered = ctx.startRendering();
    await seeking;
    const seekTime = ctx.currentTime;
    const clock = vi.spyOn(ctx, "currentTime", "get");
    clock.mockReturnValueOnce(seekTime - stall);
    player.seek(2);
    const delay = 0.01;
    expect(player.positionAt(seekTime + 0.1)).toBeCloseTo(2 + 0.1 - delay, 6);
    await ctx.resume();
    await pausing;
    const pauseTime = ctx.currentTime;
    // Also cover a stall inside the fade, between the clock read and the automation call.
    clock.mockReturnValueOnce(pauseTime - stall).mockReturnValueOnce(pauseTime - stall);
    player.pause();
    clock.mockRestore();
    expect(player.positionAt()).toBeCloseTo(2 + pauseTime - seekTime, 6);
    await ctx.resume();
    const x = (await rendered).getChannelData(0);
    expect(x[Math.round((seekTime + delay + 0.001) * sr)]).toBeCloseTo(-0.125, 3);
    expect(x[Math.round((seekTime + delay + 0.005) * sr)]).toBeCloseTo(-0.5);
    expect(x[Math.round((pauseTime + delay + 0.001) * sr)]).toBe(0);
    expect(maxStep(x, Math.round(0.1 * sr), x.length)).toBeLessThan(0.03);
    player.dispose();
  });

  test("seek and keylock toggle on a sine leave no step above the sine's own", async () => {
    const { ctx, player, capture } = await rig();
    const sr = ctx.sampleRate;
    await player.load(sine(ctx, 20));
    player.play();
    await played(ctx, 800);
    player.seek(7.00031); // an arbitrary phase
    await played(ctx, 500);
    player.params.keylock.value = true;
    await played(ctx, 900);
    player.seek(3.00123);
    await played(ctx, 600);
    player.params.keylock.value = false;
    await played(ctx, 700);
    const { first, data, dropouts } = await capture.stop();
    const x = data[0]!;
    const own = 0.5 * 2 * Math.PI * (440 / sr);
    const a = Math.round(sr * 0.5);
    expect(maxStep(x, a, x.length, dropouts, first) / own, "largest step against the sine's own").toBeLessThan(1.35);
  }, 20000);
});

describe("LivePlayer scratch", () => {
  test("a paused scrub plays forwards and backwards, and is silent at rate 0", async () => {
    const { ctx, player, capture } = await rig();
    const sr = ctx.sampleRate;
    // 200 Hz rising 300 Hz per source second: the pitch says where in the source we are.
    await player.load(makeBuffer(ctx, 8, (t) => 0.5 * Math.sin(2 * Math.PI * (200 * t + 150 * t * t))));
    player.seek(2);
    const p0 = player.positionAt();
    const marks: { t: number; pos: number }[] = [];
    const mark = () => marks.push({ t: ctx.currentTime, pos: player.positionAt() });
    player.scrub(1);
    mark();
    await played(ctx, 700);
    mark();
    player.scrub(-1);
    await played(ctx, 700);
    mark();
    player.scrub(0);
    await played(ctx, 600);
    mark();
    const settled = player.positionAt();
    player.scrub(null);
    await played(ctx, 300);
    const { first, data } = await capture.stop();
    const x = data[0]!;
    expect(player.cells.playing.value).toBe(false);
    expect(player.cells.scrubbing.value).toBe(false);
    expect(player.positionAt()).toBeCloseTo(settled, 2);
    expect(marks[1]!.pos - p0).toBeGreaterThan(0.55);
    expect(marks[2]!.pos).toBeLessThan(marks[1]!.pos - 0.55);
    const win = (from: number, to: number) => [Math.round(from * sr) - first, Math.round(to * sr) - first] as const;
    const fw = win(marks[0]!.t + 0.35, marks[1]!.t);
    const bw = win(marks[1]!.t + 0.35, marks[2]!.t);
    const rest = win(marks[3]!.t + 0.25, marks[3]!.t + 0.55);
    expect(rms(x, ...fw), "forward audible").toBeGreaterThan(0.05);
    expect(rms(x, ...bw), "backward audible").toBeGreaterThan(0.05);
    expect(rms(x, ...rest), "held still is silent").toBeLessThan(0.01);
    const t0 = marks[0]!.t;
    const tm = marks[1]!.t;
    const fHeard = (a: number, b: number) => freq(x, Math.round(a * sr) - first, Math.round(b * sr) - first, sr);
    // forward the pitch rises (+300 Hz per second), backward it falls
    const f1 = fHeard(t0 + 0.3, t0 + 0.45);
    const f2 = fHeard(tm - 0.15, tm);
    expect(f2 - f1, `forward ${f1} -> ${f2}`).toBeGreaterThan(40);
    const b1 = fHeard(tm + 0.35, tm + 0.5);
    const b2 = fHeard(marks[2]!.t - 0.15, marks[2]!.t);
    expect(b1 - b2, `backward ${b1} -> ${b2}`).toBeGreaterThan(40);
  }, 20000);

  test("scrubbing a playing player resumes playing at the rate param", async () => {
    const { ctx, player } = await rig();
    await player.load(sine(ctx, 20));
    player.params.rate.value = 1.1;
    player.play();
    await played(ctx, 600);
    player.scrub(-2);
    await played(ctx, 300);
    expect(player.cells.scrubbing.value).toBe(true);
    player.scrub(null);
    expect(player.cells.playing.value).toBe(true);
    expect(player.effectiveRate).toBeCloseTo(1.1, 5);
    const a = player.positionAt();
    await played(ctx, 500);
    expect(player.positionAt() - a).toBeGreaterThan(0.5);
    player.pause();
  }, 20000);
});
