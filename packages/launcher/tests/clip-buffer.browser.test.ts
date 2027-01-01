import { Clock } from "@audiorective/clock";
import { describe, expect, test, vi } from "vitest";
import { ClipLauncher } from "../src/ClipLauncher";
import { driveOffline } from "./offline";
import { rig, SR } from "./helpers";
import { LiveCapture } from "./live-capture";

// 120 bpm, transport beat 0 at 0.1 s. Buffers are 4-second ramps (value = seconds into the material / 4), scaled per layer.
const start = (clock: { start(when?: number, offsetBeats?: number): void }) => () => clock.start(0.1, 0);
function ramp(ctx: BaseAudioContext, scale: number, seconds = 4): AudioBuffer {
  const buffer = new AudioBuffer({ length: seconds * SR, sampleRate: SR, numberOfChannels: 1 });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (scale * i) / (4 * SR);
  return buffer;
}

describe("clip.buffer and configure({ buffer })", () => {
  test("buffer is the clip's current audio and follows a replacement", async () => {
    const { ctx } = rig(1);
    const first = ramp(ctx, 0.5);
    const launcher = new ClipLauncher(
      { t: [{ buffer: first }, { sound: () => ({ output: ctx.createGain(), dispose() {} }) as never }] },
      { context: ctx },
    );
    const clip = launcher.tracks.t!.clips[0]!;
    expect(clip.buffer.value).toBe(first);
    const next = ramp(ctx, 0.5);
    clip.configure({ buffer: next });
    expect(clip.buffer.value).toBe(next);
    expect(launcher.tracks.t!.clips[1]!.buffer.value).toBeNull();
    expect(() => launcher.tracks.t!.clips[1]!.configure({ buffer: next })).toThrow("Clip Launcher can only replace the buffer of a buffer clip.");
    launcher.dispose();
  });

  test("replacing the buffer of a playing loop swaps without a gap and keeps the phase", async () => {
    const { ctx, ticks, clock } = rig(7);
    const launcher = new ClipLauncher({ t: [{ buffer: ramp(ctx, 0.5), loop: true }] }, { context: ctx });
    clock.attach(launcher);
    const clip = launcher.tracks.t!.clips[0]!;
    // 1.2 s in the loop plays a 0..0.5 ramp; the replacement is the same ramp with twice the level
    const out = await driveOffline(
      ctx,
      ticks,
      [
        { at: 0.1, run: () => clip.launch() },
        { at: 1.3, run: () => clip.configure({ buffer: ramp(ctx, 1) }) },
      ],
      start(clock),
    );
    const data = out.getChannelData(0);
    const at = (seconds: number) => data[Math.round(seconds * SR)]!;
    // the clip starts at the 1 m boundary 0.1 s after the transport start of 0.1 s: 2.1 s? it is the first bar line at or after 0.1 s, i.e. 0.1 s
    const t0 = 0.1;
    expect(at(1.2)).toBeCloseTo((0.5 * (1.2 - t0)) / 4, 3); // before the swap: the old layer
    expect(at(3)).toBeCloseTo((1 * (3 - t0)) / 4, 3); // after: the new layer at the same position, not restarted
    // no sample between 1.2 s and 3 s drops below the old ramp: nothing was silenced at the swap
    for (let i = Math.round(1.2 * SR); i < Math.round(3 * SR); i++) expect(data[i]!).toBeGreaterThan((0.5 * (1.2 - t0)) / 4 - 1e-3);
    launcher.dispose();
  });

  test("a replacement on a page that is held just before it starts is in phase, with no gap", async () => {
    const ctx = new AudioContext({ sampleRate: SR });
    await ctx.resume();
    const clock = new Clock({ context: ctx });
    const launcher = new ClipLauncher({ t: [{ buffer: ramp(ctx, 0.5), loop: true }] }, { context: ctx });
    const capture = await LiveCapture.on(ctx, launcher.tracks.t!.output, 1);
    const reach = async (time: number) => {
      while (ctx.currentTime < time) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    clock.attach(launcher);
    const clip = launcher.tracks.t!.clips[0]!;
    clip.launch();
    clock.start();
    await reach(ctx.currentTime + 0.3);
    const begun = clip.startedAt.value!;
    const start = AudioBufferSourceNode.prototype.start;
    const held = vi.spyOn(AudioBufferSourceNode.prototype, "start").mockImplementationOnce(function (this: AudioBufferSourceNode, ...args) {
      for (const end = performance.now() + 60; performance.now() < end; );
      return start.apply(this, args as [number, number]);
    });
    const from = ctx.currentTime;
    clip.configure({ buffer: ramp(ctx, 1) });
    expect(held).toHaveBeenCalled();
    held.mockRestore();
    await reach(ctx.currentTime + 0.3);
    const { first, data, dropouts } = await capture.stop();
    launcher.dispose();
    clock.dispose();
    await ctx.close();
    const at = (time: number) => Math.round(time * SR) - first;
    const dropped = (i: number) => dropouts.some((gap) => first + i >= gap.startFrame && first + i < gap.endFrame);
    const sound = data[0]!;
    const due = (i: number) => (first + i) / SR - begun;
    for (let i = at(from); i < sound.length; i++) if (!dropped(i)) expect(sound[i]!).toBeGreaterThan((0.5 * due(i)) / 4 - 1e-3);
    const last = sound.length - 1;
    expect(sound[last]!).toBeCloseTo(due(last) / 4, 3);
  });
});

describe("ClipLauncher event listeners", () => {
  test("removeEventListener takes the typed ClipEvent listener addEventListener does", () => {
    const { ctx } = rig(1);
    const launcher = new ClipLauncher({ t: [{ buffer: ramp(ctx, 1) }] }, { context: ctx });
    const seen: string[] = [];
    const listener = (event: { type: string }) => void seen.push(event.type);
    launcher.addEventListener("queued", listener);
    launcher.removeEventListener("queued", listener);
    launcher.dispatchEvent(new Event("queued"));
    expect(seen).toEqual([]);
    launcher.dispose();
  });
});
