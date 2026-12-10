// "Prove it sounds": offline renders of a preset (or the live rig) on fixed test signals, summarised as numbers.
import { micPosition } from "../shell/defs";
import { diff, echo, harmonics, levels, tone, type Echo, type Harmonics, type Levels, type Tone } from "./analyse";
import { NOTE_HZ, pluck } from "./dsp";
import { render } from "./measure";
import { createPedal } from "./pedals";
import type { PresetData } from "./presets";

export type TestName = "riff" | "harmonics" | "echo";
export const SINE_HZ = 220;
const SR = 48000;
const WARM = 0.5; // seconds skipped at the start (the knob glides settle)

/** A preset and, optionally, one of its four scenes (0-based); the scene decides which pedals are on. */
export interface Source {
  data: PresetData;
  scene: number | null;
}

type Feed = { kind: "riff" } | { kind: "sine" } | { kind: "stab"; at: number };

async function renderSource(src: Source, feed: Feed, seconds: number) {
  const p = src.data;
  const sceneMap = src.scene !== null ? p.scenes[src.scene] : null;
  const wantOn = (t: string) => sceneMap?.[t] ?? p.pedals[t]?.on ?? true;
  const pos = micPosition(p.mic.x, p.mic.y);
  const r = await render({
    mode: "chain",
    seconds,
    sampleRate: SR,
    feed:
      feed.kind === "riff"
        ? undefined
        : (ctx) => {
            const b = ctx.createBuffer(1, Math.round(seconds * SR), SR);
            const d = new Float32Array(b.length);
            if (feed.kind === "sine") for (let i = 0; i < d.length; i++) d[i] = 0.25 * Math.sin((2 * Math.PI * SINE_HZ * i) / SR);
            else {
              const s = pluck(NOTE_HZ.A2, SR, { t60: 0.12, seconds: 0.3, seed: 77, peak: 0.5 });
              d.set(s.subarray(0, Math.min(s.length, d.length - Math.round(feed.at * SR))), Math.round(feed.at * SR));
            }
            b.copyToChannel(d, 0);
            return b;
          },
    prepare: async (rig) => {
      for (const [n, v] of Object.entries(p.amp)) (rig.amp.params as unknown as Record<string, { value: number }>)[n]!.value = v;
      rig.cab.params.position.value = pos;
      rig.stage.params.gain.value = p.input.gain;
      rig.stage.params.threshold.value = p.input.gate;
      for (let i = 0; i < p.chain.length; i++) {
        const t = p.chain[i]!;
        const fx = await createPedal(t, rig.pedals.context, p.pedals[t]!.knobs);
        fx.params.bypass.value = !wantOn(t);
        rig.pedals.add(fx, i);
      }
    },
  });
  return r;
}

export interface Measurement {
  /** What was rendered: chain order with each pedal's state, and the settings that shape the sound. */
  rig: string;
  riff?: { levels: Levels; tone: Tone };
  harmonics?: Harmonics & { note: string };
  echo?: Echo & { note: string; expectedMs: number | null };
  seconds: number;
}

const describe = (src: Source): string => {
  const p = src.data;
  const sceneMap = src.scene !== null ? p.scenes[src.scene] : null;
  const chain = p.chain.map((t) => `${t}${(sceneMap?.[t] ?? p.pedals[t]?.on ?? true) ? "" : "(off)"}`).join(" > ");
  const a = p.amp;
  return `${chain} | amp gain ${a.gain} bass ${a.bass} mid ${a.middle} treble ${a.treble} master ${a.master} | mic ${micPosition(p.mic.x, p.mic.y).toFixed(2)}`;
};

export interface Rendered {
  m: Measurement;
  riff?: Float32Array;
}

