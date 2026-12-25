import { defineModule, dsp, jack, param } from "@audiorective/core";

/**
 * The browser's `DynamicsCompressorNode` as a module, so that a plugin can have it. It follows Chromium's compressor step by step, in the same
 * 32-bit arithmetic: a soft-knee curve, a detector shared by both sides, attack and adaptive release worked out every 32 frames, the automatic
 * makeup gain and the 6 ms look-ahead (the sound comes out that much later, as from the node).
 */
export default defineModule({
  type: "compressor",
  title: "Compressor",
  description: "Turns down what is louder than the threshold, as the browser's DynamicsCompressorNode does.",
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
    // the node looks 6 ms ahead
    prelude: `
const HALF_PI = Math.fround(Math.PI / 2);
const LOOK = Math.min(1023, Math.floor(Math.fround(0.006) * sampleRate));
// 20 * log10f(x) as the C library Chromium was built on rounds it: near a ratio of 1 the curve hangs on the last bit
function toDb(x) {
  if (!(x > 0)) return -1000;
  let e = Math.floor(Math.log2(x));
  if (x / Math.pow(2, e) >= 2) e++;
  if (x / Math.pow(2, e) < 1) e--;
  const up = e < 0 ? 1 : 0;
  const y = e + up;
  const z = Math.fround(Math.fround(y * Math.fround(7.9034151668e-7)) + Math.fround(Math.fround(0.43429449201) * Math.fround(Math.log(x / Math.pow(2, y)))));
  return Math.fround(20 * Math.fround(z + Math.fround(y * Math.fround(0.30102920532))));
}
function toLinear(db) { return Math.fround(Math.pow(10, Math.fround(Math.fround(0.05) * db))); }
function kneeCurve(x, k, start) {
  if (x < start) return x;
  const e = Math.fround(Math.exp(Math.fround(-k * Math.fround(x - start))));
  return Math.fround(start + Math.fround(Math.fround(1 - e) / k));
}
// c: 0 start of the knee, 1 its end (linear), 2 its end (dB), 3 the level there (dB), 4 slope above it, 5 sharpness, 6 makeup gain
function saturate(c, x) {
  if (x < c[1]) return kneeCurve(x, c[5], c[0]);
  return toLinear(Math.fround(c[3] + Math.fround(c[4] * Math.fround(toDb(x) - c[2]))));
}
function curve(c, threshold, knee, ratio) {
  c[0] = toLinear(threshold);
  c[4] = Math.fround(1 / ratio);
  const x = toLinear(Math.fround(threshold + knee));
  const x2 = Math.fround(x * 1.001);
  let lo = Math.fround(0.1), hi = 10000, k = 5;
  for (let i = 0; i < 15; i++) {
    let slope = 1;
    if (!(x < c[0])) {
      const rise = Math.fround(toDb(kneeCurve(x2, k, c[0])) - toDb(kneeCurve(x, k, c[0])));
      slope = Math.fround(rise / Math.fround(toDb(x2) - toDb(x)));
    }
    if (slope < c[4]) hi = k;
    else lo = k;
    k = Math.fround(Math.sqrt(Math.fround(lo * hi)));
  }
  c[5] = k;
  c[2] = Math.fround(threshold + knee);
  c[1] = toLinear(c[2]);
  c[3] = toDb(kneeCurve(c[1], k, c[0]));
  c[6] = Math.fround(Math.pow(Math.fround(1 / saturate(c, 1)), Math.fround(0.6)));
}
// the release time grows from the first to the last of four lengths as the compression to let go of gets smaller
function releaseCurve(r, frames) {
  const y1 = Math.fround(frames * Math.fround(0.09)), y2 = Math.fround(frames * Math.fround(0.16));
  const y3 = Math.fround(frames * Math.fround(0.42)), y4 = Math.fround(frames * Math.fround(0.98));
  r[0] = mix(y1, 0.9999999999999998, y2, 1.8432219684323923e-16, y3, -1.9373394351676423e-16, y4, 8.824516011816245e-18);
  r[1] = mix(y1, -1.5788320352845888, y2, 2.3305837032074286, y3, -0.9141194204840429, y4, 0.1623677525612032);
  r[2] = mix(y1, 0.5334142869106424, y2, -1.272736789213631, y3, 0.9258856042207512, y4, -0.18656310191776226);
  r[3] = mix(y1, 0.08783463138207234, y2, -0.1694162967925622, y3, 0.08588057951595272, y4, -0.00429891410546283);
  r[4] = mix(y1, -0.042416883008123074, y2, 0.1115693827987602, y3, -0.09764676325265872, y4, 0.028494263462021576);
}
function mix(y1, a, y2, b, y3, c, y4, d) {
  return Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(a) * y1) + Math.fround(Math.fround(b) * y2)) + Math.fround(Math.fround(c) * y3)) + Math.fround(Math.fround(d) * y4));
}
`,
    state: () => ({
      delayLeft: new Float32Array(1024),
      delayRight: new Float32Array(1024),
      c: new Float32Array(7),
      r: new Float32Array(5),
      write: 0,
      frame: 0,
      threshold: 1,
      knee: -1,
      ratio: -1,
      release: -1,
      detector: 0,
      gain: 1,
      target: 0,
      rate: 0,
      maxDiff: -1,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      // every 32 frames: where the gain is heading and how fast
      if (s.frame === 0) {
        const threshold = Math.fround(Math.min(0, Math.max(-100, params.threshold)));
        const knee = Math.fround(Math.min(40, Math.max(0, params.knee)));
        const ratio = Math.fround(Math.min(20, Math.max(1, params.ratio)));
        const release = Math.fround(Math.min(1, Math.max(0, params.release)));
        if (threshold !== s.threshold || knee !== s.knee || ratio !== s.ratio) {
          s.threshold = threshold;
          s.knee = knee;
          s.ratio = ratio;
          curve(s.c, threshold, knee, ratio);
        }
        if (release !== s.release) {
          s.release = release;
          releaseCurve(s.r, Math.fround(Math.fround(fs) * release));
        }
        s.target = Math.fround(Math.fround(Math.asin(s.detector)) / HALF_PI);
        // not finite when the target is 0
        let diff = s.target > 0 ? toDb(Math.fround(s.gain / s.target)) : 1000;
        const finite = diff > -1000 && diff < 1000;
        if (s.target > s.gain) {
          s.maxDiff = -1;
          if (!finite) diff = -1;
          const x = Math.fround(0.25 * Math.fround(Math.min(0, Math.max(-12, diff)) + 12));
          const x2 = Math.fround(x * x);
          const x3 = Math.fround(x2 * x);
          const x4 = Math.fround(x2 * x2);
          let frames = Math.fround(s.r[0] + Math.fround(s.r[1] * x));
          frames = Math.fround(frames + Math.fround(s.r[2] * x2));
          frames = Math.fround(frames + Math.fround(s.r[3] * x3));
          frames = Math.fround(frames + Math.fround(s.r[4] * x4));
          // a release of 0 lets go at once
          s.rate = frames === 0 ? 1000000 : toLinear(Math.fround(5 / frames));
        } else {
          if (!finite) diff = 1;
          if (s.maxDiff === -1 || s.maxDiff < diff) s.maxDiff = diff;
          const attack = Math.fround(Math.max(Math.fround(0.001), Math.min(1, params.attack)));
          const part = Math.fround(0.25 / Math.max(0.5, s.maxDiff));
          const each = Math.fround(1 / Math.fround(attack * Math.fround(fs)));
          s.rate = Math.fround(1 - Math.fround(Math.pow(part, each)));
        }
      }
      s.frame = (s.frame + 1) % 32;

      const left = inputs.left;
      const right = inputs.right;
      s.delayLeft[s.write] = left;
      s.delayRight[s.write] = right;

      // the detector follows the curve: down at once, up in about 2.5 ms
      const level = Math.fround(Math.max(Math.abs(left), Math.abs(right)));
      const attenuation = level <= Math.fround(0.0001) ? 1 : Math.fround(saturate(s.c, level) / level);
      let follow = 1;
      if (attenuation > s.detector) {
        const db = Math.max(2, -toDb(attenuation));
        follow = Math.fround(toLinear(Math.fround(db / Math.fround(Math.fround(0.0025) * Math.fround(fs)))) - 1);
      }
      const detector = Math.fround(s.detector + Math.fround(Math.fround(attenuation - s.detector) * follow));
      s.detector = detector < 1 ? detector : 1;

      if (s.rate < 1) s.gain = Math.fround(s.gain + Math.fround(Math.fround(s.target - s.gain) * s.rate));
      else {
        const gain = Math.fround(s.gain * s.rate);
        // also catches 0 times a rate without bound
        s.gain = gain < 1 ? gain : 1;
      }

      const total = Math.fround(s.c[6] * Math.fround(Math.sin(Math.fround(HALF_PI * s.gain))));
      const read = (s.write - LOOK + 1024) % 1024;
      outputs.outLeft = s.delayLeft[read] * total;
      outputs.outRight = s.delayRight[read] * total;
      s.write = (s.write + 1) % 1024;
    },
  }),
});
