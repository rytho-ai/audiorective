// Offline renders of the rig and a spectrum, shared by the MCP measurement tools and the tests. Every number comes from rendered audio.
import { BufferPlayer, defineGraph as defineStandalone, renderOffline, type AudioProcessor } from "@audiorective/core";
import { buildRig, loadRigWorklets, wireRig, type DefineGraph, type Rig } from "./rig";

type Mode = "chain" | "amp" | "cab" | "stage";

export interface Spec {
  mode: Mode;
  seconds: number;
  sampleRate: number;
  /** The feed signal; started at `feedAt`. Without it the test riff plays from 0. */
  feed?: (ctx: BaseAudioContext) => AudioBuffer;
  feedLoop?: boolean;
  feedAt?: number;
  prepare?: (rig: Rig, ctx: OfflineAudioContext) => void | Promise<void>;
}

interface Result {
  y: Float32Array;
  /** The second channel (the echo is ping-pong, so one channel misses every other repeat). */
  y1: Float32Array;
  sampleRate: number;
  /** Declared latency from the graph solve: arrival (samples) at the destination. */
  declared: number;
  rig: Rig;
}

export async function render(spec: Spec): Promise<Result> {
  let declared = -1;
  let rigOut!: Rig;
  const out = await renderOffline({ seconds: spec.seconds, channels: 2, sampleRate: spec.sampleRate }, async (ctx) => {
    await loadRigWorklets(ctx);
    const rig = buildRig(ctx, { live: false });
    rigOut = rig;
    const dg: DefineGraph = (fn, opts) => defineStandalone(fn, { context: ctx, ...opts }) as never;
    let feed: BufferPlayer | null = null;
    if (spec.feed) {
      feed = new BufferPlayer(ctx, { buffer: spec.feed(ctx), loop: !!spec.feedLoop });
    }
    let handle;
    if (spec.mode === "chain") {
      handle = wireRig(rig, ctx.destination, dg, feed ?? undefined);
      if (!feed) rig.test.setRiff(true, 0);
    } else {
      const target: AudioProcessor = spec.mode === "amp" ? rig.amp : spec.mode === "stage" ? rig.stage : rig.cab;
      handle = dg(() => [
        [feed!, target],
        [target, ctx.destination],
      ]);
    }
    await spec.prepare?.(rig, ctx as OfflineAudioContext);
    feed?.start(spec.feedAt ?? 0);
    const snap = handle.snapshot();
    const id = handle.idOf(ctx.destination);
    declared = snap.nodes.find((n) => n.id === id)?.arrival ?? -1;
  });
  return { y: out.getChannelData(0).slice(), y1: out.getChannelData(1).slice(), sampleRate: spec.sampleRate, declared, rig: rigOut };
}

// ---- spectrum --------------------------------------------------------------------------------------------------

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export function spectrum(y: Float32Array, start: number, n: number): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let cg = 0;
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / (n - 1);
    const w = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    re[i] = y[start + i]! * w;
    cg += w;
  }
  fft(re, im);
  const mag = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) mag[k] = (2 * Math.hypot(re[k]!, im[k]!)) / cg;
  return mag;
}
