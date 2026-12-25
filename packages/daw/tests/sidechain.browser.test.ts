/** Sidechains between tracks, heard: a kick keys a ducker, a compressor and a rack insert on a pad, aligned through latency, offline and live. */
import { Compressor, Ducker, Effect, type EffectOptions } from "@audiorective/effects";
import { afterEach, describe, expect, test } from "vitest";
import {
  Project,
  Workspace,
  defineEffect,
  openDawProject,
  rackSlot,
  renderMixRange,
  saveDawProject,
  type EffectSlot,
  type WorkspaceOptions,
} from "../src";
import { LiveCapture, played, sleep } from "./helpers/live-capture";

const RATE = 48_000;
const LATE = 256;
const AT = 0.5;
const FROM = 0.1;
const PAD = 0.3;
const EXPECTED = Math.round((AT - FROM) * RATE);
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

class Late extends Effect {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const delay = new DelayNode(ctx, { delayTime: LATE / ctx.sampleRate, maxDelayTime: 1 });
    super(ctx, { input: delay, output: delay }, () => ({ params: {}, cells: {}, latency: LATE }), opts);
  }
}
const late = defineEffect({ id: "test.late", name: "Late", parameters: [], create: (context) => new Late(context) });
const ducker = defineEffect({
  id: "test.ducker",
  name: "Ducker",
  parameters: [],
  create: (context) => new Ducker(context, { depth: 12, attack: 0.002, release: 0.1, threshold: -30 }) as never,
});
const options: WorkspaceOptions = { effects: [late, ducker] };

/** A 100 Hz burst of 50 ms at `AT` in one second of silence. */
function kickAudio() {
  const data = new Float32Array(RATE);
  for (let i = 0; i < RATE * 0.05; i++) data[Math.round(AT * RATE) + i] = 0.8 * Math.sin((2 * Math.PI * 100 * i) / RATE);
  return { sampleRate: RATE, channels: [data, data] };
}
function padAudio() {
  const data = Float32Array.from({ length: Math.round(RATE * 1.4) }, (_, i) => PAD * Math.sin((2 * Math.PI * 440 * i) / RATE));
  return { sampleRate: RATE, channels: [data, data] };
}

/** A kick (muted, so only the pad is in the mix; a pre-fader key does not care) and a pad with a ducker keyed by it. */
function song(
  configure: { kickEffects?: EffectSlot[]; padBefore?: EffectSlot[]; tap?: "pre-fader" | "post-fader"; slot?: EffectSlot; key?: boolean } = {},
) {
  const project = new Project({ bpm: 120 });
  project.addTrack("Kick", "audio", { id: "kick" });
  project.addTrack("Pad", "audio", { id: "pad" });
  project.addAudioClip("kick", kickAudio(), 0);
  project.addAudioClip("pad", padAudio(), 0);
  project.setTrackMuted("kick", true);
  if (configure.kickEffects) project.setTrackEffects("kick", configure.kickEffects);
  const slot = configure.slot ?? ducker.slot({ id: "duck" });
  project.setTrackEffects("pad", [...(configure.padBefore ?? []), slot]);
  if (configure.key !== false) project.setEffectSidechain("pad", slot.id, "sidechain", { trackId: "kick", tap: configure.tap ?? "pre-fader" });
  return project;
}

async function open(project: Project, extra: WorkspaceOptions = {}) {
  const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project, { ...options, ...extra });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { workspace, context, project };
}

async function render(workspace: Workspace, endSeconds = 1.2) {
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: FROM, endSeconds },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return result.audio.channels[0]!;
}

/** Rolling 1 ms peak. */
function envelope(data: ArrayLike<number>): Float32Array {
  const win = Math.round(RATE / 1000);
  const out = new Float32Array(Math.floor(data.length / win));
  for (let k = 0; k < out.length; k++) for (let i = 0; i < win; i++) out[k] = Math.max(out[k]!, Math.abs(data[k * win + i]!));
  return out;
}
/** First frame where the pad is down to half its level (6 dB), or -1. */
function duckOnset(data: ArrayLike<number>, from = 0): number {
  const env = envelope(data);
  const win = Math.round(RATE / 1000);
  for (let k = Math.floor(from / win); k < env.length; k++) if (env[k]! < PAD * 0.5) return k * win;
  return -1;
}
const minLevel = (data: ArrayLike<number>) => Math.min(...envelope(data).slice(Math.round(0.35 * 1000), 800));

