import { defineModule, dsp, jack, param } from "@audiorective/core";

/** Go with every copy of the kernel below: they are text of the prelude, so they reach the package's build and the worklet, and the plugin build puts them into its C and its LICENSES.txt. */
const NOTICES = `/*!
DynamicsCompressorModule: ported to JavaScript from Chromium, third_party/blink/renderer/platform/audio/dynamics_compressor.cc

Copyright (C) 2011 Google Inc. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of Apple Computer, Inc. ("Apple") nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
/*!
DynamicsCompressorModule: decibels() follows log10f of fdlibm, e_log10f.c

Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.

Developed at SunPro, a Sun Microsystems, Inc. business.
Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved.
*/`;

interface CompressorState {
  /** The look-ahead: both sides on their way out. */
  lineLeft: Float32Array;
  lineRight: Float32Array;
  frame: number;
  /** The knobs the curve was made for. */
  thresholdDb: number;
  kneeDb: number;
  ratio: number;
  /** The curve: nothing up to `threshold`, a bend with `k` up to `kneeEnd`, `slope` from there on. */
  threshold: number;
  k: number;
  kneeEnd: number;
  kneeEndDb: number;
  kneeOutDb: number;
  slope: number;
  makeup: number;
  /** What the curve asks for, followed. */
  detector: number;
  /** The gain before its last bend, where it is to go, and how fast. */
  gain: number;
  aim: number;
  rate: number;
  /** The most decibels this attack had to go, -1 when there is none. */
  far: number;
  /** The makeup gain on its way. */
  at: number;
  step: number;
}
declare const DELAY: number;
declare function F(x: number): number;
declare function setCurve(s: CompressorState, thresholdDb: number, kneeDb: number, ratio: number): void;
declare function setRate(s: CompressorState, attack: number, release: number): void;
declare function follow(s: CompressorState, level: number): number;

/**
 * The browser's `DynamicsCompressorNode` as a module, as Chromium computes it, for moving an app that uses the node into a plugin. While the knobs rest it is mostly the same to the last bits. About 1 in 10,000 random settings is further off than -60 dB: its curve turns on the last bit of a logarithm, which the node takes from the system it runs on.
 * After a pause it can differ more: the node stops about 1.6 s after its input falls silent and keeps its gain until sound returns, while this goes on letting go. That takes a very low threshold and a long release.
 * It is another compressor than this package's `Compressor`: it has the node's knee, a look-ahead of 6 ms, a release that quickens with the reduction, and a gain after it that makes up for the threshold, which cannot be switched off.
 * Params are the node's: `threshold`, `knee` (dB), `ratio`, `attack`, `release` (seconds). The sound comes 6 ms late, as from the node, and like the node it declares no latency: a dry path beside it is not delayed to match.
 * Stereo: `left` and `right` in, `outLeft` and `outRight` out; the louder side turns both down.
 * Ported from Chromium under its BSD license; the notices are in the package's NOTICE.md and have to go with copies, a plugin made with it included, where the plugin build sees to that.
 */
