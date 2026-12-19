/** Offline renders of a Staffroom song through a sine sampler, and the measurements the browser tests take of them. */
import { Workspace, renderMixRange } from "@audiorective/daw";
import { Project } from "@audiorective/daw/project";
import { appRegistry } from "../src/app-marks";
import { marksExt, setMark, syncScore, type MidiProjectClip } from "../src/binding";
import type { DynamicsMode, MarksData } from "../src/score/marks";

export const RATE = 48000;
export const BPM = 120; // one beat is half a second
export const HZ = 440;
const worklet = "/@fs" + new URL("../../../packages/host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");

export type SongNote = { pitch?: number; start: number; duration: number; velocity?: number };
export type Setup = (api: {
  project: Project;
  ids: string[];
  mark: (args: Parameters<typeof setMark>[3]) => void;
  setMode: (mode: DynamicsMode | undefined) => void;
}) => void;

/** Render one sine part (A4 = 440 Hz at the root key) with marks applied by `setup`, for `seconds`. Returns the left channel and the note IDs' final state. */
export async function renderSong(notes: readonly SongNote[], setup: Setup, seconds: number) {
  const project = new Project({ bpm: BPM });
  const track = project.addTrack("Part", "midi");
  project.addMidiClip(track.id, { duration: 16, notes: notes.map((n) => ({ pitch: 69, velocity: 0.6, ...n })) }, 0);
  const sine = new Float32Array(8 * RATE).map((_, i) => Math.sin((2 * Math.PI * HZ * i) / RATE));
  project.setTrackSampler(track.id, { zones: [{ rootNote: 69, audio: { sampleRate: RATE, channels: [sine] } }] });
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  const env = { registry: appRegistry(), beatsPerSecond: BPM / 60 };
  const ids = clip.midi.notes.value.map((n) => n.id);
  project.edit("setup", () =>
    setup({
      project,
      ids,
      mark: (args) => void setMark(project, [clip], env, args),
      setMode: (mode) => {
        const cell = project.extension(marksExt);
        const settings: MarksData["settings"] = mode ? { dynamicsMode: mode } : {};
        cell.set({ ...cell.value, settings });
        syncScore(project, env);
      },
    }),
  );
  const written = clip.midi.notes.value.map((n) => ({ velocity: n.velocity, gain: n.expression?.gain, pitch: n.expression?.pitch }));
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet });
  const rendered = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: seconds },
    prerollSeconds: 0,
  });
  if (rendered.status !== "rendered") throw new Error(`render ${rendered.status}`);
  const channel = rendered.audio.channels[0]!;
  workspace.dispose();
  await context.close();
  project.dispose();
  return { channel, written };
}

/** Root-mean-square level over [from, to) seconds. */
export function rms(data: Float32Array, from: number, to: number): number {
  const a = Math.round(from * RATE);
  const b = Math.round(to * RATE);
  let sum = 0;
  for (let i = a; i < b; i++) sum += data[i]! * data[i]!;
  return Math.sqrt(sum / Math.max(1, b - a));
}

/** Mean frequency over [from, to) seconds from the upward zero crossings, with linear interpolation. */
export function hertz(data: Float32Array, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1]! < 0 && data[i]! >= 0) crossings.push(i - 1 + -data[i - 1]! / (data[i]! - data[i - 1]!));
  return ((crossings.length - 1) * RATE) / (crossings.at(-1)! - crossings[0]!);
}
export const cents = (hz: number) => 1200 * Math.log2(hz / HZ);

/** A sine part (A4 = 440 Hz at the root key) in a new Project: the notes as given, a sine sampler, 16 beats long. */
export function sineProject(notes: readonly SongNote[], duration = 16): Project {
  const project = new Project({ bpm: BPM });
  const track = project.addTrack("Part", "midi");
  project.addMidiClip(track.id, { duration, notes: notes.map((n) => ({ pitch: 69, velocity: 0.6, ...n })) }, 0);
  const sine = new Float32Array(8 * RATE).map((_, i) => Math.sin((2 * Math.PI * HZ * i) / RATE));
  project.setTrackSampler(track.id, { zones: [{ rootNote: 69, audio: { sampleRate: RATE, channels: [sine] } }] });
  return project;
}

/** Offline render of any Project from 0 to `seconds`: the left channel. */
export async function renderProject(project: Project, seconds: number): Promise<Float32Array> {
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet });
  const rendered = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: seconds },
    prerollSeconds: 0,
  });
  if (rendered.status !== "rendered") throw new Error(`render ${rendered.status}`);
  const channel = rendered.audio.channels[0]!;
  workspace.dispose();
  await context.close();
  return channel;
}

/** RMS in consecutive windows of `step` seconds from `from` to `to`. */
export function envelope(data: Float32Array, from: number, to: number, step = 0.25): number[] {
  const out: number[] = [];
  for (let t = from; t < to - 1e-9; t += step) out.push(rms(data, t, t + step));
  return out;
}
