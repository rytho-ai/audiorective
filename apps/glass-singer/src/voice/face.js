// What the singing mouth does, for the picture: the articulators of a plan run without the sound.
//
// Part of the port of CHIMERA's method (see singer.js).
//
// MIT License
//
// Copyright (c) 2026 Jameson Hodge
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
// permit persons to whom the Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of
// the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
// THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

import { K, Singer } from "./singer.js";

/** Number of points of each moving outline, in the order they sit in a frame of `outlines`. */
const PARTS = [
  ["tongue", "tongue"],
  ["upperLip", "upperLip"],
  ["lowerLip", "lowerLip"],
  ["velum", "vel"],
  ["lowerTeeth", "lowerTeeth"],
  ["jawBone", "jawBone"],
];

/** Stations along the airway in `airway`, from just above the larynx to the lips; each has x, y (cm) and the area of the tube there (cm2). */
export const STATIONS = 40;
/** Writes the shape of the air in `tract` now: STATIONS times x, y, area. */
function shapeOfAir(tract, out, o) {
  const last = tract.gn - 1;
  const span = tract.gs[last] - tract.gs[0];
  let j = 0;
  for (let i = 0; i < STATIONS; i++) {
    const s = tract.gs[0] + (span * i) / (STATIONS - 1);
    while (j < last - 1 && tract.gs[j + 1] < s) j++;
    const u = Math.max(0, Math.min(1, (s - tract.gs[j]) / Math.max(1e-6, tract.gs[j + 1] - tract.gs[j])));
    out[o++] = tract.gmx[j] + (tract.gmx[j + 1] - tract.gmx[j]) * u;
    out[o++] = tract.gmy[j] + (tract.gmy[j + 1] - tract.gmy[j]) * u;
    out[o++] = tract.garea[j] + (tract.garea[j + 1] - tract.garea[j]) * u;
  }
}

/** A singer without the sound, for the picture while someone plays: move it with noteOn, vowel and noteOff, then `step(seconds)`. */
export class Mouth {
  constructor(body) {
    this.singer = new Singer(48000, body);
    this.singer.airway.tract.draw = true;
    this.singer.airway.have = false;
    this.left = 0;
    this.airway = new Float32Array(STATIONS * 3);
    this.now = {};
    this.step(64 / 48000);
  }
  step(seconds) {
    const dt = 64 / 48000,
      { singer } = this;
    for (this.left += Math.min(0.1, seconds); this.left >= dt; this.left -= dt) singer.articulate(dt);
    const x = singer.artic.x,
      tract = singer.airway.tract,
      g = singer.glottis,
      open = g.abduction - singer.baseAbduction > 0.1 || g.closure > 0.5 ? 1 : 0;
    const lip = tract.gd[tract.gn - 1];
    this.now.jaw = x[K.jaw];
    this.now.lipOpening = lip;
    this.now.lipWidth = tract.lipSpan;
    this.now.lipProtrusion = x[K.lipProt] * tract.k;
    this.now.tongueBodyX = tract.px(x[K.tbX]);
    this.now.tongueBodyY = tract.py(x[K.tbY]);
    this.now.tongueTipY = tract.py(x[K.ttY]);
    this.now.tongueCurl = x[K.ttCurl];
    this.now.pitch = singer.f0;
    this.now.voiced = singer.gate > 0.25 && !open ? 1 : 0;
    this.now.loudness = singer.gate * (this.now.voiced ? 0.3 + 0.7 * Math.sqrt(Math.min(1, lip)) : 0.15);
    shapeOfAir(tract, this.airway, 0);
    return this.now;
  }
}

/**
 * Curves at `rate` Hz from song time 0 to `plan.duration` (plus a second), for a plan from `planSong`.
 *
 * Everything is in centimetres in the head's midsagittal plane: the origin is the resting larynx, +x forward
 * (toward the lips), +y up.
 */
