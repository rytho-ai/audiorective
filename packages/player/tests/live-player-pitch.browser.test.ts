import { afterEach, describe, expect, test } from "vitest";
import { LivePlayer, type LivePlayerOptions } from "../src/LivePlayer";
import { LiveCapture, played } from "./helpers/live-capture";

const contexts: AudioContext[] = [];
async function rig(options: LivePlayerOptions = {}) {
  const ctx = new AudioContext();
  contexts.push(ctx);
  await ctx.resume();
  const player = new LivePlayer(ctx, options);
  await player.ready;
  const capture = await LiveCapture.on(ctx, player.output, 1);
  return { ctx, player, capture };
}
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.close();
});

function makeBuffer(ctx: BaseAudioContext, seconds: number, fn: (t: number) => number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.round(seconds * ctx.sampleRate), numberOfChannels: 2, sampleRate: ctx.sampleRate });
  const x = new Float32Array(buffer.length);
  for (let i = 0; i < x.length; i++) x[i] = fn(i / ctx.sampleRate);
  buffer.copyToChannel(x, 0);
  buffer.copyToChannel(x, 1);
  return buffer;
}
const sine = (ctx: BaseAudioContext, seconds: number, hz = 440) => makeBuffer(ctx, seconds, (t) => 0.5 * Math.sin(2 * Math.PI * hz * t));
/** 1 kHz 4 ms bursts at source times `first + k * spacing`, on silence (low enough to stay a burst after a 12-semitone shift). */
function bursts(ctx: BaseAudioContext, seconds: number, first: number, spacing: number) {
  return makeBuffer(ctx, seconds, (t) => {
    const k = Math.round((t - first) / spacing);
    const d = t - (first + k * spacing);
    return k >= 0 && Math.abs(d) < 0.002 ? 0.9 * (0.5 + 0.5 * Math.cos((Math.PI * d) / 0.002)) * Math.sin(2 * Math.PI * 1000 * d) : 0;
  });
}
/** Frequency of a near-sine over [a, b) frames by interpolated rising zero crossings. */
function freq(x: Float32Array, a: number, b: number, sr: number): number {
  const at: number[] = [];
  for (let i = Math.max(a, 1); i < Math.min(b, x.length); i++) if (x[i - 1]! <= 0 && x[i]! > 0) at.push(i - 1 + -x[i - 1]! / (x[i]! - x[i - 1]!));
  return at.length < 3 ? 0 : ((at.length - 1) * sr) / (at[at.length - 1]! - at[0]!);
}
/** Context frames of each burst: the centre of the |x| peak above 35 % of the maximum, one per `gap` frames. */
function burstFrames(x: Float32Array, gap: number): number[] {
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const out: number[] = [];
  let i = 0;
  while (i < x.length) {
    if (Math.abs(x[i]!) > peak * 0.35) {
      let hi = i;
      for (let j = i; j < Math.min(x.length, i + 240); j++) if (Math.abs(x[j]!) > peak * 0.35) hi = j;
      out.push((i + hi) / 2);
      i = hi + gap;
    } else i++;
  }
  return out;
}
/** The player's private engine mode, to tell the buffer path from Signalsmith without relying on timing. */
const modeOf = (player: LivePlayer) => (player as unknown as { mode: string | null }).mode;
/** Burst arrivals against the position model sampled while playing; returns the worst distance to the nearest burst grid time. */
function worstBurstError(log: { t: number; pos: number }[], f0: number, data: Float32Array, sr: number, after: number) {
  let worst = 0;
  let checked = 0;
  for (const frame of burstFrames(data, Math.round(sr * 0.1))) {
    const heardAt = (f0 + frame) / sr;
    const i = log.findIndex((e) => e.t >= heardAt);
    if (heardAt < after || i < 1) continue;
    const a = log[i - 1]!;
    const b = log[i]!;
    const pos = a.pos + ((b.pos - a.pos) * (heardAt - a.t)) / Math.max(1e-9, b.t - a.t);
    worst = Math.max(worst, Math.abs(pos - (0.1 + Math.round((pos - 0.1) / 0.25) * 0.25)));
    checked++;
  }
  return { worst, checked };
}

