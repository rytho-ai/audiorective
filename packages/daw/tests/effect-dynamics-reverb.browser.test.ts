import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  defineEffect,
  exportAudioFallbackTo,
  openWorkspace,
  effectDeviceId,
  renderMixRange,
  renderSession,
  renderStems,
  saveWorkspace,
  sessionFor,
  type EffectSlot,
} from "../src";
import type { SoundFactory } from "@audiorective/core";
import { Effect } from "@audiorective/effects";
import { fillSession } from "./session-slots";

const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const noise = (seconds: number, seed: number, gain = 0.8) => {
  let state = seed;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2 ** 32 - 0.5) * gain;
  });
};
const rms = (samples: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length));
};
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let diff = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff = Math.max(diff, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return diff;
};

const compressor: EffectSlot = {
  id: "comp",
  type: "compressor",
  enabled: true,
  wet: 1,
  threshold: -30,
  ratio: 8,
  knee: 4,
  attack: 0.005,
  release: 0.2,
};
const limiter: EffectSlot = { id: "lim", type: "limiter", enabled: true, wet: 1, threshold: -12, release: 0.05 };
const reverb: EffectSlot = { id: "verb", type: "reverb", enabled: true, wet: 0.4, decay: 0.6, preDelay: 0.02 };

async function start(project: Project, options: ConstructorParameters<typeof Object>[0] & Record<string, unknown> = {}) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, options);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { workspace, context };
}

function song(effects: readonly EffectSlot[]) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Noise", "audio", { volume: 0.8 });
  project.addAudioClip(track.id, { sampleRate: RATE, channels: [noise(1.2, 1), noise(1.2, 2)] }, 0);
  if (effects.length) project.setTrackEffects(track.id, effects);
  return { project, track };
}

async function render(workspace: Workspace, tracks?: string[]) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0.05, endSeconds: 1.8 },
    prerollSeconds: 0,
    ...(tracks ? { trackIds: tracks } : {}),
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result;
}