export function faceCurves(plan, { rate = 120 } = {}) {
  const singer = new Singer(48000, plan.body);
  singer.setScore({ ...plan, origin: 0 });
  const tract = singer.airway.tract;
  tract.draw = true;
  singer.airway.have = false;
  const n = Math.ceil((plan.duration + 1) * rate) + 1;
  const curve = () => new Float32Array(n);
  const names = [
    "jaw",
    "lipOpening",
    "lipWidth",
    "lipProtrusion",
    "tongueBodyX",
    "tongueBodyY",
    "tongueTipX",
    "tongueTipY",
    "tongueCurl",
    "velum",
    "larynx",
    "foldsOpen",
    "voiced",
    "breath",
    "pitch",
    "vibrato",
    "loudness",
  ];
  const curves = Object.fromEntries(names.map((k) => [k, curve()]));
  const dt = 64 / 48000;
  singer.airway.apply(singer.artic.x, dt);
  const layout = {};
  let stride = 0;
  for (const [name, field] of PARTS) {
    const points = tract[field].n;
    layout[name] = { offset: stride, points };
    stride += points * 2;
  }
  const outlines = new Float32Array(n * stride);
  const airway = new Float32Array(n * STATIONS * 3);
  const x = singer.artic.x;
  for (let f = 0; f < n; f++) {
    while (singer.clock < f / rate) singer.articulate(dt);
    const g = singer.glottis;
    const open = g.abduction - singer.baseAbduction > 0.1 || g.closure > 0.5 ? 1 : 0;
    const voiced = singer.gate > 0.25 && !open ? 1 : 0;
    const lip = tract.gd[tract.gn - 1];
    curves.jaw[f] = x[K.jaw];
    curves.lipOpening[f] = lip;
    curves.lipWidth[f] = tract.lipSpan;
    curves.lipProtrusion[f] = x[K.lipProt] * tract.k;
    curves.tongueBodyX[f] = tract.px(x[K.tbX]);
    curves.tongueBodyY[f] = tract.py(x[K.tbY]);
    curves.tongueTipX[f] = tract.px(x[K.ttX]);
    curves.tongueTipY[f] = tract.py(x[K.ttY]);
    curves.tongueCurl[f] = x[K.ttCurl];
    curves.velum[f] = Math.max(0, Math.min(1, x[K.velum] / 0.45));
    curves.larynx[f] = x[K.larynx] * tract.k;
    curves.foldsOpen[f] = open || singer.gate < 0.05 ? 1 : 0;
    curves.voiced[f] = voiced;
    curves.breath[f] = singer.gate;
    curves.pitch[f] = singer.f0;
    curves.vibrato[f] = g.vibratoDepth;
    // an estimate from the posture, not a measurement of the sound
    curves.loudness[f] = singer.gate * (voiced ? 0.3 + 0.7 * Math.sqrt(Math.min(1, lip)) : 0.15);
    shapeOfAir(tract, airway, f * STATIONS * 3);
    let o = f * stride;
    for (const [, field] of PARTS) {
      const p = tract[field];
      for (let i = 0; i < p.n; i++) {
        outlines[o++] = p.x[i];
        outlines[o++] = p.y[i];
      }
    }
  }
  const flat = (p) => {
    const out = new Float32Array(p.n * 2);
    for (let i = 0; i < p.n; i++) {
      out[i * 2] = p.x[i];
      out[i * 2 + 1] = p.y[i];
    }
    return out;
  };
  // what does not move: the hard palate, the back wall of the throat and the upper teeth
  const fixed = { palate: flat(tract.palate), pharynxWall: flat(tract.pharWall), upperTeeth: flat(tract.upperTeeth) };
  return { rate, frames: n, ...curves, airway, outlines, stride, layout, fixed };
}

/** The outline `part` ("tongue", "upperLip", "lowerLip", "velum", "lowerTeeth", "jawBone") at `seconds`, as [x0, y0, x1, y1, ...] cm. */
export function outlineAt(face, part, seconds) {
  const f = Math.max(0, Math.min(face.frames - 1, Math.round(seconds * face.rate)));
  const { offset, points } = face.layout[part];
  const from = f * face.stride + offset;
  return face.outlines.subarray(from, from + points * 2);
}
