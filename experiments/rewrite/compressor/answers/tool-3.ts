import { defineModule, dsp, jack, param } from "@audiorective/core";

/**
 * Chromium's `DynamicsCompressorNode` for a stereo signal. The node computes in 32-bit floats, so every step here is rounded with `Math.fround`.
 *
 * - A detector follows the louder side and says which gain the static curve asks for.
 * - Every 32 frames the envelope picks its attack or adaptive release rate towards that gain.
 * - The signal is delayed by 6 ms (look-ahead) and multiplied by the warped envelope and a makeup gain.
 */
export default defineModule({
  type: "compressor",
  title: "Compressor",
  description: "The browser's dynamics compressor, with 6 ms of look-ahead and automatic makeup gain.",
  params: {
    threshold: param.number({ label: "Threshold", default: -24, min: -100, max: 0, unit: "dB" }),
    knee: param.number({ label: "Knee", default: 30, min: 0, max: 40, unit: "dB" }),
    ratio: param.number({ label: "Ratio", default: 12, min: 1, max: 20 }),
    attack: param.number({ label: "Attack", default: 0.003, min: 0, max: 1, unit: "s" }),
    release: param.number({ label: "Release", default: 0.25, min: 0, max: 1, unit: "s" }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
const HALF_PI = 1.5707963705062866;
function toLinear(db) { return Math.fround(Math.pow(10, Math.fround(Math.fround(0.05) * db))); }
function toDb(x) { return Math.fround(20 * Math.fround(Math.log10(x))); }
// the soft knee above the linear threshold t
function kneeCurve(x, k, t) {
  if (x < t) return x;
  return Math.fround(t + Math.fround(Math.fround(1 - Math.fround(Math.exp(Math.fround(-k * Math.fround(x - t))))) / k));
}
function slopeAt(x, k, t) {
  if (x < t) return 1;
  const x2 = Math.fround(x * 1.001);
  const dy = Math.fround(toDb(kneeCurve(x2, k, t)) - toDb(kneeCurve(x, k, t)));
  return Math.fround(dy / Math.fround(toDb(x2) - toDb(x)));
}
// the sharpness of the knee whose end has the slope of the ratio
function kAtSlope(x, slope, t) {
  let lo = Math.fround(0.1);
  let hi = 10000;
  let k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(x, k, t) < slope) hi = k;
    else lo = k;
    k = Math.fround(Math.sqrt(Math.fround(lo * hi)));
  }
  return k;
}
// one coefficient of the polynomial that shapes the adaptive release
function mix(y1, y2, y3, y4, a, b, c, d) {
  return Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(a) * y1) + Math.fround(Math.fround(b) * y2)) + Math.fround(Math.fround(c) * y3)) + Math.fround(Math.fround(d) * y4));
}
`,
    state: () => ({
      delayLeft: new Float32Array(1024),
      delayRight: new Float32Array(1024),
      frame: 0,
      // the static curve, remade when one of its knobs changes
      threshold: 1,
      knee: -1,
      ratio: -1,
      k: 0,
      linearThreshold: 0,
      kneeThreshold: 0,
      kneeThresholdDb: 0,
      kneeOutputDb: 0,
      slope: 1,
      makeup: 1,
      // the envelope
      detector: 0,
      gain: 1,
      maxDiff: -1,
      target: 0,
      rate: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const division = s.frame % 32;
      if (division === 0) {
        const threshold = Math.fround(params.threshold);
        const knee = Math.fround(params.knee);
        const ratio = Math.fround(params.ratio);
        if (threshold !== s.threshold || knee !== s.knee || ratio !== s.ratio) {
          s.threshold = threshold;
          s.knee = knee;
          s.ratio = ratio;
          s.linearThreshold = toLinear(threshold);
          s.slope = Math.fround(1 / ratio);
          s.kneeThresholdDb = Math.fround(threshold + knee);
          s.kneeThreshold = toLinear(s.kneeThresholdDb);
          s.k = kAtSlope(s.kneeThreshold, s.slope, s.linearThreshold);
          s.kneeOutputDb = toDb(kneeCurve(s.kneeThreshold, s.k, s.linearThreshold));
          const full =
            1 < s.kneeThreshold
              ? kneeCurve(1, s.k, s.linearThreshold)
              : toLinear(Math.fround(s.kneeOutputDb + Math.fround(s.slope * Math.fround(0 - s.kneeThresholdDb))));
          s.makeup = Math.fround(Math.pow(Math.fround(1 / full), Math.fround(0.6)));
        }

        if (!Number.isFinite(s.detector)) s.detector = 1;
        const target = Math.fround(Math.fround(Math.asin(s.detector)) / HALF_PI);
        let diff = toDb(Math.fround(s.gain / target));
        if (target > s.gain) {
          s.maxDiff = -1;
          if (!Number.isFinite(diff)) diff = -1;
          const x = Math.fround(0.25 * Math.fround((diff < -12 ? -12 : diff > 0 ? 0 : diff) + 12));
          const x2 = Math.fround(x * x);
          const x3 = Math.fround(x2 * x);
          const x4 = Math.fround(x2 * x2);
          const frames = Math.fround(sampleRate * Math.fround(params.release));
          const y1 = Math.fround(frames * Math.fround(0.09));
          const y2 = Math.fround(frames * Math.fround(0.16));
          const y3 = Math.fround(frames * Math.fround(0.42));
          const y4 = Math.fround(frames * Math.fround(0.98));
          const a = mix(y1, y2, y3, y4, 0.9999999999999998, 1.8432219684323923e-16, -1.9373394351676423e-16, 8.824516011816245e-18);
          const b = mix(y1, y2, y3, y4, -1.5788320352845888, 2.3305837032074286, -0.9141194204840429, 0.1623677525612032);
          const c = mix(y1, y2, y3, y4, 0.5334142869106424, -1.272736789213631, 0.9258856042207512, -0.18656310191776226);
          const d = mix(y1, y2, y3, y4, 0.08783463138207234, -0.1694162967925622, 0.08588057951595272, -0.00429891410546283);
          const e = mix(y1, y2, y3, y4, -0.042416883008123074, 0.1115693827987602, -0.09764676325265872, 0.028494263462021576);
          const length = Math.fround(
            Math.fround(Math.fround(Math.fround(a + Math.fround(b * x)) + Math.fround(c * x2)) + Math.fround(d * x3)) + Math.fround(e * x4),
          );
          s.rate = toLinear(Math.fround(5 / length));
        } else {
          if (!Number.isFinite(diff)) diff = 1;
          if (s.maxDiff === -1 || s.maxDiff < diff) s.maxDiff = diff;
          const attack = Math.fround(Math.max(Math.fround(0.001), Math.fround(params.attack)) * sampleRate);
          s.rate = Math.fround(1 - Math.fround(Math.pow(Math.fround(0.25 / Math.max(0.5, s.maxDiff)), Math.fround(1 / attack))));
        }
        s.target = target;
      }

      const left = inputs.left;
      const right = inputs.right;
      const write = s.frame & 1023;
      const read = (s.frame - Math.floor(Math.fround(Math.fround(0.006) * sampleRate))) & 1023;
      s.delayLeft[write] = left;
      s.delayRight[write] = right;

      const level = Math.max(Math.abs(left), Math.abs(right));
      let shaped = level;
      if (level < s.kneeThreshold) shaped = kneeCurve(level, s.k, s.linearThreshold);
      else shaped = toLinear(Math.fround(s.kneeOutputDb + Math.fround(s.slope * Math.fround(toDb(level) - s.kneeThresholdDb))));
      const attenuation = level <= Math.fround(0.0001) ? 1 : Math.fround(shaped / level);
      let rise = 1;
      if (attenuation > s.detector) {
        const db = Math.max(2, -toDb(attenuation));
        rise = Math.fround(toLinear(Math.fround(db / Math.fround(Math.fround(0.0025) * sampleRate))) - 1);
      }
      const detector = Math.fround(s.detector + Math.fround(Math.fround(attenuation - s.detector) * rise));
      s.detector = Number.isFinite(detector) ? Math.min(1, detector) : 1;

      if (s.rate < 1) s.gain = Math.fround(s.gain + Math.fround(Math.fround(s.target - s.gain) * s.rate));
      else s.gain = Math.min(1, Math.fround(s.gain * s.rate));

      const total = Math.fround(s.makeup * Math.fround(Math.sin(Math.fround(HALF_PI * s.gain))));
      outputs.outLeft = s.delayLeft[read] * total;
      outputs.outRight = s.delayRight[read] * total;

      s.frame = s.frame + 1;
    },
  }),
});
