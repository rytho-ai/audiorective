import { OutputCapture } from "../engine/capture";
import type { RackEngine } from "../engine/rack-engine";
import type { PatchStore } from "../patch/patch";
import { NOTE_NAMES } from "../modules/specs";
import { OutModule } from "../engine/modules";
import { V } from "../engine/signal";

/**
 * Numbers an agent can read instead of hearing: level of the output, a short spectrum summary, and which
 * cables carry signal. The output numbers come from the package recorder (`OutputCapture`, the same capture the
 * Record button uses); the cable numbers come from the per-jack analysers the cable view already has.
 */

const db = (x: number) => (x > 1e-9 ? +(20 * Math.log10(x)).toFixed(1) : null);

/** in-place radix-2 FFT; returns magnitudes of the first N/2 bins */
function spectrum(x: Float32Array, n: number): Float64Array {
  const re = new Float64Array(n),
    im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (x[i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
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
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k),
          s = Math.sin(ang * k);
        const a = i + k,
          b = i + k + len / 2;
        const tr = re[b]! * c - im[b]! * s,
          ti = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
      }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = (Math.hypot(re[i]!, im[i]!) * 2) / (n * 0.5);
  return mag;
}

const noteName = (hz: number) => {
  const m = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
};

export interface CableSignal {
  cable: string;
  from: string;
  to: string;
  peakVolts: number;
  meanPeakVolts: number;
  carriesSignal: boolean;
  varies: boolean;
}

export class Listener {
  private readonly capture: OutputCapture;
  private busy = false;
  constructor(
    private readonly engine: RackEngine,
    private readonly store: PatchStore,
  ) {
    this.capture = new OutputCapture(engine);
  }

  /** peak of each cable's source jack, sampled every ~20 ms for `ms` while the output is recorded */
  async listen(ms: number) {
    if (this.busy) throw new Error("another listen is still running; wait for it to finish");
    const out = [...this.engine.modules.values()].find((m) => m instanceof OutModule);
    if (!out) throw new Error("there is no OUT module in the rack, so nothing reaches the speakers");
    this.busy = true;
    try {
      const cables = this.store.patch.cables.map((c) => ({ ...c }));
      const peaks = new Map<string, number[]>();
      for (const c of cables) peaks.set(c.id, []);
      await this.capture.start();
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        for (const c of cables) {
          const mod = this.engine.modules.get(c.from.module);
          if (mod) peaks.get(c.id)!.push(mod.level(c.from.jack));
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      const take = await this.capture.stop();
      return { output: this.summarise(take.channels, take.sampleRate), cables: this.cableReport(cables, peaks) };
    } finally {
      this.busy = false;
    }
  }

  private cableReport(
    cables: { id: string; from: { module: string; jack: string }; to: { module: string; jack: string } }[],
    peaks: Map<string, number[]>,
  ) {
    const rows: CableSignal[] = cables.map((c) => {
      const p = peaks.get(c.id) ?? [];
      const max = Math.max(0, ...p);
      const mean = p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0;
      const min = p.length ? Math.min(...p) : 0;
      return {
        cable: c.id,
        from: `${c.from.module}.${c.from.jack}`,
        to: `${c.to.module}.${c.to.jack}`,
        peakVolts: +(max / V).toFixed(2),
        meanPeakVolts: +(mean / V).toFixed(2),
        carriesSignal: max > 0.004,
        varies: max - min > 0.02,
      };
    });
    return rows;
  }

  private summarise(channels: readonly Float32Array[], sampleRate: number) {
    const x = channels[0] ?? new Float32Array(0);
    const left = channels[0]!,
      right = channels[1] ?? left;
    let peak = 0,
      sum = 0,
      dc = 0;
    for (let i = 0; i < left.length; i++) {
      const m = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
      peak = Math.max(peak, m);
      sum += (left[i]! * left[i]! + right[i]! * right[i]!) / 2;
      dc += left[i]!;
    }
    const rms = Math.sqrt(sum / Math.max(1, left.length));
    // silent 50 ms windows
    const win = Math.round(sampleRate * 0.05);
    let silent = 0,
      windows = 0;
    for (let s = 0; s + win <= left.length; s += win) {
      let m = 0;
      for (let i = s; i < s + win; i++) m = Math.max(m, Math.abs(left[i]!), Math.abs(right[i]!));
      windows++;
      if (m < 0.0005) silent++;
    }
    const n = 4096;
    let peaksOut: { hz: number; note: string; db: number }[] = [];
    let centroid: number | null = null;
    const bands: Record<string, number | null> = {};
    if (peak > 0.0005 && x.length >= n) {
      // analyse the loudest 4096-sample stretch
      let best = 0,
        bestE = -1;
      for (let s = 0; s + n <= x.length; s += n / 2) {
        let e = 0;
        for (let i = s; i < s + n; i++) e += x[i]! * x[i]!;
        if (e > bestE) ((bestE = e), (best = s));
      }
      const mag = spectrum(x.subarray(best, best + n), n);
      const binHz = sampleRate / n;
      const top = Math.max(...mag);
      const found: { hz: number; mag: number }[] = [];
      for (let k = 2; k < mag.length - 1; k++) {
        if (mag[k]! > mag[k - 1]! && mag[k]! >= mag[k + 1]! && mag[k]! > top * 0.03) {
          const a = Math.log(mag[k - 1]! + 1e-12),
            b = Math.log(mag[k]! + 1e-12),
            c = Math.log(mag[k + 1]! + 1e-12);
          const d = (0.5 * (a - c)) / (a - 2 * b + c);
          found.push({ hz: (k + (Number.isFinite(d) ? d : 0)) * binHz, mag: mag[k]! });
        }
      }
      found.sort((p, q) => q.mag - p.mag);
      peaksOut = found.slice(0, 5).map((f) => ({ hz: +f.hz.toFixed(1), note: noteName(f.hz), db: db(f.mag / top)! }));
      let num = 0,
        den = 0;
      const edges: [string, number, number][] = [
        ["sub_below_100Hz", 0, 100],
        ["low_100_400Hz", 100, 400],
        ["mid_400_2000Hz", 400, 2000],
        ["high_2k_8kHz", 2000, 8000],
        ["air_above_8kHz", 8000, sampleRate / 2],
      ];
      const energy: Record<string, number> = {};
      for (let k = 1; k < mag.length; k++) {
        const e = mag[k]! * mag[k]!;
        num += k * binHz * e;
        den += e;
        for (const [name, lo, hi] of edges) if (k * binHz >= lo && k * binHz < hi) energy[name] = (energy[name] ?? 0) + e;
      }
      centroid = den > 0 ? +(num / den).toFixed(0) : null;
      for (const [name] of edges) bands[name] = db(Math.sqrt((energy[name] ?? 0) / Math.max(den, 1e-30)));
    }
    return {
      seconds: +(left.length / sampleRate).toFixed(2),
      peakDbFS: db(peak),
      rmsDbFS: db(rms),
      dcOffset: +(dc / Math.max(1, left.length)).toFixed(4),
      silentShare: windows ? +(silent / windows).toFixed(2) : null,
      sounds: peak > 0.002 && silent / Math.max(1, windows) < 0.95,
      strongestPartialsHz: peaksOut,
      spectralCentroidHz: centroid,
      bandsDbRelativeToTotal: bands,
    };
  }
}