describe("compressor, limiter and reverb in a Workspace", () => {
  test("each changes the sound, with no warning", async () => {
    const dry = await (async () => {
      const { project } = song([]);
      const { workspace } = await start(project);
      return render(workspace);
    })();
    for (const effect of [compressor, limiter, reverb]) {
      const { project } = song([effect]);
      const { workspace } = await start(project);
      expect(workspace.cells.warnings.value).toEqual([]);
      const result = await render(workspace);
      expect(result.warnings).toEqual([]);
      expect(maxDiff(result.audio.channels[0], dry.audio.channels[0])).toBeGreaterThan(0.01);
      if (effect.type === "compressor") expect(rms(result.audio.channels[0])).toBeLessThan(rms(dry.audio.channels[0]) * 0.8);
      if (effect.type === "limiter") expect(Math.max(...result.audio.channels[0].map(Math.abs))).toBeLessThan(0.3);
    }
  });

  test("the effects limiter never lets a sample past its threshold", async () => {
    // unity track volume and hot material, so nothing after the effects hides an overshoot
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Hot", "audio", { volume: 1 });
    project.addAudioClip(track.id, { sampleRate: RATE, channels: [noise(1.2, 1, 8), noise(1.2, 2, 8)] }, 0);
    project.setTrackEffects(track.id, [limiter]);
    const { workspace } = await start(project);
    const result = await render(workspace);
    const ceiling = 10 ** (-12 / 20);
    for (const channel of result.audio.channels) {
      expect(Math.max(...channel.map(Math.abs))).toBeLessThanOrEqual(ceiling * (1 + 1e-4));
    }
  });

  test("a reverb rings on after the clip, and its tail depends on decay", async () => {
    const tail = async (decay: number) => {
      const { project, track } = song([{ ...reverb, wet: 1, decay }]);
      const { workspace } = await start(project);
      const result = await renderMixRange(workspace, {
        expectedVersion: workspace.project.cells.version.value,
        range: { startSeconds: 1.25, endSeconds: 2.25 },
        prerollSeconds: 2,
      });
      if (result.status !== "rendered") throw new Error(result.status);
      expect(track.id).toBeTruthy();
      return rms(result.audio.channels[0]);
    };
    const short = await tail(0.2);
    const long = await tail(1.5);
    expect(short).toBeLessThan(long / 3);
    expect(long).toBeGreaterThan(0.001);
  });

  test("a song using all three saves, opens in a fresh Workspace with no definitions, and renders the same", async () => {
    const { project } = song([compressor, limiter, reverb]);
    const { workspace, context } = await start(project);
    const original = await render(workspace);
    const bytes = await saveWorkspace(workspace);
    const reopened = await openWorkspace(context, bytes);
    cleanups.push(() => reopened.dispose());
    expect(reopened.project.tracks[0].effects).toEqual([compressor, limiter, reverb]);
    expect(reopened.cells.warnings.value).toEqual([]);
    const again = await render(reopened);
    expect(again.warnings).toEqual([]);
    expect(maxDiff(original.audio.channels[0], again.audio.channels[0])).toBe(0);
    expect(maxDiff(original.audio.channels[1], again.audio.channels[1])).toBe(0);
    expect(rms(again.audio.channels[0])).toBeGreaterThan(0.001);
    // A third Workspace that renders the same file again gives the same samples: the reverb's impulse response is generated, not random.
    const third = await openWorkspace(context, bytes);
    cleanups.push(() => third.dispose());
    expect(maxDiff(original.audio.channels[0], (await render(third)).audio.channels[0])).toBe(0);
  });

  test("the limiter's lookahead is compensated: a limiter that does nothing leaves every track in time", async () => {
    const impulse = (at: number) => {
      const data = new Float32Array(RATE);
      data[at] = 0.5;
      return data;
    };
    const make = (withLimiter: boolean) => {
      const project = new Project({ bpm: 120 });
      const a = project.addTrack("A", "audio", { pan: 0 });
      const b = project.addTrack("B", "audio", { pan: 0 });
      project.addAudioClip(a.id, { sampleRate: RATE, channels: [impulse(24_000), impulse(24_000)] }, 0);
      project.addAudioClip(b.id, { sampleRate: RATE, channels: [impulse(24_000), impulse(24_000)] }, 0);
      if (withLimiter) project.setTrackEffects(a.id, [{ id: "lim", type: "limiter", enabled: true, wet: 1, threshold: 0, release: 0.05 }]);
      return project;
    };
    const peakAt = async (withLimiter: boolean) => {
      const { workspace } = await start(make(withLimiter));
      const latency = workspace.cells.latency.value;
      const data = (await render(workspace)).audio.channels[0];
      let best = 0;
      data.forEach((value, i) => (Math.abs(value) > Math.abs(data[best]) ? (best = i) : undefined));
      return { latency, best, value: data[best], second: data.reduce((max, v, i) => (Math.abs(i - best) > 4 ? Math.max(max, Math.abs(v)) : max), 0) };
    };
    const plain = await peakAt(false);
    const limited = await peakAt(true);
    expect(plain.latency).toBe(0);
    expect(limited.latency).toBe(Math.round(0.005 * RATE));
    // One coincident impulse in both mixes: same frame, same height, nothing trailing 240 frames behind.
    expect(limited.best).toBe(plain.best);
    expect(limited.value).toBeCloseTo(plain.value, 3);
    expect(limited.second).toBeLessThan(Math.abs(plain.value) * 0.05);
  });

  test("a lane on a compressor threshold and on the wet mix plays, and a reverb pre-delay lane too", async () => {
    const { project, track } = song([{ ...compressor, threshold: -3 }, reverb]);
    const { workspace } = await start(project);
    const before = rms((await render(workspace)).audio.channels[0]);
    project.setParameterAutomation(effectDeviceId(track.id, "comp"), "threshold", [{ time: 0, value: -50, shape: "hold" }]);
    project.setParameterAutomation(effectDeviceId(track.id, "verb"), "preDelay", [{ time: 0, value: 0.3, shape: "hold" }]);
    await workspace.flush();
    expect(workspace.cells.warnings.value).toEqual([]);
    const after = rms((await render(workspace)).audio.channels[0]);
    expect(after).toBeLessThan(before * 0.9);
  });
});

const tone: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { frequency: 440 });
  return { output: osc, sources: [osc], duration: 1 };
};

describe("macros on the new kinds", () => {
  test("a macro moves a compressor's threshold and a reverb's pre-delay", async () => {
    const level = async (value: number) => {
      const { project, track } = song([]);
      project.setTrackEffectPreset(track.id, {
        effects: [compressor, { ...reverb, wet: 0 }],
        macros: [
          {
            id: "squash",
            value,
            targets: [
              { slotId: "comp", parameter: "threshold", min: -60, max: 0 },
              { slotId: "verb", parameter: "preDelay", min: 0, max: 0.5 },
            ],
          },
        ],
      });
      const { workspace } = await start(project);
      expect(workspace.cells.warnings.value).toEqual([]);
      return rms((await render(workspace)).audio.channels[0]);
    };
    const squashed = await level(0);
    const open = await level(1);
    expect(open).toBeGreaterThan(squashed * 1.3);
  });
});

