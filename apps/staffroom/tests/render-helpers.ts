/** Offline renders of a Staffroom song through a sine sampler, and the measurements the browser tests take of them. */
import { Workspace, renderMixRange } from "@audiorective/daw";
import { Project } from "@audiorective/daw/project";
import { appRegistry } from "../src/app-marks";
import { marksExt, partsExt, setMark, syncScore, type MidiProjectClip } from "@audiorective/daw/score";
import type { DynamicsMode, MarksData } from "@audiorective/score";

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
  project.extension(partsExt).set({ [track.id]: "guitar" }); // the guitar techniques these songs use are for parts with a tab staff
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

/**
 * Fundamental frequency over [from, to) seconds from the autocorrelation peak (parabolic interpolation), searched between
 * `lo` and `hi` hertz. Works on sounds with many partials, where zero crossings do not.
 */
export function pitchHz(data: Float32Array, from: number, to: number, lo: number, hi: number): number {
  const a = Math.round(from * RATE);
  const n = Math.round(to * RATE) - a;
  const minLag = Math.floor(RATE / hi) - 1;
  const maxLag = Math.ceil(RATE / lo) + 1;
  const r = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let sum = 0;
    let e1 = 0;
    let e2 = 0;
    for (let i = 0; i < n - lag; i++) {
      const x = data[a + i]!;
      const y = data[a + i + lag]!;
      sum += x * y;
      e1 += x * x;
      e2 += y * y;
    }
    r[lag] = sum / Math.sqrt(e1 * e2 + 1e-30);
  }
  let best = minLag + 1;
  for (let lag = minLag + 1; lag <= maxLag; lag++) if (r[lag]! > r[best]!) best = lag;
  const [y0, y1, y2] = [r[best - 1]!, r[best]!, r[best + 1]!];
  const shift = (0.5 * (y0 - y2)) / (y0 - 2 * y1 + y2 || 1);
  return RATE / (best + shift);
}

/** Spectral centroid in hertz over [from, to) seconds (a Hann window of the next power of two at most 16384 samples). */
export function centroid(data: Float32Array, from: number, to: number): number {
  const n = Math.min(16384, 2 ** Math.floor(Math.log2(Math.round((to - from) * RATE))));
  const a = Math.round(from * RATE);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = data[a + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j]!, re[i]!];
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ur = re[i + k]!;
        const ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * wr - im[i + k + len / 2]! * wi;
        const vi = re[i + k + len / 2]! * wi + im[i + k + len / 2]! * wr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
      }
  }
  let num = 0;
  let den = 0;
  for (let k = 1; k < n / 2; k++) {
    const p = re[k]! * re[k]! + im[k]! * im[k]!;
    num += ((k * RATE) / n) * p;
    den += p;
  }
  return num / den;
}

export const db = (x: number) => 20 * Math.log10(x + 1e-12);