/*
 * Measured in headless Chromium (zero crossings over 0.6 s; expected in brackets). Pitch +12 / -12 at rate 1: 880.6 [880] / 221.0 [220] Hz, keylock on and off.
 * Rate 1.06: keylock on 880.6 / 220.9 Hz; keylock off 933.2 [932.8] / 234.0 [233.2] Hz. Rate ramp 1 to 1.2 at pitch 12, keylock off: each 0.2 s window is
 * 0.6 % under the ramp's midpoint rate (the player samples the rate every 20 ms). Scrub at rate 1, pitch 12: 880.6 Hz. Burst arrival against the
 * position model: worst 1.5 to 2.1 ms in every test.
 */
describe("LivePlayer pitch", () => {
  test("moves the output frequency by the semitones, keylock on and off, at rates 1 and 1.06", async () => {
    for (const keylock of [true, false]) {
      for (const rate of [1, 1.06]) {
        for (const pitch of [12, -12]) {
          const { ctx, player, capture } = await rig({ keylock, rate, pitch });
          await player.load(sine(ctx, 8));
          player.play();
          await played(ctx, 1500);
          const { data } = await capture.stop();
          const sr = ctx.sampleRate;
          const f = freq(data[0]!, Math.round(sr * 0.8), Math.round(sr * 1.4), sr);
          const expected = 440 * 2 ** (pitch / 12) * (keylock ? 1 : rate);
          expect(
            Math.abs(f / expected - 1),
            `keylock ${keylock} rate ${rate} pitch ${pitch}: ${f.toFixed(1)} Hz, expected ${expected.toFixed(1)}`,
          ).toBeLessThan(0.03);
          expect(modeOf(player)).toBe("ss");
          player.dispose();
        }
      }
    }
  }, 60000);

  test("fractional pitch: 100 cents up is a semitone", async () => {
    const { ctx, player, capture } = await rig({ keylock: true, pitch: 1 });
    await player.load(sine(ctx, 6));
    player.play();
    await played(ctx, 1400);
    const { data } = await capture.stop();
    const sr = ctx.sampleRate;
    const f = freq(data[0]!, Math.round(sr * 0.7), Math.round(sr * 1.3), sr);
    expect(Math.abs(1200 * Math.log2(f / (440 * 2 ** (1 / 12)))), `${f} Hz`).toBeLessThan(30);
  }, 15000);

  test("keylock off, pitch 12: the pitch keeps tracking a scheduled rate ramp", async () => {
    const { ctx, player, capture } = await rig({ pitch: 12 });
    await player.load(sine(ctx, 10));
    player.play();
    await played(ctx, 700);
    const t = ctx.currentTime + 0.05;
    player.params.rate.setValueAtTime(1, t).linearRampToValueAtTime(1.2, t + 1.5);
    await played(ctx, 2400);
    const { first, data } = await capture.stop();
    const sr = ctx.sampleRate;
    const start = Math.round(t * sr) - first;
    for (let k = 0; k < 6; k++) {
      const a = start + Math.round(sr * (0.1 + k * 0.25));
      const w = 0.2;
      const f = freq(data[0]!, a, a + Math.round(sr * w), sr);
      const rateMid = 1 + (0.2 * (0.1 + k * 0.25 + w / 2)) / 1.5;
      expect(Math.abs(f / (880 * rateMid) - 1), `window ${k}: ${f.toFixed(1)} Hz vs ${(880 * rateMid).toFixed(1)}`).toBeLessThan(0.04);
    }
    expect(player.params.rate.value).toBeGreaterThan(1.1);
  }, 20000);

  test("keeps the speed: with pitch +-12 and keylock on the playhead advances at rate and a burst arrives on the position model", async () => {
    for (const pitch of [12, -12]) {
      const { ctx, player, capture } = await rig({ keylock: true, rate: 1.06, pitch });
      await player.load(bursts(ctx, 20, 0.1, 0.25));
      const log: { t: number; pos: number }[] = [];
      const sampler = setInterval(() => log.push({ t: ctx.currentTime, pos: player.positionAt() }), 5);
      player.play();
      await played(ctx, 2500);
      clearInterval(sampler);
      const t0 = ctx.currentTime - 1;
      const span = player.positionAt(t0 + 1) - player.positionAt(t0);
      expect(span).toBeCloseTo(1.06, 6);
      const { first, data } = await capture.stop();
      const { worst, checked } = worstBurstError(log, first, data[0]!, ctx.sampleRate, 0.6);
      expect(checked, `pitch ${pitch}`).toBeGreaterThan(4);
      expect(worst, `pitch ${pitch}: worst ${(worst * 1000).toFixed(2)} ms`).toBeLessThan(0.008);
      player.dispose();
    }
  }, 30000);

  test("switching pitch while playing keeps the position continuous and returns to the buffer path at 0", async () => {
    const { ctx, player, capture } = await rig({ rate: 1.08 });
    await player.load(bursts(ctx, 20, 0.1, 0.25));
    const log: { t: number; pos: number }[] = [];
    const sampler = setInterval(() => log.push({ t: ctx.currentTime, pos: player.positionAt() }), 5);
    player.play();
    await played(ctx, 900);
    expect(modeOf(player)).toBe("bp");
    player.params.pitch.value = 7;
    await played(ctx, 1000);
    expect(modeOf(player)).toBe("ss");
    player.params.pitch.value = -3.5; // ss to ss: the stretcher is re-tuned in place
    await played(ctx, 1000);
    expect(modeOf(player)).toBe("ss");
    player.params.pitch.value = 0;
    await played(ctx, 1000);
    expect(modeOf(player)).toBe("bp");
    expect(player.cells.playing.value).toBe(true);
    clearInterval(sampler);
    const { first, data } = await capture.stop();
    const { worst, checked } = worstBurstError(log, first, data[0]!, ctx.sampleRate, 0.6);
    expect(checked).toBeGreaterThan(8);
    expect(worst, `worst ${(worst * 1000).toFixed(2)} ms`).toBeLessThan(0.008);
  }, 20000);

  test("the stretcher stays while either keylock or a pitch asks for it", async () => {
    const { player, ctx } = await rig({ pitch: 5 });
    await player.load(sine(ctx, 6));
    player.play();
    await played(ctx, 300);
    player.params.keylock.value = true;
    await played(ctx, 300);
    expect(modeOf(player)).toBe("ss");
    player.params.keylock.value = false;
    await played(ctx, 300);
    expect(modeOf(player)).toBe("ss");
    player.params.pitch.value = 0;
    await played(ctx, 300);
    expect(modeOf(player)).toBe("bp");
  }, 10000);

  test("seek, pause, loop and scrub work with a pitch set", async () => {
    const { ctx, player, capture } = await rig({ keylock: true, pitch: 12 });
    await player.load(sine(ctx, 20));
    player.seek(3);
    player.setLoop({ start: 3, end: 4.5 });
    player.play();
    await played(ctx, 800);
    expect(player.positionAt()).toBeGreaterThanOrEqual(3);
    expect(player.positionAt()).toBeLessThan(4.5);
    player.pause();
    const held = player.positionAt();
    await played(ctx, 200);
    expect(player.positionAt()).toBe(held);
    player.setLoop(null);
    player.scrub(1);
    await played(ctx, 1200);
    const { data } = await capture.stop();
    player.scrub(null);
    const sr = ctx.sampleRate;
    const end = data[0]!.length;
    const f = freq(data[0]!, end - Math.round(sr * 0.7), end - Math.round(sr * 0.1), sr);
    expect(Math.abs(f / 880 - 1), `scrub at pitch 12: ${f.toFixed(1)} Hz`).toBeLessThan(0.03);
  }, 15000);

  test("without the engine a non-zero pitch is kept and has no effect", async () => {
    const { ctx, player, capture } = await rig({ stretch: false, pitch: 12 });
    expect(player.params.pitch.value).toBe(12);
    expect(player.cells.stretchReady.value).toBe(false);
    await player.load(sine(ctx, 6));
    player.play();
    await played(ctx, 1400);
    expect(modeOf(player)).toBe("bp");
    player.params.pitch.value = -12;
    await played(ctx, 300);
    expect(modeOf(player)).toBe("bp");
    expect(player.params.pitch.value).toBe(-12);
    const { data } = await capture.stop();
    const sr = ctx.sampleRate;
    const f = freq(data[0]!, Math.round(sr * 0.6), Math.round(sr * 1.2), sr);
    expect(Math.abs(f / 440 - 1), `${f.toFixed(1)} Hz`).toBeLessThan(0.005);
    expect(player.cells.playing.value).toBe(true);
  }, 10000);

  test("an out-of-range value is clamped to +12", async () => {
    const { ctx, player, capture } = await rig({ keylock: true });
    await player.load(sine(ctx, 6));
    player.params.pitch.value = 40;
    player.play();
    await played(ctx, 1400);
    const { data } = await capture.stop();
    const sr = ctx.sampleRate;
    const f = freq(data[0]!, Math.round(sr * 0.7), Math.round(sr * 1.3), sr);
    expect(Math.abs(f / 880 - 1), `${f} Hz`).toBeLessThan(0.03);
  }, 10000);
});