describe("a kick ducks a pad through a sidechain", () => {
  test("ducks at the kick onset within a few milliseconds, and the key never reaches the mix", async () => {
    const { workspace } = await open(song());
    const out = await render(workspace);
    const onset = duckOnset(out, EXPECTED - 480);
    expect(Math.abs(onset - EXPECTED)).toBeLessThan(RATE * 0.002);
    expect(minLevel(out)).toBeLessThan(PAD * 0.3);
    expect(envelope(out)[100]).toBeGreaterThan(PAD * 0.9); // before the kick
    expect(envelope(out)[1000]).toBeGreaterThan(PAD * 0.9); // recovered
    expect(workspace.sidechainProblems()).toEqual([]);
    expect(workspace.sidechainInputs("pad", "duck")).toEqual(["sidechain"]);
  });

  test("without a source the pad is not ducked", async () => {
    const { workspace } = await open(song({ key: false }));
    expect(minLevel(await render(workspace))).toBeGreaterThan(PAD * 0.9);
  });

  test("stays aligned when the kick track reports latency: the pad waits so the key is never late", async () => {
    const { workspace } = await open(song({ kickEffects: [late.slot({ id: "l" })] }));
    const out = await render(workspace);
    // the render is lined up with the timeline (the mix's own lag trimmed): the ducking meets the kick's onset, not LATE frames later
    const onset = duckOnset(out, EXPECTED - 480);
    expect(Math.abs(onset - EXPECTED)).toBeLessThan(RATE * 0.002);
    expect(workspace.cells.latency.value).toBe(LATE);
  });

  test("stays aligned when an insert before the ducker reports latency: the key is delayed to match", async () => {
    const { workspace } = await open(song({ padBefore: [late.slot({ id: "l" })] }));
    const out = await render(workspace);
    const onset = duckOnset(out, EXPECTED - 480);
    expect(Math.abs(onset - EXPECTED)).toBeLessThan(RATE * 0.002);
  });

  test("a pre-fader tap keys from a muted or pulled-down kick, a post-fader tap follows the mute and the fader", async () => {
    const heard = async (tap: "pre-fader" | "post-fader", fader: number | "muted") => {
      const project = song({ tap });
      if (fader !== "muted") {
        project.setTrackMuted("kick", false);
        project.setTrackVolume("kick", fader); // far below the -30 dBFS threshold at 0.001
      }
      const { workspace } = await open(project);
      return minLevel(await render(workspace));
    };
    expect(await heard("pre-fader", "muted")).toBeLessThan(PAD * 0.3);
    expect(await heard("pre-fader", 0.001)).toBeLessThan(PAD * 0.3);
    expect(await heard("post-fader", "muted")).toBeGreaterThan(PAD * 0.9);
    expect(await heard("post-fader", 0.001)).toBeGreaterThan(PAD * 0.9);
  });

  test("a deleted source goes silent with a problem reported, and Undo brings it back", async () => {
    const { workspace, project } = await open(song());
    project.edit("Remove the kick", () => project.removeTrack("kick"));
    await workspace.sync();
    expect(minLevel(await render(workspace))).toBeGreaterThan(PAD * 0.9);
    expect(workspace.sidechainProblems()).toMatchObject([{ trackId: "pad", slotId: "duck", jack: "sidechain", reason: "source-missing" }]);
    expect(workspace.cells.warningEntries.value.some((entry) => entry.code === "sidechain.source-missing")).toBe(true);
    project.undo();
    await workspace.sync();
    expect(workspace.sidechainProblems()).toEqual([]);
    expect(minLevel(await render(workspace))).toBeLessThan(PAD * 0.3);
  });

  test("survives save and reopen", async () => {
    const project = song({ tap: "post-fader" });
    project.setTrackMuted("kick", false);
    const { project: reopened } = openDawProject(await saveDawProject(project));
    project.dispose();
    const { workspace } = await open(reopened);
    expect(reopened.tracks.find((track) => track.id === "pad")!.effects[0]!.sidechain).toEqual({
      sidechain: { trackId: "kick", tap: "post-fader", label: "Kick" },
    });
    expect(minLevel(await render(workspace))).toBeLessThan(PAD * 0.3);
  });

  test("the offline render equals the realtime output within tolerance", async () => {
    const { workspace, context } = await open(song());
    const offline = await render(workspace, 1.3);
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    await workspace.play();
    const startTime = workspace.transport.timeline.beatToTime(0);
    await played(context, (startTime - context.currentTime + 1.4) * 1000);
    workspace.stop();
    const { first, data } = await capture.stop();
    const start = Math.round(startTime * RATE) - first;
    const liveOut = data[0]!.subarray(start + Math.round(FROM * RATE));
    expect(Math.abs(duckOnset(liveOut, EXPECTED - 480) - duckOnset(offline, EXPECTED - 480))).toBeLessThan(RATE * 0.002);
    expect(Math.abs(minLevel(liveOut) - minLevel(offline))).toBeLessThan(0.03);
  });
});

