export const OVERSAMPLED_SHAPER_WORKLET_NAME = "audiorective-oversampled-shaper";

// One input, one output, as many channels as the input carries. Each channel is upsampled by 2 (or twice by 2) with
// linear-phase half-band filters, shaped, and filtered and decimated back. `processorOptions`: `stages` (the taps of every
// stage, outermost first) and `table` (a Float32Array curve over -1..1, or null for the built-in soft clip).
// `drive` is smoothed per sample (3 ms time constant): the built-in curve takes it as k = drive * 100; a table curve
// takes it as a pre-gain of 0..+24 dB.
export const OVERSAMPLED_SHAPER_WORKLET = /* js */ `
function history(length) {
  return { buf: new Float64Array(2 * length), w: 0, length };
}
function push(h, x) {
  h.w = h.w + 1 === h.length ? 0 : h.w + 1;
  h.buf[h.w] = x;
  h.buf[h.w + h.length] = x;
}
function makeStage(taps) {
  const branches = [[], []];
  taps.forEach((c, k) => {
    if (Math.abs(c) > 1e-12) branches[k & 1].push([k >> 1, c]);
  });
  const length = (taps.length >> 1) + 1;
  const flat = branches.map((b) => ({ j: Int32Array.from(b, (t) => t[0]), c: Float64Array.from(b, (t) => t[1]) }));
  return { branches: flat, length };
}
function dot(branch, h) {
  let a = 0;
  const base = h.w + h.length;
  for (let t = 0; t < branch.j.length; t++) a += branch.c[t] * h.buf[base - branch.j[t]];
  return a;
}
class OversampledShaperProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "drive", defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: "k-rate" }];
  }
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.stages = o.stages.map(makeStage);
    this.table = o.table ? Float64Array.from(o.table) : null;
    this.smooth = 1 - Math.exp(-1 / (0.003 * sampleRate));
    this.drive = -1;
    this.size = 0;
    this.channels = [];
    this.disposed = false;
    this.port.onmessage = (e) => {
      if (e.data?.dispose) {
        this.disposed = true;
        this.port.close();
      }
    };
  }
  channel(c) {
    while (this.channels.length <= c) {
      this.channels.push(this.stages.map((s) => ({ up: history(s.length), even: history(s.length), odd: history(s.length) })));
    }
    return this.channels[c];
  }
  resize(n) {
    this.size = n;
    this.drives = new Float64Array(n);
    this.levels = this.stages.map((_, i) => new Float64Array(n << i)).concat([new Float64Array(n << this.stages.length)]);
    this.silence = new Float32Array(n);
  }
  process(inputs, outputs, p) {
    if (this.disposed) return false;
    const input = inputs[0], output = outputs[0];
    if (!output || output.length === 0) return true;
    const n = output[0].length;
    if (n !== this.size) this.resize(n);
    const target = p.drive[0];
    if (this.drive < 0) this.drive = target;
    const d = this.drives;
    for (let i = 0; i < n; i++) {
      this.drive += (target - this.drive) * this.smooth;
      d[i] = this.drive;
    }
    const levels = this.levels, top = this.stages.length, table = this.table;
    for (let c = 0; c < output.length; c++) {
      const x = input[c] || this.silence, state = this.channel(c), base = levels[0];
      if (table) for (let i = 0; i < n; i++) base[i] = x[i] * Math.exp(d[i] * 2.763102111592855);
      else for (let i = 0; i < n; i++) base[i] = x[i];
      for (let s = 0; s < top; s++) {
        const st = this.stages[s], h = state[s].up, src = levels[s], dst = levels[s + 1], b0 = st.branches[0], b1 = st.branches[1];
        for (let i = 0; i < src.length; i++) {
          push(h, src[i]);
          dst[2 * i] = 2 * dot(b0, h);
          dst[2 * i + 1] = 2 * dot(b1, h);
        }
      }
      const hi = levels[top], m = hi.length;
      if (table) {
        for (let i = 0; i < m; i++) {
          let v = hi[i];
          v = v < -1 ? -1 : v > 1 ? 1 : v;
          const pos = (v + 1) * ((table.length - 1) / 2), k = Math.min(table.length - 2, Math.floor(pos)), f = pos - k;
          hi[i] = table[k] + (table[k + 1] - table[k]) * f;
        }
      } else {
        for (let i = 0; i < m; i++) {
          let v = hi[i];
          v = v < -1 ? -1 : v > 1 ? 1 : v;
          const k = d[i >> top] * 100;
          hi[i] = (v * (Math.PI + k)) / (Math.PI + k * Math.abs(v));
        }
      }
      for (let s = top - 1; s >= 0; s--) {
        const st = this.stages[s], he = state[s].even, ho = state[s].odd, src = levels[s + 1], dst = levels[s], b0 = st.branches[0], b1 = st.branches[1];
        for (let i = 0; i < dst.length; i++) {
          push(he, src[2 * i]);
          dst[i] = dot(b0, he) + dot(b1, ho);
          push(ho, src[2 * i + 1]);
        }
      }
      output[c].set(levels[0]);
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(OVERSAMPLED_SHAPER_WORKLET_NAME)}, OversampledShaperProcessor);
`;