/** `riff`: 6 s of the test riff (levels, tone); `harmonics`: a 220 Hz sine (how much it distorts); `echo`: a short stab (repeat spacing). */
export async function measureSource(src: Source, tests: TestName[], seconds = 6): Promise<Rendered> {
  const m: Measurement = { rig: describe(src), seconds };
  let riffY: Float32Array | undefined;
  if (tests.includes("riff")) {
    const r = await renderSource(src, { kind: "riff" }, seconds);
    const from = Math.round(WARM * SR);
    riffY = r.y;
    m.riff = { levels: levels(r.y, from), tone: tone(r.y, SR, from) };
  }
  if (tests.includes("harmonics")) {
    const r = await renderSource(src, { kind: "sine" }, 2.5);
    m.harmonics = { ...harmonics(r.y, SR, SINE_HZ), note: "a steady 220 Hz sine at -12 dBFS through the whole rig" };
  }
  if (tests.includes("echo")) {
    const r = await renderSource(src, { kind: "stab", at: 0.2 }, 4);
    const e = src.data.chain.includes("echo") && (src.scene !== null ? src.data.scenes[src.scene]?.echo : src.data.pedals.echo?.on) !== false;
    m.echo = {
      ...echo(r.y, r.y1, SR, 0.2),
      expectedMs: e && src.data.pedals.echo ? src.data.pedals.echo.knobs.time! : null,
      note: "a 0.1 s A2 stab; repeats are bumps in the 2 ms energy envelope of both channels",
    };
  }
  return { m, riff: riffY };
}

export interface Comparison {
  a: Measurement;
  b: Measurement;
  /** b minus a. */
  delta: {
    peakDb?: number;
    rmsDb?: number;
    centroidHz?: number;
    rolloff85Hz?: number;
    bandsDb?: Record<string, number>;
    thdPercent?: number;
    echoSpacingMs?: { a: number | null; b: number | null };
  };
  /** The same riff, sample by sample: rms of (a - b) relative to rms of a. Near 0 dB or above: unrelated waveforms. Below -40 dB: practically identical. */
  waveformDiffDb?: number;
  verdict: string;
}

export async function compareSources(a: Source, b: Source, tests: TestName[], seconds = 6): Promise<Comparison> {
  const ra = await measureSource(a, tests, seconds);
  const rb = await measureSource(b, tests, seconds);
  const A = ra.m;
  const B = rb.m;
  const delta: Comparison["delta"] = {};
  const r1 = (x: number) => Math.round(x * 10) / 10;
  if (A.riff && B.riff) {
    delta.peakDb = r1(B.riff.levels.peakDbfs - A.riff.levels.peakDbfs);
    delta.rmsDb = r1(B.riff.levels.rmsDbfs - A.riff.levels.rmsDbfs);
    delta.centroidHz = B.riff.tone.centroidHz - A.riff.tone.centroidHz;
    delta.rolloff85Hz = B.riff.tone.rolloff85Hz - A.riff.tone.rolloff85Hz;
    delta.bandsDb = Object.fromEntries(
      Object.entries(B.riff.tone.bandsDb).map(([k, v]) => [k, r1(v - (A.riff!.tone.bandsDb as Record<string, number>)[k]!)]),
    );
  }
  if (A.harmonics && B.harmonics) delta.thdPercent = r1(B.harmonics.thdPercent - A.harmonics.thdPercent);
  if (A.echo && B.echo) delta.echoSpacingMs = { a: A.echo.spacingMs, b: B.echo.spacingMs };
  const out: Comparison = { a: A, b: B, delta, verdict: "" };
  if (ra.riff && rb.riff) out.waveformDiffDb = diff(ra.riff, rb.riff, Math.round(WARM * SR)).rmsDiffDb;
  const reasons: string[] = [];
  if (out.waveformDiffDb !== undefined && out.waveformDiffDb > -20) reasons.push(`waveforms differ (diff ${out.waveformDiffDb} dB re a)`);
  if (delta.centroidHz !== undefined && Math.abs(delta.centroidHz) >= 100)
    reasons.push(`brightness differs (centroid ${delta.centroidHz > 0 ? "+" : ""}${delta.centroidHz} Hz)`);
  if (delta.rmsDb !== undefined && Math.abs(delta.rmsDb) >= 1.5) reasons.push(`level differs (rms ${delta.rmsDb > 0 ? "+" : ""}${delta.rmsDb} dB)`);
  if (delta.thdPercent !== undefined && Math.abs(delta.thdPercent) >= 3)
    reasons.push(`distortion differs (THD ${delta.thdPercent > 0 ? "+" : ""}${delta.thdPercent} points)`);
  const sp = delta.echoSpacingMs;
  if (sp && (sp.a === null) !== (sp.b === null)) reasons.push(`echo present in only one (${sp.a ?? "none"} vs ${sp.b ?? "none"} ms)`);
  out.verdict = reasons.length
    ? `DIFFERENT: ${reasons.join("; ")}`
    : "SAME: no measured difference above the thresholds (waveform diff <= -20 dB, centroid < 100 Hz, rms < 1.5 dB, THD < 3 points)";
  return out;
}