describe("other keyed inserts", () => {
  test("a Compressor detects from the key only when keyed", async () => {
    const compressor: EffectSlot = {
      id: "comp",
      type: "compressor",
      enabled: true,
      wet: 1,
      threshold: -20,
      ratio: 10,
      knee: 0,
      attack: 0.001,
      release: 0.05,
    };
    // the pad (-10 dBFS) is over the threshold by itself: unkeyed it is compressed all the time; keyed to a silent moment it is not
    const free = await open(song({ slot: compressor, key: false }));
    expect(envelope(await render(free.workspace))[100]).toBeLessThan(PAD * 0.8);
    const keyed = await open(song({ slot: compressor }));
    const out = envelope(await render(keyed.workspace));
    expect(out[100]).toBeGreaterThan(PAD * 0.95); // the key is silent before the kick: no reduction, although the audio is over the threshold
    expect(Math.min(...out.slice(420, 520))).toBeLessThan(PAD * 0.8); // the kick key compresses the pad
  });

  test("a rack insert with a Sidechain In module hears the key", async () => {
    const patch = {
      version: 1 as const,
      modules: [
        { id: "key", type: "sidechain-in" },
        { id: "out", type: "audio-out" },
      ],
      cables: [{ from: "key.out", to: "out.in" }],
    };
    const keyed = await open(song({ slot: rackSlot({ id: "rack", patch }) }));
    const out = await render(keyed.workspace);
    // the pad itself is not patched through: the insert's output is the kick key alone
    const env = envelope(out);
    expect(Math.max(...env.slice(0, 350))).toBeLessThan(0.01);
    expect(Math.max(...env.slice(400, 500))).toBeGreaterThan(0.3);
    expect(keyed.workspace.sidechainInputs("pad", "rack")).toEqual(["sidechain"]);
  });

  test("an input the insert does not have is reported, not thrown", async () => {
    const project = song();
    project.setEffectSidechain("pad", "duck", "nope", { trackId: "kick" });
    const { workspace } = await open(project);
    expect(workspace.sidechainProblems()).toMatchObject([{ jack: "nope", reason: "input-missing" }]);
  });
});

describe("a Compressor and its params", () => {
  test("lists external and the sidechain key input", () => {
    const context = new OfflineAudioContext(2, 128, RATE);
    const compressor = new Compressor(context);
    expect(Object.keys(compressor.keyInputs)).toEqual(["sidechain"]);
    compressor.dispose();
  });
});

describe("a live edit", () => {
  test("adding and removing a sidechain while playing makes no click", async () => {
    // depth 0: the ducker changes nothing, so any step in the output comes from the edit itself
    const flat = defineEffect({
      id: "test.flat",
      name: "Flat",
      parameters: [],
      create: (context) => new Ducker(context, { depth: 0, attack: 0.002, release: 0.1, threshold: -30 }) as never,
    });
    const project = song({ slot: flat.slot({ id: "duck" }), key: false });
    const { workspace, context } = await open(project, { effects: [late, flat] });
    await context.resume();
    const capture = await LiveCapture.on(context, workspace.output);
    await workspace.play();
    await sleep(500);
    project.edit("Key", () => project.setEffectSidechain("pad", "duck", "sidechain", { trackId: "kick" }));
    await sleep(600);
    project.edit("Unkey", () => project.setEffectSidechain("pad", "duck", "sidechain", null));
    await sleep(600);
    workspace.stop();
    const { data } = await capture.stop();
    const out = data[0]!;
    const slope = PAD * 2 * Math.PI * (440 / RATE);
    let worst = 0;
    for (let i = RATE * 0.4 + 1; i < Math.min(out.length, RATE * 1.6); i++)
      if (Math.abs(out[i - 1]!) > 0.001) worst = Math.max(worst, Math.abs(out[i]! - out[i - 1]!));
    expect(worst).toBeLessThan(slope * 1.2);
  });
});
