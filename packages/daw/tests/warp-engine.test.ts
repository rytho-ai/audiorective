import { describe, expect, test, vi } from "vitest";
import type { StretchFactory } from "@audiorective/player";
import { Project } from "../src/project";
import { Engine, warpedClipWarnSeconds } from "../src/warp-playback";

/**
 * The warnings the warp engine raises while it prepares and starts clips. They depend on what is loaded and which node is free, not on sound, so the engine runs here against a
 * context and a stretch node that only keep count: no audio is rendered or captured.
 */

const RATE = 8_000;

const param = () => ({ value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
const gainNode = () => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() });

function fakeContext() {
  return {
    currentTime: 0,
    sampleRate: RATE,
    createGain: gainNode,
    createBuffer: (channels: number, length: number) => ({ numberOfChannels: channels, length, duration: length / RATE, copyToChannel: vi.fn() }),
    createBufferSource: () => ({
      buffer: null,
      playbackRate: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null,
    }),
  } as unknown as BaseAudioContext;
}

/** A stretch factory whose nodes accept every call and do nothing. */
const fakeStretch = (async () => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  addBuffers: vi.fn(async () => undefined),
  dropBuffers: vi.fn(async () => undefined),
  schedule: vi.fn(async () => undefined),
})) as unknown as StretchFactory;

function engine(option: StretchFactory | false) {
  const warnings: Array<{ message: string; code?: string }> = [];
  const host = {
    context: fakeContext(),
    leave: (fade: (at?: number) => boolean) => void fade(0),
    fadesIn: () => undefined,
    warn: (message: string, code?: string) => void warnings.push({ message, code }),
  };
  return { engine: new Engine(host as never, option), warnings, destination: gainNode() as unknown as AudioNode };
}

/** A warped clip of `seconds` of silence (with a click at the start) at beat `time`, on a track of a new project. */
function clip(project: Project, trackId: string, seconds: number, time: number, mode: "stretch" | "repitch" = "stretch") {
  const channel = new Float32Array(Math.round(seconds * RATE));
  channel[10] = 0.5;
  return project.addAudioClip(trackId, { sampleRate: RATE, channels: [channel] }, time, {
    warp: {
      mode,
      markers: [
        { source: 0, beat: time },
        { source: seconds, beat: time + seconds * 2 },
      ],
    },
  });
}

describe("warp engine warnings", () => {
  test("a stretch clip without signalsmith-stretch plays by repitch and says so once", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Loop", "audio");
    const a = clip(project, track.id, 2, 0);
    const b = clip(project, track.id, 2, 8);
    const { engine: warps, warnings, destination } = engine(false);
    await warps.prepare("t", destination, a);
    await warps.prepare("t", destination, a);
    await warps.prepare("t", destination, b);
    // One warning per clip, however often it is prepared; the clip gets a repitch voice.
    expect(warnings.filter(({ code }) => code === "warp.stretch-unavailable")).toHaveLength(2);
    expect(warnings[0]!.message).toContain("signalsmith-stretch");
    expect(warps.voice("t", destination, a)).toBeDefined();
    expect(warnings.filter(({ code }) => code === "warp.stretch-unavailable")).toHaveLength(2);
    warps.dispose();
  });

  test("a third overlapping clip on a track plays by repitch and says so once", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Loop", "audio");
    const clips = [0, 1, 2].map(() => clip(project, track.id, 2, 0));
    // Each clip is its own recording (the audio is not shared), so each needs a node of its own.
    const { engine: warps, warnings, destination } = engine(fakeStretch);
    // The playing clip holds a node; the next one is prepared on the track's other node, as the scheduler does ahead of a clip's start.
    await warps.prepare("t", destination, clips[0]!);
    expect(warps.voice("t", destination, clips[0]!)).toBeDefined();
    await warps.prepare("t", destination, clips[1]!);
    expect(warps.voice("t", destination, clips[1]!)).toBeDefined();
    expect(warnings).toEqual([]);
    expect(warps.voice("t", destination, clips[2]!)).toBeDefined();
    expect(warps.voice("t", destination, clips[2]!)).toBeDefined();
    expect(warnings.filter(({ code }) => code === "warp.voices")).toHaveLength(1);
    warps.dispose();
  });

  test("a clip with more than 10 minutes of audio warns about its memory", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Long", "audio");
    const long = clip(project, track.id, warpedClipWarnSeconds + 60, 0, "repitch");
    const { engine: warps, warnings, destination } = engine(false);
    await warps.prepare("t", destination, long);
    const entries = warnings.filter(({ code }) => code === "warp.too-long");
    expect(entries).toHaveLength(1);
    expect(entries[0]!.message).toMatch(/660 seconds/);
    warps.dispose();
  });
});

test("a clip waits for a stretch node that takes many ticks to build, without more nodes or a warning", async () => {
  const project = new Project({ bpm: 120 });
  const late = clip(project, project.addTrack("Loop", "audio").id, 2, 4);
  const built: Array<() => void> = [];
  const slow = vi.fn(async () => {
    await new Promise<void>((resolve) => built.push(resolve));
    return fakeStretch(fakeContext());
  }) as unknown as StretchFactory;
  const { engine: warps, warnings, destination } = engine(slow);
  const prepares: Array<Promise<void>> = [];
  for (let tick = 0; tick < 20; tick++) {
    prepares.push(warps.prepare("t", destination, late));
    await new Promise((resolve) => setTimeout(resolve));
    warps.pump(tick * 0.025, tick * 0.025 + 0.15);
    expect(warps.voice("t", destination, late)).toBeUndefined();
  }
  expect(built.length).toBeLessThanOrEqual(2);
  for (const done of built) done();
  await Promise.all(prepares);
  expect(warps.voice("t", destination, late)?.mode).toBe("stretch");
  expect(warnings).toEqual([]);
  warps.dispose();
});
