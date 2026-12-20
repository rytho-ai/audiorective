import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, type TrackSamplerInput, type Tuning } from "../src";

const RATE = 48_000;
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const bundle = "/@fs" + new URL("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap", import.meta.url).pathname.replace(/^\/@fs/, "");
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A steady sine of `hz`, `seconds` long: it sounds until the note is released. */
const tone = (hz: number, seconds: number, gain = 0.5) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / RATE));

const zone = (id: string, hz: number, key: number, extra: object = {}) => ({
  id,
  audio: { sampleRate: RATE, channels: [tone(hz, 4)] },
  rootNote: key,
  lowNote: key,
  highNote: key,
  release: 0.03,
  ...extra,
});
const sampler: TrackSamplerInput = { zones: [zone("a", 440, 69, { lowNote: 0, highNote: 127 })] };

async function setup(prepare: (project: Project, trackId: string) => void = () => {}) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addTrack("Audio", "audio");
  project.addTrack("Empty", "midi");
  project.setTrackSampler(track.id, sampler);
  prepare(project, track.id);
  const context = new AudioContext({ sampleRate: RATE });
  await context.resume();
  const workspace = await Workspace.create(context, project, { workletUrl: worklet });
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { project, track, workspace };
}

/** The largest sample the track's post-fader tap shows within `ms`, and the frequency of its last window. */
async function tap(workspace: Workspace, trackId: string, ms: number): Promise<{ peak: number; hz: number }> {
  const analyser = new AnalyserNode(workspace.context, { fftSize: 2048 });
  workspace.trackMixerOutput(trackId)!.connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  let peak = 0;
  const end = performance.now() + ms;
  while (performance.now() < end) {
    analyser.getFloatTimeDomainData(data);
    peak = Math.max(peak, ...data.map(Math.abs));
    await wait(10);
  }
  let crossings = 0;
  let first = -1;
  let last = -1;
  for (let i = 1; i < data.length; i++)
    if (data[i - 1]! < 0 && data[i]! >= 0) {
      crossings++;
      if (first < 0) first = i;
      last = i;
    }
  workspace.trackMixerOutput(trackId)!.disconnect(analyser);
  return { peak, hz: crossings > 1 ? ((crossings - 1) * workspace.context.sampleRate) / (last - first) : 0 };
}
const until = async (check: () => boolean, label: string, timeout = 5000) => {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > timeout) throw new Error(`timed out waiting for ${label}`);
    await wait(20);
  }
};

