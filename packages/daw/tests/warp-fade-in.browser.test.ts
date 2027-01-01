import { expect, test } from "vitest";
import { Project } from "../src";
import { TempoMap } from "../src/tempo-map";
import { Engine } from "../src/warp-playback";

const RATE = 48_000;
/** A block whose start, turned into seconds and back into frames, lands just after its first frame: a gain set to 0 there leaves that frame at the gain set before. */
const LATE_BLOCK = 14 * 128;

test("a warped clip that starts in the block in which its fade-in is planned is silent until the fade", async () => {
  expect((LATE_BLOCK / RATE) * RATE).toBeGreaterThan(LATE_BLOCK);
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Loop", "audio");
  const clip = project.addAudioClip(track.id, { sampleRate: RATE, channels: [new Float32Array(RATE).fill(1)] }, 0, {
    warp: {
      mode: "repitch",
      markers: [
        { source: 0, beat: 0 },
        { source: 1, beat: 2 },
      ],
    },
  });
  const context = new OfflineAudioContext(1, RATE / 4, RATE);
  const cut = LATE_BLOCK / RATE + 0.04;
  const warps = new Engine({ context, leave: () => {}, fadesIn: () => cut, warn: () => {} }, false);
  await warps.prepare("t", context.destination, clip);
  const voice = warps.voice("t", context.destination, clip)!;
  void context.suspend(LATE_BLOCK / RATE).then(() => {
    const now = context.currentTime;
    voice.plan(clip, { start: 0, end: 0.2, stop: Infinity, audioTime: (seconds) => seconds, keyPrefix: "" }, new TempoMap(120), now);
    warps.pump(now, now + 0.15);
    void context.resume();
  });
  const heard = (await context.startRendering()).getChannelData(0);
  expect(heard.findIndex((level) => level !== 0)).toBeGreaterThanOrEqual(Math.floor(cut * RATE));
  expect(heard[Math.round((cut + 0.03) * RATE)]).toBeCloseTo(1, 3);
  warps.dispose();
  project.dispose();
});