export const DynamicsCompressorModule = defineModule({
  type: "dynamics-compressor",
  title: "Compressor",
  description: "The browser's compressor: turns down what is loud, and all of it up again.",
  params: {
    threshold: param.number({ label: "Threshold", default: -24, min: -100, max: 0, unit: "dB" }),
    knee: param.number({ label: "Knee", default: 30, min: 0, max: 40, unit: "dB" }),
    ratio: param.number({ label: "Ratio", default: 12, min: 1, max: 20 }),
    attack: param.number({ label: "Attack", default: 0.003, min: 0, max: 1, unit: "s" }),
    release: param.number({ label: "Release", default: 0.25, min: 0, max: 1, unit: "s" }),
  },
  jacks: { left: jack.audioIn(), right: jack.audioIn(), outLeft: jack.audioOut(), outRight: jack.audioOut() },
  dsp: dsp({
    prelude: `${NOTICES}
// Chromium computes in single precision, and where the curve ends up depends on how that rounds: hence F after every step
function F(x) { return Math.fround(x); }
const HALF_PI = Math.fround(Math.PI / 2);
const DELAY = Math.min(1023, Math.floor(Math.fround(Math.fround(0.006) * sampleRate)));
const RECOVER = Math.fround(Math.fround(0.0025) * sampleRate);
// the release curve, a polynomial through 9, 16, 42 and 98 percent of the release time at 12, 8, 4 and 0 dB still to go
const A = 0.09000000357627869, B = 0.005988746881484985, C = 0.05040951073169708, D = 0.012655416503548622, E = 0.0009463205933570862;
function linear(db) { return F(Math.pow(10, F(F(0.05) * db))); }
// 20 log10(x) as fdlibm has it in single precision, its power of two split off first
function decibels(x) {
  if (!(x > 0 && x < Infinity)) return F(20 * Math.log10(x));
  let n = Math.floor(Math.log2(x));
  let m = x / Math.pow(2, n);
  if (m >= 2) { m /= 2; n += 1; }
  if (m < 1) { m *= 2; n -= 1; }
  if (n < 0) { m /= 2; n += 1; }
  // log10(2) in two parts, the first with few digits, so that n times it is exact
  const low = F(F(n * F(7.9034151668e-7)) + F(F(0.4342944920063019) * F(Math.log(m))));
  return F(20 * F(low + F(n * F(0.30102920532226562))));
}
function knee(x, k, threshold) { return x < threshold ? x : F(threshold + F(F(1 - F(Math.exp(F(-k * F(x - threshold))))) / k)); }
function curve(s, x) { return x < s.kneeEnd ? knee(x, s.k, s.threshold) : linear(F(s.kneeOutDb + F(s.slope * F(decibels(x) - s.kneeEndDb)))); }
// the bend that has the slope of the ratio where the knee ends, by halving
function findK(s) {
  const x = s.kneeEnd;
  const x2 = F(x * 1.001), run = F(decibels(x2) - s.kneeEndDb);
  let low = F(0.1), high = 10000, k = 5;
  for (let i = 0; i < 15; i++) {
    const rise = F(decibels(knee(x2, k, s.threshold)) - decibels(knee(x, k, s.threshold)));
    if (F(rise / run) < s.slope) high = k; else low = k;
    k = F(Math.sqrt(F(low * high)));
  }
  return k;
}
function setCurve(s, thresholdDb, kneeDb, ratio) {
  s.thresholdDb = thresholdDb; s.kneeDb = kneeDb; s.ratio = ratio;
  s.threshold = linear(thresholdDb);
  s.slope = F(1 / ratio);
  s.kneeEndDb = F(thresholdDb + kneeDb);
  s.kneeEnd = linear(s.kneeEndDb);
  s.k = findK(s);
  s.kneeOutDb = decibels(knee(s.kneeEnd, s.k, s.threshold));
  s.makeup = F(Math.pow(F(1 / curve(s, 1)), F(0.6)));
}
// every 32 frames: how fast the gain goes where the detector says
function setRate(s, attack, release) {
  s.aim = F(F(Math.asin(s.detector)) / HALF_PI);
  const releasing = s.aim > s.gain;
  let diff = s.aim === 0 ? (releasing ? -1 : 1) : decibels(F(s.gain / s.aim));
  if (!Number.isFinite(diff)) diff = releasing ? -1 : 1;
  if (releasing) {
    s.far = -1;
    // the more there is to let go, the quicker
    const x = F(0.25 * F((diff < -12 ? -12 : diff > 0 ? 0 : diff) + 12));
    const x2 = F(x * x);
    const frames = F(sampleRate * release);
    let y = F(F(frames * A) + F(F(frames * B) * x));
    y = F(y + F(F(frames * C) * x2));
    y = F(y + F(F(frames * D) * F(x2 * x)));
    y = F(y + F(F(frames * E) * F(x2 * x2)));
    s.rate = linear(F(5 / y));
  } else {
    if (s.far === -1 || s.far < diff) s.far = diff;
    const frames = F(Math.max(F(0.001), attack) * sampleRate);
    s.rate = F(1 - F(Math.pow(F(0.25 / Math.max(0.5, s.far)), F(1 / frames))));
  }
}
// every frame: follows the level that is still to come out, and returns the gain for what comes out now
function follow(s, level) {
  const wanted = level <= F(0.0001) ? 1 : F(curve(s, level) / level);
  const back = F(linear(F(Math.max(2, -decibels(wanted)) / RECOVER)) - 1);
  const to = F(s.detector + F(F(wanted - s.detector) * (wanted > s.detector ? back : 1)));
  s.detector = to < 1 ? to : 1;
  if (s.rate < 1) s.gain = F(s.gain + F(F(s.aim - s.gain) * s.rate));
  else {
    // a release of 0 has an endless rate, and 0 times that is no number: 1 then too
    const up = F(s.gain * s.rate);
    s.gain = up < 1 ? up : 1;
  }
  return F(Math.sin(F(HALF_PI * s.gain)));
}
`,
    state: (): CompressorState => ({
      lineLeft: new Float32Array(1024),
      lineRight: new Float32Array(1024),
      frame: 0,
      thresholdDb: 1,
      kneeDb: 0,
      ratio: 0,
      threshold: 0,
      k: 1,
      kneeEnd: 0,
      kneeEndDb: 0,
      kneeOutDb: 0,
      slope: 1,
      makeup: 1,
      detector: 0,
      gain: 1,
      aim: 0,
      rate: 0,
      far: -1,
      at: -1,
      step: 0,
    }),
    sample({ inputs, outputs, params, state: s }) {
      if ((s.frame & 31) === 0) {
        if (params.threshold !== s.thresholdDb || params.knee !== s.kneeDb || params.ratio !== s.ratio) {
          setCurve(s, params.threshold, params.knee, params.ratio);
          // the node jumps to its new makeup gain; here it takes 128 frames, so a turned knob does not click
          if (s.at < 0) s.at = s.makeup;
          s.step = (s.makeup - s.at) / 128;
        }
        setRate(s, params.attack, params.release);
      }
      if (s.step !== 0) {
        s.at += s.step;
        if (s.step > 0 ? s.at >= s.makeup : s.at <= s.makeup) {
          s.at = s.makeup;
          s.step = 0;
        }
      }
      const at = s.frame & 1023;
      s.lineLeft[at] = inputs.left;
      s.lineRight[at] = inputs.right;
      const l = Math.abs(inputs.left);
      const r = Math.abs(inputs.right);
      // the louder side; one that is no number does not count
      const gain = F(s.at * follow(s, l > r ? l : r > 0 ? r : l > 0 ? l : 0));
      const back = (at - DELAY) & 1023;
      outputs.outLeft = F(s.lineLeft[back]! * gain);
      outputs.outRight = F(s.lineRight[back]! * gain);
      s.frame = (at + 1) & 1023;
    },
  }),
});