describe("workspace.playNote", () => {
  test("a live note on a saved sampler raises the track meter while stopped, and noteOff lets it go", async () => {
    const { workspace, track } = await setup();
    await until(() => track.id in workspace.cells.levels.value.tracks, "the track entry");
    expect(workspace.cells.levels.value.tracks[track.id]).toBe(-Infinity);
    const note = workspace.playNote(track.id, { pitch: 69, velocity: 1 });
    await until(() => workspace.cells.levels.value.tracks[track.id]! > -20, "the meter to rise");
    expect(workspace.cells.levels.value.master).toBeGreaterThan(-Infinity);
    note.noteOff();
    await until(() => workspace.cells.levels.value.tracks[track.id] === -Infinity, "the meter to fall", 3000);
  }, 30_000);

  test("it passes the track's volume, mute and inserts", async () => {
    const { workspace, track, project } = await setup();
    const note = workspace.playNote(track.id, { pitch: 69, velocity: 1 });
    const open = (await tap(workspace, track.id, 300)).peak;
    expect(open).toBeGreaterThan(0.2);
    project.setTrackVolume(track.id, 0.25);
    await workspace.flush();
    await wait(150);
    expect((await tap(workspace, track.id, 300)).peak).toBeLessThan(open * 0.5);
    project.setTrackVolume(track.id, 1);
    project.setTrackEffects(track.id, [{ id: "f", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 60, q: 0.7 }]);
    await workspace.flush();
    await wait(150);
    expect((await tap(workspace, track.id, 400)).peak).toBeLessThan(open * 0.2);
    project.setTrackEffects(track.id, []);
    project.setTrackMuted(track.id, true);
    await workspace.flush();
    await wait(150);
    expect((await tap(workspace, track.id, 400)).peak).toBeLessThan(0.001);
    note.noteOff();
  }, 30_000);

  test("a closed hat zone cuts an open hat zone of its choke group", async () => {
    const hats: TrackSamplerInput = {
      zones: [zone("closed", 3000, 42, { chokeGroup: "hat" }), zone("open", 2000, 46, { chokeGroup: "hat" }), zone("clap", 1000, 39)],
    };
    const { workspace, track } = await setup((project, id) => project.setTrackSampler(id, hats));
    workspace.playNote(track.id, { pitch: 46 });
    expect((await tap(workspace, track.id, 250)).peak).toBeGreaterThan(0.2);
    workspace.playNote(track.id, { pitch: 39 });
    expect((await tap(workspace, track.id, 250)).peak).toBeGreaterThan(0.2);
    workspace.releaseNotes(track.id);
    await wait(300);
    workspace.playNote(track.id, { pitch: 46 });
    await wait(100);
    // The closed hit ends the open one; the closed zone is then the only thing sounding, and it is released with its own noteOff.
    const closed = workspace.playNote(track.id, { pitch: 42 });
    await wait(150);
    const hz = (await tap(workspace, track.id, 100)).hz;
    expect(Math.abs(hz - 3000)).toBeLessThan(150);
    closed.noteOff();
  }, 30_000);

  test("a live note on a looped zone outlasts its sample, and a note outside every velocity layer is silent", async () => {
    const short = (hz: number) => ({ sampleRate: RATE, channels: [tone(hz, 0.4)] });
    const layered: TrackSamplerInput = {
      zones: [
        { id: "soft", audio: short(440), rootNote: 69, loopStart: 0.1, loopEnd: 0.3, highVelocity: 0.4, release: 0.03 },
        { id: "loud", audio: short(880), rootNote: 69, loopStart: 0.1, loopEnd: 0.3, lowVelocity: 0.6, release: 0.03 },
      ],
    };
    const { workspace, track } = await setup((project, id) => project.setTrackSampler(id, layered));
    const soft = workspace.playNote(track.id, { pitch: 69, velocity: 0.3 });
    // The sample is 0.4 s long: at 1 s only the loop can still be sounding, at the soft zone's pitch.
    await wait(1000);
    const held = await tap(workspace, track.id, 200);
    expect(held.peak).toBeGreaterThan(0.05);
    expect(Math.abs(held.hz - 440)).toBeLessThan(30);
    soft.noteOff();
    await wait(300);
    expect((await tap(workspace, track.id, 100)).peak).toBeLessThan(0.001);
    const loud = workspace.playNote(track.id, { pitch: 69, velocity: 0.9 });
    await wait(1000);
    expect(Math.abs((await tap(workspace, track.id, 200)).hz - 880)).toBeLessThan(60);
    loud.noteOff();
    await wait(300);
    // Velocity 0.5 is in the gap between the layers: no zone answers.
    const gap = workspace.playNote(track.id, { pitch: 69, velocity: 0.5 });
    expect((await tap(workspace, track.id, 300)).peak).toBeLessThan(0.001);
    gap.noteOff();
  }, 30_000);

  test("it applies the track's tuning table", async () => {
    const octaveUp: Tuning = { reference: { key: 69, hz: 880 }, period: 1200, degrees: Array.from({ length: 12 }, (_, i) => i * 100) };
    const { workspace, track } = await setup((project, id) => project.setTrackTuning(id, octaveUp));
    workspace.playNote(track.id, { pitch: 69 });
    await wait(200);
    const { hz } = await tap(workspace, track.id, 100);
    expect(Math.abs(hz - 880)).toBeLessThan(40);
  }, 30_000);

  test("a muted pitch makes no sound", async () => {
    const { workspace, track } = await setup();
    workspace.setPitchMute(track.id, 69, true);
    const note = workspace.playNote(track.id, { pitch: 69 });
    expect((await tap(workspace, track.id, 300)).peak).toBeLessThan(0.001);
    note.noteOff();
    workspace.setPitchMute(track.id, 69, false);
    workspace.playNote(track.id, { pitch: 69 });
    expect((await tap(workspace, track.id, 300)).peak).toBeGreaterThan(0.2);
  }, 30_000);

  test("a held note plays over a running song and is released by stop", async () => {
    const { workspace, track, project } = await setup((project, id) =>
      project.addMidiClip(id, { notes: [{ pitch: 60, start: 0, duration: 0.25, velocity: 0.5 }], duration: 4 }, 0),
    );
    expect(project.tracks[0]!.clips.length).toBe(1);
    await workspace.play();
    workspace.playNote(track.id, { pitch: 69, velocity: 1 });
    expect((await tap(workspace, track.id, 400)).peak).toBeGreaterThan(0.2);
    workspace.stop();
    await wait(300);
    expect((await tap(workspace, track.id, 300)).peak).toBeLessThan(0.001);
  }, 30_000);

  test("a WebCLAP instrument on the track receives live notes through the strip", async () => {
    const { workspace, track } = await setup((project, id) => project.setTrackSampler(id, null));
    await workspace.addWebClapDevice(track.id, bundle);
    const note = workspace.playNote(track.id, { pitch: 60, velocity: 1 });
    expect((await tap(workspace, track.id, 1200)).peak).toBeGreaterThan(0.001);
    note.noteOff();
    // With detune the note takes an MPE channel and still sounds.
    workspace.playNote(track.id, { pitch: 64, velocity: 1, detune: 50 });
    expect((await tap(workspace, track.id, 1200)).peak).toBeGreaterThan(0.001);
    // A second bent note while the first is held sounds on a channel of its own.
    workspace.playNote(track.id, { pitch: 67, velocity: 1, detune: -30 });
    expect((await tap(workspace, track.id, 800)).peak).toBeGreaterThan(0.001);
    workspace.releaseNotes(track.id);
  }, 60_000);

  test("it names what is wrong", async () => {
    const { workspace, track, project } = await setup();
    const audio = project.tracks[1]!;
    const empty = project.tracks[2]!;
    expect(() => workspace.playNote("nope", { pitch: 60 })).toThrow('Workspace playNote needs the id of a MIDI track; "nope" is not one.');
    expect(() => workspace.playNote(audio.id, { pitch: 60 })).toThrow(/needs the id of a MIDI track/);
    expect(() => workspace.releaseNotes(audio.id)).toThrow(/Workspace releaseNotes needs the id of a MIDI track/);
    expect(() => workspace.playNote(empty.id, { pitch: 60 })).toThrow(/needs the track to have an instrument/);
    expect(() => workspace.playNote(track.id, { pitch: 128 })).toThrow("Workspace playNote pitch must be an integer from 0 to 127.");
    expect(() => workspace.playNote(track.id, { pitch: 60, velocity: 2 })).toThrow("Workspace playNote velocity must be from 0 to 1.");
    expect(() => workspace.playNote(track.id, { pitch: 60, channel: 16 })).toThrow("Workspace playNote channel must be an integer from 0 to 15.");
    expect(() => workspace.playNote(track.id, { pitch: 60 }, { when: -1 })).toThrow("Workspace playNote needs a finite non-negative audio time.");
    workspace.dispose();
    expect(() => workspace.playNote(track.id, { pitch: 60 })).toThrow("Workspace is disposed.");
  }, 30_000);
});
