// packages/effects' feedback-delay.worklet.ts as a dsp() kernel: the same maths in the same order. Left and right are jacks of one voice.
// `delayTime` and `feedback` are inputs, because a dsp() param changes once per 128 samples and the worklet's change every sample.
import { defineModule, dsp, jack, param } from "@audiorective/core";
declare const MAX_SAMPLES: number, GLIDE: number, DC_R: number, PING_PONG: number;
declare function ringSize(n: number): number;
declare function tap(b: Float64Array, mask: number, t: number, delay: number, newest: number): number;
declare function put(b: Float64Array, i: number, x: number): void;
declare function loop(lp: Float64Array, x: Float64Array, y: Float64Array, c: number, v: number, cTone: number, fb: number, r: number): number;

export const feedbackDelay = (maxDelay: number, pingPong: boolean) =>
  defineModule({
    type: `feedback-delay-${pingPong ? "pp" : "st"}-${String(maxDelay).replace(".", "_")}`,
    title: "Feedback delay",
    params: { tone: param.number({ default: 20000, min: 20, max: 24000 }) },
    jacks: {
      left: jack.audioIn(),
      right: jack.audioIn(),
      delayTime: jack.controlIn(),
      feedback: jack.controlIn(),
      outLeft: jack.audioOut(),
      outRight: jack.audioOut(),
    },
    dsp: dsp({
      prelude: `
const MAX_SAMPLES = Math.floor(${maxDelay} * sampleRate), GLIDE = 1 - Math.exp(-1 / (0.015 * sampleRate)), DC_R = 1 - (2 * Math.PI * 5) / sampleRate, PING_PONG = ${pingPong ? 1 : 0};
function ringSize(samples) { let n = 8; while (n < samples) n *= 2; return n; }
function tap(buf, mask, t, delay, newest) {
  const pos = t - delay;
  const r = Math.round(pos);
  if (Math.abs(pos - r) < 1e-6) return buf[(r > newest ? newest : r) & mask];
  const i0 = Math.floor(pos);
  const f = pos - i0;
  const a = buf[(i0 - 1) & mask];
  const b = buf[(i0 > newest ? newest : i0) & mask];
  const c = buf[(i0 + 1 > newest ? newest : i0 + 1) & mask];
  const d = buf[(i0 + 2 > newest ? newest : i0 + 2) & mask];
  const c1 = 0.5 * (c - a);
  const c2 = a - 2.5 * b + 2 * c - 0.5 * d;
  const c3 = 0.5 * (d - a) + 1.5 * (b - c);
  return ((c3 * f + c2) * f + c1) * f + b;
}
function put(b, i, x) { b[i | 0] = x; }
function loop(lp, dcX, dcY, c, v0, cTone, fb, dcR) {
  let v = v0;
  if (!(v === v) || v > 1e6 || v < -1e6) v = 0;
  lp[c | 0] += cTone * (v - lp[c | 0]);
  const y = lp[c | 0] - dcX[c | 0] + dcR * dcY[c | 0];
  dcX[c | 0] = lp[c | 0];
  dcY[c | 0] = y;
  return fb * y;
}
`,
      state: () => ({
        a: new Float64Array(ringSize(MAX_SAMPLES + 8)),
        b: new Float64Array(ringSize(MAX_SAMPLES + 8)),
        lp: new Float64Array(2),
        dcX: new Float64Array(2),
        dcY: new Float64Array(2),
        d: -1,
        t: 0,
        tone: -1,
        cTone: 1,
        lag: 0,
      }),
      sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
        if (params.tone !== s.tone) {
          s.tone = params.tone;
          s.cTone = params.tone >= 19999 ? 1 : 1 - Math.exp((-2 * Math.PI * params.tone) / fs);
          s.lag = (1 - s.cTone) / s.cTone;
        }
        const mask = s.a.length - 1;
        let target = inputs.delayTime * fs;
        target = target < 0 ? 0 : target > MAX_SAMPLES ? MAX_SAMPLES : target;
        if (s.d < 0) s.d = target;
        s.d += (target - s.d) * GLIDE;
        if (Math.abs(target - s.d) < 1e-4) s.d = target;
        const d = s.d;
        const back = d - s.lag < 1 ? 1 : d - s.lag;
        let fb = inputs.feedback;
        fb = fb > 0.999 ? 0.999 : fb < 0 ? 0 : fb;
        const t = s.t;
        const xl = inputs.left;
        const xr = inputs.right;
        if (PING_PONG > 0) {
          const fromR = loop(s.lp, s.dcX, s.dcY, 1, tap(s.b, mask, t, back, t - 1), s.cTone, fb, DC_R);
          const fromL = loop(s.lp, s.dcX, s.dcY, 0, tap(s.a, mask, t, back, t - 1), s.cTone, fb, DC_R);
          put(s.a, t & mask, 0.5 * (xl + xr) + fromR);
          put(s.b, t & mask, fromL);
        } else {
          put(s.a, t & mask, xl + loop(s.lp, s.dcX, s.dcY, 0, tap(s.a, mask, t, back, t - 1), s.cTone, fb, DC_R));
          put(s.b, t & mask, xr + loop(s.lp, s.dcX, s.dcY, 1, tap(s.b, mask, t, back, t - 1), s.cTone, fb, DC_R));
        }
        outputs.outLeft = tap(s.a, mask, t, d, t);
        outputs.outRight = tap(s.b, mask, t, d, t);
        s.t = t + 1;
      },
    }),
  });
export const variants = { st1: feedbackDelay(1, false), pp1: feedbackDelay(1, true), pp3: feedbackDelay(3, true) };
