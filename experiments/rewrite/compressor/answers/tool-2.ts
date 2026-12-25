/*
 * The browser's DynamicsCompressorNode as a dsp() module.
 *
 * Ported from Chromium 145, third_party/blink/renderer/platform/audio/dynamics_compressor.cc:
 * Copyright (C) 2011 Google Inc. All rights reserved. BSD license:
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Computer, Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
import { defineModule, dsp, jack, param } from "@audiorective/core";

// The node computes in 32-bit floats and its gain is a long recursion, so every step is rounded as it is there (Math.fround).
const prelude = `
function fr(x) { return Math.fround(x); }
const HALF_PI = Math.fround(Math.PI / 2);
const LOOKAHEAD = Math.min(1023, Math.floor(Math.fround(Math.fround(0.006) * sampleRate)));
const SAT_RELEASE_FRAMES = Math.fround(Math.fround(0.0025) * sampleRate);
// the release curve's polynomial through the four release zones (0.09, 0.16, 0.42, 0.98), in floats
// (the translator to C works out prelude constants without the prelude's functions, hence Math.fround here)
const BASE_A = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.9999999999999998) * Math.fround(0.09)) + Math.fround(Math.fround(1.8432219684323923e-16) * Math.fround(0.16))) + Math.fround(Math.fround(-1.9373394351676423e-16) * Math.fround(0.42))) + Math.fround(Math.fround(8.824516011816245e-18) * Math.fround(0.98)));
const BASE_B = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(-1.5788320352845888) * Math.fround(0.09)) + Math.fround(Math.fround(2.3305837032074286) * Math.fround(0.16))) + Math.fround(Math.fround(-0.9141194204840429) * Math.fround(0.42))) + Math.fround(Math.fround(0.1623677525612032) * Math.fround(0.98)));
const BASE_C = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.5334142869106424) * Math.fround(0.09)) + Math.fround(Math.fround(-1.272736789213631) * Math.fround(0.16))) + Math.fround(Math.fround(0.9258856042207512) * Math.fround(0.42))) + Math.fround(Math.fround(-0.18656310191776226) * Math.fround(0.98)));
const BASE_D = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(0.08783463138207234) * Math.fround(0.09)) + Math.fround(Math.fround(-0.1694162967925622) * Math.fround(0.16))) + Math.fround(Math.fround(0.08588057951595272) * Math.fround(0.42))) + Math.fround(Math.fround(-0.00429891410546283) * Math.fround(0.98)));
const BASE_E = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(-0.042416883008123074) * Math.fround(0.09)) + Math.fround(Math.fround(0.1115693827987602) * Math.fround(0.16))) + Math.fround(Math.fround(-0.09764676325265872) * Math.fround(0.42))) + Math.fround(Math.fround(0.028494263462021576) * Math.fround(0.98)));

// log10f as the C library under Chromium on Linux rounds it: it decides the knee's shape at ratios near 1
function log10f(x) {
  if (!(x > 0 && x < Infinity)) return Math.log10(x);
  let k = Math.floor(Math.log2(x));
  let m = x / Math.pow(2, k);
  if (m >= 2) { m /= 2; k += 1; }
  if (m < 1) { m *= 2; k -= 1; }
  const i = k < 0 ? 1 : 0;
  if (i === 1) m /= 2;
  const y = k + i;
  const z = fr(fr(y * fr(7.9034151668e-7)) + fr(fr(4.3429449201e-1) * fr(Math.log(m))));
  return fr(z + fr(y * fr(3.0102920532e-1)));
}
function toDb(x) { return fr(20 * log10f(x)); }
function toLinear(db) { return fr(Math.pow(10, fr(fr(0.05) * db))); }

function kneeCurve(x, k, linearThreshold) {
  if (x < linearThreshold) return x;
  return fr(linearThreshold + fr(fr(1 - fr(Math.exp(fr(-k * fr(x - linearThreshold))))) / k));
}
function saturate(s, x, k) {
  if (x < s.kneeThreshold) return kneeCurve(x, k, s.linearThreshold);
  return toLinear(fr(s.dbYKnee + fr(s.slope * fr(toDb(x) - s.dbKneeThreshold))));
}
function kAtSlope(desired, dbThreshold, dbKnee, linearThreshold) {
  const x = toLinear(fr(dbThreshold + dbKnee));
  let x2 = 1, dbX = fr(dbThreshold + dbKnee), dbX2 = 0;
  if (!(x < linearThreshold)) { x2 = fr(x * 1.001); dbX2 = toDb(x2); }
  let minK = fr(0.1), maxK = 10000, k = 5, slope = 1;
  for (let i = 0; i < 15; i++) {
    if (!(x < linearThreshold)) {
      const dbY = toDb(kneeCurve(x, k, linearThreshold));
      const dbY2 = toDb(kneeCurve(x2, k, linearThreshold));
      slope = fr(fr(dbY2 - dbY) / fr(dbX2 - dbX));
    }
    if (slope < desired) maxK = k;
    else minK = k;
    k = fr(Math.sqrt(fr(minK * maxK)));
  }
  return k;
}
function curve(s, dbThreshold, dbKnee, ratio) {
  s.threshold = dbThreshold;
  s.knee = dbKnee;
  s.ratio = ratio;
  s.linearThreshold = toLinear(dbThreshold);
  s.slope = fr(1 / ratio);
  s.k = kAtSlope(s.slope, dbThreshold, dbKnee, s.linearThreshold);
  s.dbKneeThreshold = fr(dbThreshold + dbKnee);
  s.kneeThreshold = toLinear(s.dbKneeThreshold);
  s.dbYKnee = toDb(kneeCurve(s.kneeThreshold, s.k, s.linearThreshold));
  // makeup gain
  s.postGain = fr(Math.pow(fr(1 / saturate(s, 1, s.k)), fr(0.6)));
}

// every 32 frames: how fast the gain moves, and where to
function envelope(s, attack, release) {
  if (!(Math.abs(s.detector) < Infinity)) s.detector = 1;
  const desired = fr(fr(Math.asin(s.detector)) / HALF_PI);
  s.desired = desired;
  const releasing = desired > s.gain;
  let diff = desired === 0 ? (releasing ? -1 : 1) : toDb(fr(s.gain / desired));
  if (releasing) {
    s.maxDiff = -1;
    if (!(Math.abs(diff) < Infinity)) diff = -1;
    const x = fr(0.25 * fr((diff < -12 ? -12 : diff > 0 ? 0 : diff) + 12));
    const x2 = fr(x * x), x3 = fr(x2 * x), x4 = fr(x2 * x2);
    const frames = fr(sampleRate * release);
    let y = fr(fr(frames * BASE_A) + fr(fr(frames * BASE_B) * x));
    y = fr(y + fr(fr(frames * BASE_C) * x2));
    y = fr(y + fr(fr(frames * BASE_D) * x3));
    y = fr(y + fr(fr(frames * BASE_E) * x4));
    s.rate = toLinear(fr(5 / y));
  } else {
    if (!(Math.abs(diff) < Infinity)) diff = 1;
    if (s.maxDiff === -1 || s.maxDiff < diff) s.maxDiff = diff;
    const eff = s.maxDiff > 0.5 ? s.maxDiff : 0.5;
    const attackFrames = fr((attack > fr(0.001) ? attack : fr(0.001)) * sampleRate);
    s.rate = fr(1 - fr(Math.pow(fr(0.25 / eff), fr(1 / attackFrames))));
  }
}
`;

export default defineModule({
  type: "compressor",
  title: "Compressor",
  description: "Turns loud parts down and makes up the level, as the browser's DynamicsCompressorNode does.",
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
    prelude,
    state: () => ({
      lineLeft: new Float32Array(1024),
      lineRight: new Float32Array(1024),
      frame: 0,
      // the static curve, made anew when threshold, knee or ratio move
      threshold: 1,
      knee: -1,
      ratio: -1,
      linearThreshold: 0,
      slope: 0,
      k: 0,
      dbKneeThreshold: 0,
      kneeThreshold: 0,
      dbYKnee: 0,
      postGain: 1,
      // the envelope
      detector: 0,
      gain: 1,
      maxDiff: -1,
      desired: 0,
      rate: 0,
    }),
    sample({ inputs, outputs, params, state: s }) {
      if ((s.frame & 31) === 0) {
        const threshold = fr(params.threshold);
        const knee = fr(params.knee);
        const ratio = fr(params.ratio);
        if (threshold !== s.threshold || knee !== s.knee || ratio !== s.ratio) curve(s, threshold, knee, ratio);
        envelope(s, fr(params.attack), fr(params.release));
      }

      const left = fr(inputs.left);
      const right = fr(inputs.right);
      const write = (s.frame + LOOKAHEAD) & 1023;
      s.lineLeft[write] = left;
      s.lineRight[write] = right;

      // one detector for both sides, ahead of the delayed sound
      let level = 0;
      if (level < Math.abs(left)) level = Math.abs(left);
      if (level < Math.abs(right)) level = Math.abs(right);
      const attenuation = level <= fr(0.0001) ? 1 : fr(saturate(s, level, s.k) / level);
      let detectorRate = 1;
      if (attenuation > s.detector) {
        const db = -toDb(attenuation);
        detectorRate = fr(toLinear(fr((db > 2 ? db : 2) / SAT_RELEASE_FRAMES)) - 1);
      }
      let detector = fr(s.detector + fr(fr(attenuation - s.detector) * detectorRate));
      detector = detector < 1 ? detector : 1;
      s.detector = Math.abs(detector) < Infinity ? detector : 1;

      if (s.rate < 1) s.gain = fr(s.gain + fr(fr(s.desired - s.gain) * s.rate));
      else {
        const gain = fr(s.gain * s.rate);
        s.gain = gain < 1 ? gain : 1;
      }
      const total = fr(s.postGain * fr(Math.sin(fr(HALF_PI * s.gain))));

      const read = s.frame & 1023;
      outputs.outLeft = s.lineLeft[read] * total;
      outputs.outRight = s.lineRight[read] * total;
      s.frame = (s.frame + 1) & 1048575;
    },
  }),
});

// The kernel is copied into the worklet as text, where \`fr\` is the prelude's.
declare const fr: (x: number) => number;
declare const HALF_PI: number, LOOKAHEAD: number, SAT_RELEASE_FRAMES: number;
declare function toDb(x: number): number;
declare function toLinear(db: number): number;
declare function saturate(s: unknown, x: number, k: number): number;
declare function curve(s: unknown, threshold: number, knee: number, ratio: number): void;
declare function envelope(s: unknown, attack: number, release: number): void;