describe("offline renders pass a missing custom effect dry", () => {
  const ghost = defineEffect({
    id: "test.ghost",
    name: "Ghost",
    parameters: [{ id: "amount", name: "Amount", min: 0, max: 1, default: 0.5 }],
    create: (c) => ghostEffect(c),
  });
  const ghostEffect = (context: BaseAudioContext) => {
    class Ghost extends Effect {
      constructor() {
        const gain = new GainNode(context, { gain: 0 });
        super(context, { input: gain, output: gain }, () => ({ params: {}, cells: {} }));
      }
    }
    return new Ghost();
  };
  const WARNING = 'Track "Noise" insert "g": effect "test.ghost" has no definition in this Workspace.';

  test("renderMixRange returns the dry signal and one warning", async () => {
    const dry = await (async () => {
      const { workspace } = await start(song([]).project);
      return render(workspace);
    })();
    const { workspace } = await start(song([ghost.slot({ id: "g" })]).project);
    expect(workspace.cells.warnings.value).toEqual([WARNING]);
    const result = await render(workspace);
    expect(result.warnings).toEqual([WARNING]);
    expect(maxDiff(result.audio.channels[0], dry.audio.channels[0])).toBeLessThan(1e-6);
    // A render that needed two passes (seams before the range) still reports the sentence once.
    const seamed = await renderMixRange(workspace, {
      expectedVersion: workspace.project.cells.version.value,
      range: { startSeconds: 0.5, endSeconds: 1 },
      prerollSeconds: 0,
      seamBeats: [1],
    });
    if (seamed.status !== "rendered") throw new Error(seamed.status);
    expect(seamed.warnings).toEqual([WARNING]);
  });

  test("renderStems keeps the dry stem and adds the warning after its own", async () => {
    const { project } = song([ghost.slot({ id: "g" })]);
    const muted = project.addTrack("Quiet", "audio", { muted: true });
    expect(muted.id).toBeTruthy();
    const { workspace } = await start(project);
    const result = await renderStems(workspace, { tailSeconds: 0 });
    if (result.status !== "rendered") throw new Error(result.status);
    expect(result.warnings).toEqual(['Track "Quiet" is muted, so its stem is silent.', WARNING]);
    expect(rms(result.stems[0].audio.channels[0])).toBeGreaterThan(0.01);
  });

  test("renderSession returns the warning", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Noise", "midi");
    fillSession(project, track.id, [{ duration: 4, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 1 }] }]);
    project.setTrackEffects(track.id, [ghost.slot({ id: "g" })]);
    const scene = sessionFor(project).scenes[0]!.id;
    const { workspace } = await start(project, { instruments: { [track.id]: { sound: tone } } });
    const result = await renderSession(workspace, { scenes: [scene], tailSeconds: 0 });
    if (result.status !== "rendered") throw new Error(result.status);
    expect(result.warnings).toEqual([expect.stringContaining('effect "test.ghost" has no definition')]);
    // Dry, not silent: the tone is heard.
    expect(rms(result.audio.channels[0])).toBeGreaterThan(0.01);
  });

  test("a plug-in with no bundle still refuses the render, and so does the audio fallback export with a missing effect", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Synth", "midi");
    project.addDevice(track.id, {
      kind: "webclap",
      pluginId: "missing.plugin",
      name: "Missing",
      vendor: "x",
      version: "1",
      bundleUrl: "",
      state: new Uint8Array(),
    });
    const { workspace } = await start(project);
    await expect(
      renderMixRange(workspace, { expectedVersion: workspace.project.cells.version.value, range: { startSeconds: 0, endSeconds: 1 } }),
    ).rejects.toThrow(/renderMixRange has unresolved devices: Device Missing has no WebCLAP bundle/);
    await expect(renderStems(workspace, { tailSeconds: 0.1 })).rejects.toThrow(/renderStems has unresolved devices/);

    const { workspace: effectful } = await start(song([ghost.slot({ id: "g" })]).project);
    await expect(exportAudioFallbackTo(effectful, new WritableStream())).rejects.toThrow(
      /Workspace audio fallback has unresolved devices: .*test\.ghost/,
    );
  });
});
