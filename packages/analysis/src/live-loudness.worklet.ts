/** Name `LiveLoudness` registers its processor under. */
export const LIVE_LOUDNESS_WORKLET_NAME = "audiorective-live-loudness";

/**
 * The BS.1770-4 meter that runs on the audio thread. The K-weighting coefficients and the true-peak filter rows come in through
 * `processorOptions` (computed by `bs1770.ts`, the same code `measureLoudness` uses), so the two cannot drift apart.
 *
 * The signal is cut into 100 ms segments (`round(0.1 * sampleRate)` samples, as `measureLoudness` does). A 400 ms block is four segments, the
 * short-term window thirty. Every segment end the worklet posts one `levels` message (10 per second): momentary (last block), short-term (last 3 s,
 * once a full window exists), integrated (gated, from a histogram of block powers in 0.05 LU bins, so memory stays fixed however long it runs) and the
 * true peak since the last reset, tagged with the number of resets so far (`epoch`) so the page can drop a message that was in flight when it reset. `{ type: "reset" }` clears all of it but keeps the filter state; `{ type: "dispose" }` ends the processor.
 */
export const LIVE_LOUDNESS_WORKLET = /* js */ `
const SILENCE_POWER = 1e-10;
const BIN = 0.05;
const BINS = 1600;
const FLOOR = -70;
const SHORT_SEGMENTS = 30;
const TAPS = 12;
const lufs = (power) => -0.691 + 10 * Math.log10(power);
class LiveLoudnessProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.b = o.b;
    this.a = o.a;
    this.c = o.c;
    this.rows = o.phases;
    this.channels = o.channels;
    this.filters = new Float64Array(6 * this.channels);
    this.history = Array.from({ length: this.channels }, () => new Float64Array(TAPS));
    this.cursor = 0;
    this.hop = Math.round(0.1 * sampleRate);
    this.ring = new Float64Array(SHORT_SEGMENTS);
    this.counts = new Uint32Array(BINS);
    this.sums = new Float64Array(BINS);
    this.disposed = false;
    this.epoch = 0;
    this.clear();
    this.port.onmessage = ({ data }) => {
      if (data.type === "dispose") this.disposed = true;
      else if (data.type === "reset") {
        this.clear();
        this.epoch++;
      }
    };
  }
  clear() {
    this.segment = 0;
    this.segmentSamples = 0;
    this.segments = 0;
    this.ring.fill(0);
    this.counts.fill(0);
    this.sums.fill(0);
    this.peak = 0;
  }
  recent(count) {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += this.ring[(this.segments - 1 - i) % SHORT_SEGMENTS];
    return sum;
  }
  addBlock(power) {
    const level = lufs(power);
    if (power <= SILENCE_POWER || level <= FLOOR) return;
    const bin = Math.min(BINS - 1, Math.floor((level - FLOOR) / BIN));
    this.counts[bin]++;
    this.sums[bin] += power;
  }
  integrated() {
    let count = 0;
    let sum = 0;
    for (let i = 0; i < BINS; i++) {
      count += this.counts[i];
      sum += this.sums[i];
    }
    if (!count) return null;
    const threshold = lufs(sum / count) - 10;
    let keptCount = 0;
    let keptSum = 0;
    for (let i = 0; i < BINS; i++) {
      if (FLOOR + (i + 0.5) * BIN > threshold) {
        keptCount += this.counts[i];
        keptSum += this.sums[i];
      }
    }
    return keptCount ? lufs(keptSum / keptCount) : null;
  }
  endSegment() {
    this.ring[this.segments % SHORT_SEGMENTS] = this.segment;
    this.segments++;
    this.segment = 0;
    this.segmentSamples = 0;
    let momentary = null;
    let shortTerm = null;
    if (this.segments >= 4) {
      const power = this.recent(4) / (4 * this.hop);
      this.addBlock(power);
      if (power > SILENCE_POWER) momentary = lufs(power);
    }
    if (this.segments >= SHORT_SEGMENTS) {
      const power = this.recent(SHORT_SEGMENTS) / (SHORT_SEGMENTS * this.hop);
      if (power > SILENCE_POWER) shortTerm = lufs(power);
    }
    this.port.postMessage({
      type: "levels",
      epoch: this.epoch,
      momentary,
      shortTerm,
      integrated: this.integrated(),
      truePeak: this.peak > 0 ? 20 * Math.log10(this.peak) : null,
    });
  }
  process(inputs, outputs) {
    if (this.disposed) return false;
    const input = inputs[0];
    const output = outputs[0];
    const frames = output[0].length;
    for (let ch = 0; ch < output.length; ch++) if (input[ch]) output[ch].set(input[ch]);
    const { b, a, c, rows, channels } = this;
    for (let i = 0; i < frames; i++) {
      let energy = 0;
      for (let ch = 0; ch < channels; ch++) {
        const x = input[ch] ? input[ch][i] : 0;
        const s = ch * 6;
        const f = this.filters;
        const y = b[0] * x + b[1] * f[s] + b[2] * f[s + 1] - a[0] * f[s + 2] - a[1] * f[s + 3];
        f[s + 1] = f[s];
        f[s] = x;
        f[s + 3] = f[s + 2];
        f[s + 2] = y;
        const v = y - c[0] * f[s + 4] - c[1] * f[s + 5];
        const k = v - 2 * f[s + 4] + f[s + 5];
        f[s + 5] = f[s + 4];
        f[s + 4] = v;
        energy += k * k;
        const history = this.history[ch];
        history[this.cursor] = x;
        const sample = Math.abs(x);
        if (sample > this.peak) this.peak = sample;
        for (let p = 1; p < 4; p++) {
          const row = rows[p];
          let sum = 0;
          for (let t = 0; t < TAPS; t++) sum += row[t] * history[(this.cursor - t + TAPS) % TAPS];
          const magnitude = Math.abs(sum);
          if (magnitude > this.peak) this.peak = magnitude;
        }
      }
      this.cursor = (this.cursor + 1) % TAPS;
      this.segment += energy;
      if (++this.segmentSamples >= this.hop) this.endSegment();
    }
    return true;
  }
}
registerProcessor(${JSON.stringify(LIVE_LOUDNESS_WORKLET_NAME)}, LiveLoudnessProcessor);
`;
