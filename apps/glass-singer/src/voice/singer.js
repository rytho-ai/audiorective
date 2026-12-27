// The singing voice of Glass Singer: a simulated larynx and airway, sample by sample.
//
// A port to plain JavaScript of the method of CHIMERA (crates/chimera/src: sources/glottis.rs, airway/network.rs,
// airway/decimator.rs, anatomy/geom.rs, anatomy/human.rs, voice/human_airway.rs, voice/human_voice.rs,
// control/articulators.rs, control/score.rs, and the live-note part of phonetics/sing.rs).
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
//
// No imports: the same file runs in Node and, with `export ` stripped, in the worklet prelude.

const PI = Math.PI;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
// physics (CGS)
const RHO = 1.14e-3;
const C_SOUND = 35000;
const MU = 1.86e-4;
const NU = MU / RHO;
const RHO_C2 = RHO * C_SOUND * C_SOUND;
const CM_H2O = 980.665;
const RE_CRIT = 1800;
const WALL_SOFT = { mass: 1.5, resistance: 1600, stiffness: 3.0e5 };
const WALL_TRACHEA = { mass: 0.6, resistance: 1000, stiffness: 1.0e6 };
const WALL_NASAL = { mass: 1.0, resistance: 3000, stiffness: 1.0e6 };

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const TINY = 1e-30;
const tiny = (x) => (x < TINY && x > -TINY ? 0 : x);
export const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** Seeded noise (mulberry32). */
class Rng {
  constructor(seed) {
    this.s = seed >>> 0 || 1;
  }
  next() {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= (t + Math.imul(t ^ (t >>> 7), t | 61)) | 0;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  bipolar() {
    return this.next() * 2 - 1;
  }
  gauss() {
    return (this.next() + this.next() + this.next() + this.next() - 2) * 1.7320508;
  }
}

/** Slow 1/f-like drift. */
class Drift {
  constructor(controlRate, baseHz, seed) {
    this.y = new Float64Array(3);
    this.a = Float64Array.from([1, 3, 9], (m) => Math.exp((-TAU * baseHz * m) / controlRate));
    this.rng = new Rng(seed);
  }
  step() {
    let s = 0;
    for (let i = 0; i < 3; i++) {
      const a = this.a[i];
      this.y[i] = a * this.y[i] + Math.sqrt(1 - a * a) * this.rng.gauss();
      s += this.y[i] / (i + 1);
    }
    return s / 1.4;
  }
}

// ---------------------------------------------------------------- glottis (sources/glottis.rs)

function pulseShape(ph, oq, skew, sharp) {
  if (ph >= oq) return 0;
  const t = ph / oq;
  const s = clamp(skew, 0.3, 0.9);
  if (t < s) return 0.5 - 0.5 * Math.cos((PI * t) / s);
  const u = (t - s) / (1 - s);
  const soft = 0.5 + 0.5 * Math.cos(PI * u);
  const hard = Math.cos(0.5 * PI * u);
  return soft + (hard - soft) * sharp;
}

class Glottis {
  constructor(fs) {
    this.fs = fs;
    this.f0 = 110;
    this.amplitude = 0.16;
    this.abduction = 0;
    this.chink = 0.006;
    this.openQuotient = 0.62;
    this.openWithAbduction = 0;
    this.skew = 0.62;
    this.closureSharpness = 0.6;
    this.effort = 0.7;
    this.jitter = 0.004;
    this.shimmer = 0.03;
    this.vibratoDepth = 0;
    this.vibratoRate = 6;
    this.drift = 6;
    this.closure = 0;
    this.phase = 0;
    this.cycleAmp = 1;
    this.periodScale = 1;
    this.vibPhase = 0;
    this.rng = new Rng(777);
    this.driftGen = new Drift(fs / 32, 0.3, 4242);
    this.driftValue = 0;
    this.driftCounter = 0;
    this.pitchFactor = 1;
    this.voicing = 0;
    this.dpSm = 0;
    this.dpCoef = 1 - Math.exp((-TAU * 30) / fs);
    this.voiceCoef = 1 - Math.exp((-TAU * 25) / fs);
    this.f0Now = 110;
    this.threshold = 2.5 * CM_H2O;
    this.staticSm = 0;
    this.closureSm = 0;
    this.ampSm = 0;
    this.smCoef = 1 - Math.exp(-1 / (0.004 * fs));
  }

  /** One internal sample; `dp` is the transglottal pressure. Returns the glottal area (cm²). */
  next(dp) {
    this.dpSm += this.dpCoef * (dp - this.dpSm);
    if (--this.driftCounter <= 0) {
      this.driftCounter = 32;
      this.driftValue = this.driftGen.step();
      this.vibPhase += ((this.vibratoRate * 32) / this.fs) * (1 + 0.04 * this.driftValue);
      if (this.vibPhase > 1) this.vibPhase -= 1;
      const cents = this.vibratoDepth * Math.sin(TAU * this.vibPhase) + this.drift * this.driftValue;
      this.pitchFactor = Math.pow(2, cents / 1200);
    }
    const f0 = this.f0 * this.pitchFactor;
    this.f0Now = f0;
    const pressureGate = smoothstep(this.threshold * 0.8, this.threshold * 1.6, this.dpSm);
    const adductGate = 1 - smoothstep(0.08, 0.22, this.staticSm - this.chink);
    const target = pressureGate * adductGate * (1 - this.closureSm);
    this.voicing += this.voiceCoef * (target - this.voicing);
    this.phase += Math.min(f0 / this.fs / this.periodScale, 0.5);
    if (this.phase >= 1) {
      this.phase -= 1;
      this.periodScale = clamp(1 + this.jitter * this.rng.gauss(), 0.55, 1.8);
      this.cycleAmp = Math.max(0.12, 1 + this.shimmer * this.rng.gauss());
    }
    let oq = clamp(this.openQuotient - 0.18 * (this.effort - 0.5), 0.25, 0.98);
    oq = Math.min(0.98, oq + this.openWithAbduction * Math.max(0, this.staticSm - this.chink));
    const pulse = pulseShape(this.phase, oq, this.skew, this.closureSharpness);
    const sc = this.smCoef;
    this.ampSm += sc * (this.amplitude * (0.45 + 0.75 * this.effort) - this.ampSm);
    this.closureSm += sc * (this.closure - this.closureSm);
    this.staticSm += sc * (this.abduction + this.chink - this.staticSm);
    const vib = this.ampSm * this.cycleAmp * this.voicing * pulse;
    const statics = this.staticSm * (1 - 0.92 * this.closureSm);
    return Math.max(0, vib + statics);
  }

  flushTiny() {
    this.dpSm = tiny(this.dpSm);
    this.voicing = tiny(this.voicing);
    this.ampSm = tiny(this.ampSm);
    this.closureSm = tiny(this.closureSm);
    this.staticSm = tiny(this.staticSm);
  }
}

// ---------------------------------------------------------------- airway network (airway/network.rs)

const SERIES = 0;
const PORT = 1;
const CLOSED_AREA = 2e-4;
const MIN_NODE_AREA = 0.02;
const SQUEEZE_AREA = 0.12;

class NoiseSlot {
  constructor() {
    this.src = 0;
    this.fwd = 0;
    this.bwd = 0;
    this.gain = 0;
    this.hp = 0;
    this.lp1 = 0;
    this.lp2 = 0;
    this.lpCoef = 0;
    this.hpCoef = 0;
    this.level = 0;
  }
}

class Network {
  constructor(fs) {
    this.fs = fs;
    this.T = 1 / fs;
    this.tubes = [];
    this.nNodes = 0;
    this.bA = [];
    this.bB = [];
    this.bKind = [];
    this.portSpecs = [];
    this.radNodes = [];
    this.pendingFixed = [];
    this.noise = [new NoiseSlot(), new NoiseSlot(), new NoiseSlot()];
    this.noiseNext = [new NoiseSlot(), new NoiseSlot(), new NoiseSlot()];
    this.nNoise = 0;
    this.nNext = 0;
    this.rng = new Rng(12345);
    this.radPrevTotal = 0;
    this.settled = false;
  }

  addTube(spec) {
    const t = { n: spec.n, first: this.nNodes, base: this.bA.length, spec };
    this.tubes.push(t);
    this.nNodes += spec.n;
    for (let i = 0; i < spec.n - 1; i++) this.pushBranch(t.first + i, t.first + i + 1, SERIES, null);
    return t;
  }
  pushBranch(a, b, kind, spec) {
    this.bA.push(a);
    this.bB.push(b);
    this.bKind.push(kind);
    this.portSpecs.push(spec);
    return this.bA.length - 1;
  }
  connect(a, b) {
    return this.pushBranch(a, b, SERIES, null);
  }
  addPort(a, b, spec) {
    return this.pushBranch(a, b, PORT, spec);
  }
  addPressureNode() {
    const t = this.addTube({ n: 1, length: 1, area: 100 });
    this.pendingFixed.push(t.first);
    return t.first;
  }
  addRadiation(node) {
    this.radNodes.push(node);
  }

  finalize() {
    const n = this.nNodes;
    const b = this.bA.length;
    this.nBranches = b;
    const Z = (len) => new Float64Array(len);
    this.p = Z(n);
    this.area = Z(n);
    this.areaTarget = Z(n);
    this.areaStep = Z(n);
    this.amin = Z(n);
    this.aminTarget = Z(n);
    this.aminStep = Z(n);
    this.invLsum = Z(n);
    this.invAmin = Z(n);
    this.dx = Z(n);
    this.dxTarget = Z(n);
    this.dxStep = Z(n);
    this.vol = Z(n);
    this.invA = Z(n);
    this.halfL = Z(n);
    this.halfR = Z(n);
    this.sqrtA = Z(n);
    this.flowSum = Z(n);
    this.wallM = Z(n);
    this.wallR = Z(n);
    this.wallK = Z(n);
    this.wallPerim = Z(n);
    this.wallRad = Z(n);
    this.wallY = Z(n);
    this.wallV = Z(n);
    this.viscF = Z(n);
    this.spill = Z(n);
    this.volSrc1 = Z(n);
    this.volSrc2 = Z(n);
    this.isJunction = new Uint8Array(n);
    this.fixed = new Uint8Array(n);
    this.hasWall = new Uint8Array(n);
    this.nodeStatic = new Uint8Array(n);
    this.radOf = new Int32Array(n).fill(-1);
    this.nodeOff = new Uint8Array(n);
    this.branchOff = new Uint8Array(b);
    this.side = null;
    this.sideAsleep = false;
    for (const t of this.tubes) {
      const s = t.spec;
      const d = s.length / s.n;
      for (let i = 0; i < t.n; i++) {
        const k = t.first + i;
        const a = typeof s.area === "number" ? s.area : s.area[i];
        this.area[k] = this.areaTarget[k] = this.amin[k] = this.aminTarget[k] = a;
        this.dx[k] = this.dxTarget[k] = d;
        this.viscF[k] = s.viscous ?? 1;
        if (s.wall) {
          this.hasWall[k] = 1;
          this.wallM[k] = s.wall.mass;
          this.wallR[k] = s.wall.resistance;
          this.wallK[k] = s.wall.stiffness;
        }
        this.wallPerim[k] = (s.perimeter ?? 1) * 2 * Math.sqrt(PI);
        this.wallRad[k] = s.radiating ?? 0;
      }
    }
    for (const k of this.pendingFixed) this.fixed[k] = 1;
    this.u = Z(b);
    this.mom = Z(b);
    this.lPrev = Z(b);
    this.psrc = Z(b);
    this.portArea = Z(b);
    this.portAreaTarget = Z(b);
    this.portAreaStep = Z(b);
    this.portLen = Z(b);
    this.portKin = Z(b);
    this.portKex = Z(b);
    this.portSlit = Z(b);
    this.portExtraR = Z(b);
    this.branchArea = Z(b);
    this.heldArea = Z(b);
    this.heldL = Z(b);
    this.heldR = Z(b);
    this.heldKf = Z(b);
    this.heldKb = Z(b);
    this.portHalf = new Uint8Array(b);
    this.heldClosed = new Uint8Array(b);
    this.bA = Int32Array.from(this.bA);
    this.bB = Int32Array.from(this.bB);
    this.bKind = Uint8Array.from(this.bKind);
    const degree = new Int32Array(n);
    for (let j = 0; j < b; j++) {
      degree[this.bA[j]]++;
      degree[this.bB[j]]++;
    }
    this.nbrStart = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) {
      this.isJunction[k] = degree[k] >= 3 ? 1 : 0;
      this.nbrStart[k + 1] = this.nbrStart[k] + degree[k];
    }
    this.nbrList = new Int32Array(this.nbrStart[n]);
    const fill = Int32Array.from(this.nbrStart);
    for (let j = 0; j < b; j++) {
      this.nbrList[fill[this.bA[j]]++] = this.bB[j];
      this.nbrList[fill[this.bB[j]]++] = this.bA[j];
    }
    this.volLpCoef = 1 - Math.exp((-2 * PI * 60) / this.fs);
    for (let j = 0; j < b; j++) {
      const s = this.portSpecs[j];
      if (!s) continue;
      this.portArea[j] = this.portAreaTarget[j] = s.area;
      this.portLen[j] = s.length;
      this.portKin[j] = s.kIn ?? 0.4;
      this.portKex[j] = s.kOut ?? 1;
      this.portSlit[j] = s.slit ?? 0;
      this.portHalf[j] = s.half === false ? 0 : 1;
      this.portExtraR[j] = s.resistance ?? 0;
    }
    const nr = this.radNodes.length;
    this.radUl = Z(nr);
    this.radLPrev = Z(nr);
    this.radU = Z(nr);
    for (let r = 0; r < nr; r++) this.radOf[this.radNodes[r]] = r;
    for (let k = 0; k < n; k++) {
      this.vol[k] = Math.max(this.area[k], MIN_NODE_AREA) * this.dx[k];
      this.invA[k] = 1 / Math.max(this.area[k], 1e-6);
    }
    this.visc = Math.sqrt((RHO * MU * 2 * PI * 700) / 2);
  }

  setTubeTargets(t, areas, length, mins) {
    const d = length / t.n;
    for (let i = 0; i < t.n; i++) {
      const k = t.first + i;
      const a = Math.max(0, areas[i]);
      this.areaTarget[k] = a;
      this.aminTarget[k] = Math.max(0, Math.min(a, mins[i]));
      this.dxTarget[k] = d;
    }
  }

  snapToTargets() {
    this.settled = false;
    for (let k = 0; k < this.nNodes; k++) {
      this.area[k] = this.areaTarget[k];
      this.amin[k] = this.aminTarget[k];
      this.dx[k] = this.dxTarget[k];
      this.vol[k] = Math.max(this.area[k], MIN_NODE_AREA) * this.dx[k];
      this.invA[k] = 1 / Math.max(this.area[k], 1e-6);
      this.areaStep[k] = this.aminStep[k] = this.dxStep[k] = 0;
    }
    for (let j = 0; j < this.nBranches; j++)
      if (this.bKind[j] === PORT) {
        this.portArea[j] = this.portAreaTarget[j];
        this.portAreaStep[j] = 0;
      }
  }

  beginBlock(samples) {
    const inv = 1 / Math.max(1, samples);
    let maxP = 0;
    for (let k = 0; k < this.nNodes; k++) {
      const a = (this.areaStep[k] = (this.areaTarget[k] - this.area[k]) * inv);
      const m = (this.aminStep[k] = (this.aminTarget[k] - this.amin[k]) * inv);
      const d = (this.dxStep[k] = (this.dxTarget[k] - this.dx[k]) * inv);
      // a ramp of rounding dust counts as standing still, so the held values stay held
      if (a < 1e-12 && a > -1e-12 && m < 1e-12 && m > -1e-12 && d < 1e-12 && d > -1e-12) {
        this.nodeStatic[k] = 1;
        this.areaStep[k] = this.aminStep[k] = this.dxStep[k] = 0;
      } else this.nodeStatic[k] = 0;
      if (!this.fixed[k]) {
        const ap = Math.abs(this.p[k]);
        if (ap > maxP) maxP = ap;
      }
    }
    this.settled = false;
    if (this.side) this.restSide();
    if (maxP < 1e-9) {
      let maxU = 0;
      for (let j = 0; j < this.nBranches; j++) maxU = Math.max(maxU, Math.abs(this.u[j]));
      if (maxU < 1e-9) this.flushState();
    }
    for (let j = 0; j < this.nBranches; j++) if (this.bKind[j] === PORT) this.portAreaStep[j] = (this.portAreaTarget[j] - this.portArea[j]) * inv;
    this.flushTiny();
  }

  /**
   * A side branch behind a shut port (the nose while the velum is up) is left out once it has rung down to nothing:
   * about a third of the network. `side`: {port, nodes, branches, radiator}.
   */
  restSide() {
    const s = this.side;
    let quiet = this.portArea[s.port] < CLOSED_AREA && this.portAreaTarget[s.port] < CLOSED_AREA;
    if (quiet && !this.sideAsleep) {
      for (const k of s.nodes) if (Math.abs(this.p[k]) > 0.02) quiet = false;
      for (const j of s.branches) if (Math.abs(this.u[j]) > 1e-4) quiet = false;
      if (Math.abs(this.radUl[s.radiator]) > 1e-3) quiet = false;
    }
    if (quiet === this.sideAsleep) return;
    this.sideAsleep = quiet;
    for (const k of s.nodes) {
      this.nodeOff[k] = quiet ? 1 : 0;
      this.p[k] = this.wallV[k] = this.wallY[k] = this.volSrc1[k] = this.volSrc2[k] = 0;
    }
    for (const j of s.branches) {
      this.branchOff[j] = quiet ? 1 : 0;
      this.u[j] = this.mom[j] = this.lPrev[j] = 0;
    }
    this.radUl[s.radiator] = this.radU[s.radiator] = 0;
  }

  flushState() {
    for (let k = 0; k < this.nNodes; k++) {
      if (!this.fixed[k]) this.p[k] = 0;
      this.wallV[k] = 0;
      if (Math.abs(this.wallY[k]) < 1e-12) this.wallY[k] = 0;
    }
    this.u.fill(0);
    this.mom.fill(0);
    this.radUl.fill(0);
  }

  flushTiny() {
    for (let k = 0; k < this.nNodes; k++) {
      if (!this.fixed[k]) this.p[k] = tiny(this.p[k]);
      this.wallV[k] = tiny(this.wallV[k]);
      this.wallY[k] = tiny(this.wallY[k]);
      this.volSrc1[k] = tiny(this.volSrc1[k]);
      this.volSrc2[k] = tiny(this.volSrc2[k]);
    }
    for (let j = 0; j < this.nBranches; j++) {
      this.u[j] = tiny(this.u[j]);
      this.mom[j] = tiny(this.mom[j]);
    }
    for (let r = 0; r < this.radUl.length; r++) {
      this.radUl[r] = tiny(this.radUl[r]);
      this.radU[r] = tiny(this.radU[r]);
    }
    this.radPrevTotal = tiny(this.radPrevTotal);
    for (let i = 0; i < this.nNoise; i++) {
      const s = this.noise[i];
      s.hp = tiny(s.hp);
      s.lp1 = tiny(s.lp1);
      s.lp2 = tiny(s.lp2);
    }
  }

  /** Turbulence sources are rebuilt once a control block: `addNoise` then `commitNoise`; a pair that persists keeps its filter state. */
  addNoise(src, fwd, bwd, gain, lowpassHz, highpassHz) {
    const s = this.noiseNext[this.nNext++];
    let hp = 0;
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < this.nNoise; i++) {
      const o = this.noise[i];
      if (o.src === src && o.fwd === fwd) {
        hp = o.hp;
        lp1 = o.lp1;
        lp2 = o.lp2;
        break;
      }
    }
    s.src = src;
    s.fwd = fwd;
    s.bwd = bwd;
    s.gain = gain;
    s.hp = hp;
    s.lp1 = lp1;
    s.lp2 = lp2;
    s.lpCoef = 1 - Math.exp((-2 * PI * lowpassHz) / this.fs);
    s.hpCoef = Math.exp((-2 * PI * highpassHz) / this.fs);
    s.level = 0;
  }
  commitNoise() {
    const t = this.noise;
    this.noise = this.noiseNext;
    this.noiseNext = t;
    this.nNoise = this.nNext;
    this.nNext = 0;
  }

  computeNoise() {
    const scale = Math.sqrt(96000 / this.fs);
    const sat = 12000 * 12000 - RE_CRIT * RE_CRIT;
    for (let i = 0; i < this.nNoise; i++) {
      const s = this.noise[i];
      const a = this.branchArea[s.src];
      const u = this.u[s.src];
      let amp = 0;
      if (a > CLOSED_AREA) {
        const re = (Math.abs(u) * 2) / (NU * Math.sqrt(PI * a));
        if (re > RE_CRIT) {
          const x = re * re - RE_CRIT * RE_CRIT;
          amp = (s.gain * scale * x) / (1 + x / sat);
        }
      }
      const w = this.rng.bipolar() * 1.732;
      s.hp += (1 - s.hpCoef) * (w - s.hp);
      s.lp1 += s.lpCoef * (w - s.hp - s.lp1);
      s.lp2 += s.lpCoef * (s.lp1 - s.lp2);
      s.level = amp;
      if (amp === 0) continue;
      const v = amp * s.lp2;
      if (u >= 0) this.psrc[s.fwd] += v;
      else this.psrc[s.bwd] -= v;
    }
  }

  /** One internal sample. Returns the radiated pressure. */
  step() {
    const n = this.nNodes;
    const nb = this.nBranches;
    const T = this.T;
    const invT = this.fs;
    const visc = this.visc;
    const held = this.settled;
    this.settled = true;
    const area = this.area,
      amin = this.amin,
      dx = this.dx,
      spill = this.spill,
      vol = this.vol,
      invA = this.invA,
      invAmin = this.invAmin;
    const halfL = this.halfL,
      halfR = this.halfR,
      sqrtA = this.sqrtA,
      invLsum = this.invLsum,
      flowSum = this.flowSum,
      nodeStatic = this.nodeStatic;
    const nbrStart = this.nbrStart,
      nbrList = this.nbrList,
      aminTarget = this.aminTarget;
    spill.fill(0);
    // 1) geometry ramps and the air the moving walls displace
    for (let k = 0; k < n; k++) {
      if (held && nodeStatic[k]) {
        invLsum[k] = 0;
        flowSum[k] = 0;
        continue;
      }
      let a = area[k] + this.areaStep[k];
      if (a < 0) a = 0;
      area[k] = a;
      let am = amin[k] + this.aminStep[k];
      if (am < 0) am = 0;
      const amk = am > a ? a : am;
      amin[k] = amk;
      const d = (dx[k] += this.dxStep[k]);
      const ia = 1 / (a > 1e-6 ? a : 1e-6);
      invA[k] = ia;
      invAmin[k] = 1 / (amk > 1e-6 ? amk : 1e-6);
      const sa = Math.sqrt(a);
      sqrtA[k] = sa;
      halfL[k] = d * ia;
      halfR[k] = this.wallPerim[k] * d * sa * ia * ia * this.viscF[k];
      const v = (a > MIN_NODE_AREA ? a : MIN_NODE_AREA) * d;
      const raw = -(v - vol[k]) * invT;
      if (raw !== 0 && amk < SQUEEZE_AREA) {
        const tt = amk / SQUEEZE_AREA;
        const keep = tt * tt * (3 - 2 * tt);
        spill[k] += raw * keep;
        const sp = raw * (1 - keep);
        const s0 = nbrStart[k];
        const s1 = nbrStart[k + 1];
        let open = 0;
        for (let e = s0; e < s1; e++) {
          const m = nbrList[e];
          if (Math.min(area[m], amin[m]) >= SQUEEZE_AREA || aminTarget[m] >= SQUEEZE_AREA) open++;
        }
        if (open > 0) {
          const share = sp / open;
          for (let e = s0; e < s1; e++) {
            const m = nbrList[e];
            if (Math.min(area[m], amin[m]) >= SQUEEZE_AREA || aminTarget[m] >= SQUEEZE_AREA) spill[m] += share;
          }
        }
      } else spill[k] += raw;
      vol[k] = v;
      invLsum[k] = 0;
      flowSum[k] = 0;
    }
    const c1 = this.volLpCoef,
      s1a = this.volSrc1,
      s2a = this.volSrc2;
    for (let k = 0; k < n; k++) {
      const a = s1a[k] + c1 * (spill[k] - s1a[k]);
      s1a[k] = a;
      s2a[k] += c1 * (a - s2a[k]);
      flowSum[k] += s2a[k];
    }
    // 2) turbulence
    this.psrc.fill(0);
    if (this.nNoise > 0) this.computeNoise();
    // 3) branches
    const halfRho = 0.5 * RHO;
    const bA = this.bA,
      bB = this.bB,
      bKind = this.bKind,
      p = this.p,
      uArr = this.u,
      mom = this.mom,
      lPrev = this.lPrev,
      psrc = this.psrc;
    const branchArea = this.branchArea,
      isJ = this.isJunction;
    const heldArea = this.heldArea,
      heldL = this.heldL,
      heldR = this.heldR,
      heldKf = this.heldKf,
      heldKb = this.heldKb,
      heldClosed = this.heldClosed;
    const branchOff = this.branchOff,
      nodeOff = this.nodeOff;
    for (let j = 0; j < nb; j++) {
      if (branchOff[j]) continue;
      const a = bA[j];
      const b = bB[j];
      let l, r, kf, kb, aEff;
      if (bKind[j] === SERIES) {
        if (held && nodeStatic[a] && nodeStatic[b]) {
          aEff = heldArea[j];
          if (heldClosed[j]) {
            branchArea[j] = aEff;
            uArr[j] = 0;
            mom[j] = 0;
            continue;
          }
          l = heldL[j];
          r = heldR[j];
          kf = heldKf[j];
          kb = heldKb[j];
        } else {
          const ma = amin[a];
          const mb = amin[b];
          aEff = ma < mb ? ma : mb;
          heldArea[j] = aEff;
          if ((area[a] < area[b] ? area[a] : area[b]) < CLOSED_AREA || aEff < CLOSED_AREA) {
            heldClosed[j] = 1;
            uArr[j] = 0;
            mom[j] = 0;
            branchArea[j] = aEff;
            continue;
          }
          heldClosed[j] = 0;
          const ia = invA[a];
          const ib = invA[b];
          l = halfRho * (halfL[a] + halfL[b]);
          r = 0.5 * visc * (halfR[a] + halfR[b]);
          const ima = invAmin[a];
          const imb = invAmin[b];
          const ef = ima - ib;
          const eb = imb - ia;
          kf = ef > 0 ? halfRho * ef * ef : 0;
          kb = eb > 0 ? halfRho * eb * eb : 0;
          const cf = imb - ia;
          const cb = ima - ib;
          if (cf > 0) kf += 0.1 * halfRho * cf * cf;
          if (cb > 0) kb += 0.1 * halfRho * cb * cb;
          heldL[j] = l;
          heldR[j] = r;
          heldKf[j] = kf;
          heldKb[j] = kb;
        }
      } else {
        let ap = this.portArea[j] + this.portAreaStep[j];
        if (ap < 0) ap = 0;
        this.portArea[j] = ap;
        aEff = ap;
        if (ap < CLOSED_AREA) {
          uArr[j] = 0;
          mom[j] = 0;
          branchArea[j] = ap;
          continue;
        }
        const ip = 1 / ap;
        const len = this.portLen[j];
        l = RHO * len * ip;
        if (this.portHalf[j]) l += halfRho * (halfL[a] + halfL[b]);
        const w = this.portSlit[j];
        r = w > 0 ? 12 * MU * len * w * w * ip * ip * ip : visc * 2 * Math.sqrt(PI) * len * Math.sqrt(ap) * ip * ip;
        r += this.portExtraR[j];
        const exF = ip - invA[b];
        const exB = ip - invA[a];
        const kin = this.portKin[j] * halfRho * ip * ip;
        kf = kin + this.portKex[j] * halfRho * (exF > 0 ? exF * exF : 0);
        kb = kin + this.portKex[j] * halfRho * (exB > 0 ? exB * exB : 0);
      }
      branchArea[j] = aEff;
      // energy-safe momentum: closing conserves momentum, opening conserves flow
      const m0 = l < lPrev[j] ? l * uArr[j] : mom[j];
      const c = p[a] - p[b] + psrc[j] + m0 * invT;
      const bq = l * invT + r;
      let u;
      if (c >= 0) u = kf > 0 ? (2 * c) / (bq + Math.sqrt(bq * bq + 4 * kf * c)) : c / bq;
      else u = kb > 0 ? (2 * c) / (bq + Math.sqrt(bq * bq - 4 * kb * c)) : c / bq;
      uArr[j] = u;
      mom[j] = l * u;
      lPrev[j] = l;
      flowSum[a] -= u;
      flowSum[b] += u;
      if (isJ[a] | isJ[b]) {
        const il = 1 / l;
        invLsum[a] += il;
        invLsum[b] += il;
      }
    }
    // 4) yielding walls
    let radTotal = 0;
    const wallV = this.wallV,
      wallY = this.wallY;
    for (let k = 0; k < n; k++) {
      if (!this.hasWall[k] || nodeOff[k]) continue;
      const mi = this.wallM[k] * invT;
      const r = this.wallR[k];
      const v = ((mi - 0.5 * r) * wallV[k] + p[k] - this.wallK[k] * wallY[k]) / (mi + 0.5 * r);
      wallV[k] = v;
      wallY[k] += T * v;
      const sa = area[k] > MIN_NODE_AREA ? sqrtA[k] : Math.sqrt(MIN_NODE_AREA);
      const uw = this.wallPerim[k] * sa * dx[k] * v;
      flowSum[k] -= uw;
      radTotal += uw * this.wallRad[k];
    }
    // 5) nodes, with the radiation loads handled semi-implicitly
    const t2 = T * T;
    for (let k = 0; k < n; k++) {
      if (this.fixed[k] || nodeOff[k]) continue;
      const rr = this.radOf[k];
      if (area[k] < CLOSED_AREA || amin[k] < CLOSED_AREA) {
        if (rr >= 0) {
          p[k] *= 0.98;
          this.radUl[rr] *= 0.995;
          this.radU[rr] = this.radUl[rr];
          radTotal += this.radUl[rr];
        } else {
          let sum = 0;
          let cnt = 0;
          for (let e = nbrStart[k]; e < nbrStart[k + 1]; e++) {
            const m = nbrList[e];
            if (area[m] >= CLOSED_AREA && amin[m] >= CLOSED_AREA) {
              sum += p[m];
              cnt++;
            }
          }
          if (cnt > 0) p[k] += 0.02 * (sum / cnt - p[k]);
        }
        continue;
      }
      let c = vol[k] / RHO_C2;
      if (isJ[k]) {
        const cMin = (t2 * invLsum[k]) / 2.4;
        if (c < cMin) c = cMin;
      }
      if (rr < 0) p[k] += (T / c) * flowSum[k];
      else {
        const a = area[k] > 1e-4 ? area[k] : 1e-4;
        const lr = (8 * RHO) / (3 * PI * Math.sqrt(PI * a));
        const res = (128 * RHO * C_SOUND) / (9 * PI * PI * a);
        const pOld = p[k];
        const lp = this.radLPrev[rr];
        let ulPrev = this.radUl[rr];
        if (lp > 0 && lr > lp) ulPrev *= lp / lr;
        this.radLPrev[rr] = lr;
        const h = T / (2 * lr);
        const g = 0.5 / res;
        const pNew = (pOld * (c * invT - 0.5 * h - g) + flowSum[k] - ulPrev) / (c * invT + 0.5 * h + g);
        p[k] = pNew;
        const ul = ulPrev + h * (pOld + pNew);
        this.radUl[rr] = ul;
        const ur = 0.5 * (ulPrev + ul) + g * (pNew + pOld);
        this.radU[rr] = ur;
        radTotal += ur;
      }
    }
    const out = (radTotal - this.radPrevTotal) * invT;
    this.radPrevTotal = radTotal;
    return out;
  }
}

// ---------------------------------------------------------------- decimator (airway/decimator.rs)

function besselI0(x) {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 30; k++) {
    const q = x / (2 * k);
    term *= q * q;
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

class Decimator {
  constructor(factor) {
    this.factor = factor;
    const taps = factor === 1 ? 1 : factor * 24 + 1;
    const h = new Float64Array(taps);
    if (factor === 1) h[0] = 1;
    else {
      const cutoff = 0.46 / factor;
      const mid = (taps - 1) / 2;
      const i0b = besselI0(8.5);
      let sum = 0;
      for (let i = 0; i < taps; i++) {
        const x = i - mid;
        const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * PI * cutoff * x) / (PI * x);
        const r = (2 * i) / (taps - 1) - 1;
        h[i] = (sinc * besselI0(8.5 * Math.sqrt(Math.max(0, 1 - r * r)))) / i0b;
        sum += h[i];
      }
      for (let i = 0; i < taps; i++) h[i] /= sum;
    }
    this.h = h;
    this.buf = new Float64Array(taps * 2);
    this.pos = 0;
    this.count = 0;
    this.value = 0;
  }
  push(x) {
    const n = this.h.length;
    this.buf[this.pos] = x;
    this.buf[this.pos + n] = x;
    this.pos = this.pos + 1 === n ? 0 : this.pos + 1;
    if (++this.count < this.factor) return false;
    this.count = 0;
    const start = this.pos;
    let acc = 0;
    for (let i = 0; i < n; i++) acc += this.h[n - 1 - i] * this.buf[start + i];
    this.value = acc;
    return true;
  }
}

// ---------------------------------------------------------------- articulators (control/articulators.rs)

/** Articulators, then the source channels a gesture may drive. A gesture's `to` is [key index, value, key index, value, ...]. */
export const KEYS = [
  "jaw",
  "tbX",
  "tbY",
  "ttX",
  "ttY",
  "ttCurl",
  "root",
  "lipAp",
  "lipProt",
  "lipWidth",
  "labiodental",
  "velum",
  "larynx",
  "epilarynx",
  "ventricular",
  "lateral",
  "dorsum",
  "abduction",
  "closure",
  "breath",
  "f0",
  "vibrato",
];
export const K = Object.fromEntries(KEYS.map((n, i) => [n, i]));
const N_ARTIC = 17;
const N_CONTROL = 22;
const JAW = 0,
  TBX = 1,
  TBY = 2,
  TTX = 3,
  TTY = 4,
  TTCURL = 5,
  ROOT = 6,
  LIPAP = 7,
  LIPPROT = 8,
  LIPWIDTH = 9,
  LABIO = 10,
  VELUM = 11,
  LARYNX = 12,
  EPILARYNX = 13,
  VENTRICULAR = 14,
  LATERAL = 15,
  DORSUM = 16;
const ABDUCTION = 17,
  CLOSURE = 18,
  BREATH = 19,
  F0 = 20,
  VIBRATO = 21;
const A_MIN = [-0.1, 1.0, 4.8, 3.5, 5.0, 0, -1, -0.4, -0.2, 0, 0, -0.25, -1.6, 0, 0, 0, 0];
const A_MAX = [2.6, 4.8, 9.2, 8.0, 10.8, 1, 1, 2.4, 1.5, 1, 1, 1.4, 1.6, 1, 1, 1, 1];
const A_HZ = [10, 12, 12, 13, 13, 9, 9, 11, 11, 11, 10, 12, 8, 6, 6, 10, 9];
const NEUTRAL = [0.6, 2.9, 6.85, 6.45, 7.3, 0, 0, 0.7, 0.2, 0.5, 0, -0.15, 0, 0, 0, 0, 0];

class Articulators {
  constructor() {
    this.x = Float64Array.from(NEUTRAL);
    this.v = new Float64Array(N_ARTIC);
    this.target = Float64Array.from(NEUTRAL);
    this.omega = Float64Array.from(A_HZ, (h) => 2 * PI * h);
    this.restTip();
    this.x[TTX] = this.target[TTX];
    this.x[TTY] = this.target[TTY];
  }
  /** The tongue tip rests behind the lower incisors, carried by the jaw and dragged by the tongue body. */
  restTip() {
    const x = this.x;
    const ang = -x[JAW] / 9.84;
    const dx = 6.45 + 2.5;
    const dy = 7.35 - 10.5;
    this.target[TTX] = -2.5 + dx * Math.cos(ang) - dy * Math.sin(ang) + 0.3 * (x[TBX] - NEUTRAL[TBX]);
    this.target[TTY] = 10.5 + dx * Math.sin(ang) + dy * Math.cos(ang) + 0.35 * (x[TBY] - NEUTRAL[TBY]);
  }
  step(dt, blend, baseWeight) {
    this.restTip();
    const x = this.x;
    for (let i = 0; i < N_ARTIC; i++) {
      let tgt = this.target[i];
      let sp = 1;
      if (blend) {
        const w = blend.weight[i];
        if (w > 0) {
          if (i === VELUM) tgt += Math.min(1, w / 2) * (blend.value[i] - tgt);
          else tgt = (tgt * baseWeight + blend.value[i] * w) / (baseWeight + w);
          sp *= blend.speed[i];
        }
      }
      if (tgt < A_MIN[i]) tgt = A_MIN[i];
      else if (tgt > A_MAX[i]) tgt = A_MAX[i];
      const w = this.omega[i] * sp;
      const acc = w * w * (tgt - x[i]) - 2 * w * this.v[i];
      this.v[i] += acc * dt;
      let nx = x[i] + this.v[i] * dt;
      if (tgt === 0) nx = tiny(nx);
      this.v[i] = tiny(this.v[i]);
      x[i] = nx;
    }
  }
}

// ---------------------------------------------------------------- gestural score (control/score.rs)

function activation(g, t) {
  if (t <= g.t0 - g.rampIn || t >= g.t1 + g.rampOut) return 0;
  if (t < g.t0) return 0.5 - 0.5 * Math.cos((PI * (t - (g.t0 - g.rampIn))) / Math.max(1e-6, g.rampIn));
  if (t > g.t1) return 0.5 + 0.5 * Math.cos((PI * (t - g.t1)) / Math.max(1e-6, g.rampOut));
  return 1;
}

class Score {
  constructor() {
    this.g = [];
    this.value = new Float64Array(N_CONTROL);
    this.weight = new Float64Array(N_CONTROL);
    this.speed = new Float64Array(N_CONTROL);
  }
  /** `g`: {t0, t1, rampIn, rampOut, strength, speed?, hold?, tag?, to} */
  add(g, shift = 0) {
    this.g.push({
      t0: g.t0 + shift,
      t1: g.t1 + shift,
      rampIn: g.rampIn,
      rampOut: g.rampOut,
      strength: g.strength,
      speed: g.speed ?? 0,
      hold: g.hold ?? 0,
      tag: g.tag ?? 0,
      to: g.to,
    });
  }
  release(tag, t) {
    let n = 0;
    for (let i = 0; i < this.g.length; i++) {
      const g = this.g[i];
      if (g.tag === tag && t <= g.t0 - g.rampIn) continue;
      this.g[n++] = g;
      if (g.tag !== tag || g.t1 <= t) continue;
      if (t < g.t0) {
        const u = Math.acos(clamp(2 * activation(g, t) - 1, -1, 1)) / PI;
        g.t1 = t - u * Math.max(1e-6, g.rampOut);
        g.t0 = g.t1;
      } else g.t1 = t;
    }
    this.g.length = n;
  }
  prune(t) {
    let n = 0;
    for (let i = 0; i < this.g.length; i++) {
      const g = this.g[i];
      if (g.t1 + g.rampOut + g.hold > t) this.g[n++] = g;
    }
    this.g.length = n;
  }
  blendAll(t) {
    const value = this.value,
      weight = this.weight,
      speed = this.speed;
    value.fill(0);
    weight.fill(0);
    speed.fill(1);
    for (let j = 0; j < this.g.length; j++) {
      const g = this.g[j];
      const inSpeed = g.speed !== 0 && t >= g.t0 - g.rampIn && t <= g.t1 + g.rampOut + g.hold;
      const act = activation(g, t);
      if (act <= 0 && !inSpeed) continue;
      const w = act * g.strength;
      const to = g.to;
      for (let i = 0; i < to.length; i += 2) {
        const k = to[i];
        if (inSpeed && g.speed > speed[k]) speed[k] = g.speed;
        if (act <= 0) continue;
        weight[k] += w;
        value[k] += w * to[i + 1];
      }
    }
    for (let i = 0; i < N_CONTROL; i++) if (weight[i] > 0) value[i] /= weight[i];
  }
}

// ---------------------------------------------------------------- vocal tract geometry (anatomy/geom.rs, human.rs)

export const BODIES = {
  man: { scale: 1, pharynx: 1, tongueRadius: 2.25, lipWidth: 4.6, foldLength: 1, openPhase: 0 },
  woman: { scale: 0.9, pharynx: 0.88, tongueRadius: 2.2, lipWidth: 4.4, foldLength: 0.67, openPhase: 0.13 },
};

class Poly {
  constructor(cap = 160) {
    this.x = new Float64Array(cap);
    this.y = new Float64Array(cap);
    this.n = 0;
  }
  clear() {
    this.n = 0;
    return this;
  }
  push(x, y) {
    this.x[this.n] = x;
    this.y[this.n++] = y;
    return this;
  }
  append(o, from = 0, to = o.n) {
    for (let i = from; i < to; i++) this.push(o.x[i], o.y[i]);
    return this;
  }
}

function bezier3(out, x0, y0, x1, y1, x2, y2, x3, y3, count) {
  out.n = 0;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const u = 1 - t;
    const a = u * u * u,
      b = 3 * u * u * t,
      c = 3 * u * t * t,
      d = t * t * t;
    out.push(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
  }
}
function bezier2(out, x0, y0, x1, y1, x2, y2, count) {
  out.n = 0;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const u = 1 - t;
    out.push(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2);
  }
}
function catmullRom(pts, per) {
  const out = new Poly(pts.length * per + 1);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)],
      p1 = pts[i],
      p2 = pts[i + 1],
      p3 = pts[Math.min(i + 2, pts.length - 1)];
    for (let k = 0; k < per; k++) {
      const t = k / per,
        t2 = t * t,
        t3 = t2 * t;
      const at = (j) =>
        0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3);
      out.push(at(0), at(1));
    }
  }
  out.push(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  return out;
}

/** The ray parameter where it crosses segment a–b, or NaN. */
function crossingT(ox, oy, dx, dy, ax, ay, bx, by) {
  const sa = dx * (ay - oy) - dy * (ax - ox) >= 0;
  const sb = dx * (by - oy) - dy * (bx - ox) >= 0;
  if (sa === sb) return NaN;
  const ex = bx - ax,
    ey = by - ay;
  const den = dx * ey - dy * ex;
  if (den < 1e-15 && den > -1e-15) return NaN;
  return ((ax - ox) * ey - (ay - oy) * ex) / den;
}

/** Signed distance to a closed outline, negative inside. */
function signedGap(pl, px, py) {
  let best = Infinity;
  let inside = false;
  const xs = pl.x,
    ys = pl.y;
  for (let i = 0; i < pl.n - 1; i++) {
    const ax = xs[i],
      ay = ys[i],
      bx = xs[i + 1],
      by = ys[i + 1];
    const ex = bx - ax,
      ey = by - ay;
    const l2 = ex * ex + ey * ey;
    let t = l2 > 1e-12 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - ax - ex * t,
      dy = py - ay - ey * t;
    const d2 = dx * dx + dy * dy;
    if (d2 < best) best = d2;
    if (ay > py !== by > py && px < ax + ((py - ay) * ex) / ey) inside = !inside;
  }
  const d = Math.sqrt(best);
  return inside ? -d : d;
}

const LAB_HANDOVER = 0.5;
const LAB_GAP = 0.3;
const LAB_FRONT_OPENS = 0.7;
const LAB_FRONT_RAMP = 0.1;
const ARC_POINTS = 32;
const MAX_GRID = 64;

/** The midsagittal head: glottis at (0, 0), x forward, y up, centimetres. */
class Tract {
  constructor(body) {
    this.body = body;
    this.k = body.scale;
    const P = (x, y) => [this.px(x), this.py(y)];
    this.pharWall = catmullRom(
      [P(-1, -1.5), P(-1.1, 1.5), P(-1.2, 3.6), P(-1.3, 5.6), P(-1.38, 7.5), P(-1.33, 8.9), P(-1.05, 10.1), P(-0.45, 10.9), P(0.4, 11.3)],
      4,
    );
    this.palate = catmullRom(
      [
        P(1, 9.6),
        P(1.8, 9.92),
        P(2.7, 10.18),
        P(3.6, 10.3),
        P(4.4, 10.25),
        P(5.1, 10.05),
        P(5.7, 9.72),
        P(6.15, 9.36),
        P(6.5, 9.05),
        P(6.78, 8.7),
        P(6.98, 8.3),
        P(7.12, 7.95),
      ],
      3,
    );
    this.pns = P(1, 9.75);
    this.condyle = P(-2.5, 10.5);
    this.polarC = P(2.6, 6.95);
    this.polarC2 = P(5, 6.85);
    this.vel = new Poly();
    this.velOral = new Poly();
    this.velNasal = new Poly();
    this.outer = new Poly();
    this.inner = new Poly();
    this.upperLipIn = new Poly();
    this.lowerLipIn = new Poly();
    this.lipOut = new Poly();
    this.root = new Poly();
    this.arcPts = new Poly();
    this.blade = new Poly();
    this.under = new Poly();
    this.back = new Poly();
    this.roof = new Poly();
    this.tipPts = new Poly();
    this.outline = new Poly();
    this.floor = new Poly();
    this.lowerTeeth = new Poly();
    this.tongue = new Poly();
    this.upperLip = new Poly();
    this.lowerLip = new Poly();
    this.jawBone = new Poly();
    this.upperTeeth = new Poly();
    for (const [x, y] of [P(6.15, 9.36), P(6.78, 8.7), P(7.12, 7.95), P(7.38, 8.7), P(7.4, 9.3)]) this.upperTeeth.push(x, y);
    this.cum = new Float64Array(160);
    this.tmp = new Float64Array(64);
    this.crossT = new Float64Array(64);
    this.crossExit = new Uint8Array(64);
    const G = () => new Float64Array(MAX_GRID);
    this.gix = G();
    this.giy = G();
    this.gox = G();
    this.goy = G();
    this.gmx = G();
    this.gmy = G();
    this.gd = G();
    this.garea = G();
    this.gs = G();
    this.greg = new Uint8Array(MAX_GRID);
    this.gn = 0;
    this.contactTip = 1;
    this.contactBody = 1;
    this.tipNx = 0;
    this.tipNy = -1;
    this.bodyNx = 0;
    this.bodyNy = -1;
    this.draw = false;
  }
  px(x) {
    return (x > 0.5 ? 0.5 + (x - 0.5) * 0.86 : x) * this.k;
  }
  py(y) {
    return (y < 7 ? 7 - (7 - y) * this.body.pharynx : y) * this.k;
  }

  /** The nearest point of the roof polyline: sets pS (arc length), pDist, pSigned, pSeg. */
  project(px, py) {
    const pl = this.roof,
      cum = this.cum;
    let best = Infinity,
      bs = 0,
      sign = 1,
      seg = 0;
    for (let i = 0; i < pl.n - 1; i++) {
      const ax = pl.x[i],
        ay = pl.y[i];
      const ex = pl.x[i + 1] - ax,
        ey = pl.y[i + 1] - ay;
      const l2 = ex * ex + ey * ey;
      if (l2 < 1e-12) continue;
      let t = ((px - ax) * ex + (py - ay) * ey) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = px - ax - ex * t,
        dy = py - ay - ey * t;
      const d = dx * dx + dy * dy;
      if (d < best) {
        best = d;
        bs = cum[i] + t * Math.sqrt(l2);
        sign = ex * (py - ay) - ey * (px - ax) < 0 ? 1 : -1;
        seg = i;
      }
    }
    this.pS = bs;
    this.pDist = Math.sqrt(best);
    this.pSigned = sign * this.pDist;
    this.pSeg = seg;
  }

  /** Signed closest approach of tissue points to the roof; sets caD, caNx, caNy. */
  closestApproach(pts) {
    let d = Infinity,
      seg = 0;
    for (let i = 0; i < pts.n; i++) {
      this.project(pts.x[i], pts.y[i]);
      if (this.pSigned < d) {
        d = this.pSigned;
        seg = this.pSeg;
      }
    }
    const r = this.roof;
    const ex = r.x[seg + 1] - r.x[seg],
      ey = r.y[seg + 1] - r.y[seg];
    const l = Math.hypot(ex, ey) || 1;
    this.caD = d;
    this.caNx = ey / l;
    this.caNy = -ex / l;
  }

  /** A fan ray's inner surface: the gap begins where the ray leaves the tongue; tissue it passes through is taken out. */
  fanInner(ox, oy, dx, dy, tOut) {
    const k = this.k,
      inner = this.inner,
      ct = this.crossT,
      ce = this.crossExit;
    let n = 0;
    for (let i = 0; i < inner.n - 1; i++) {
      const t = crossingT(ox, oy, dx, dy, inner.x[i], inner.y[i], inner.x[i + 1], inner.y[i + 1]);
      if (t >= 0 && t <= tOut + 1.5 * k && n < 64) {
        ct[n] = t;
        ce[n] = dx * (inner.y[i + 1] - inner.y[i]) - dy * (inner.x[i + 1] - inner.x[i]) < 0 ? 1 : 0;
        n++;
      }
    }
    for (let i = 1; i < n; i++) {
      const t = ct[i],
        e = ce[i];
      let j = i - 1;
      while (j >= 0 && ct[j] > t) {
        ct[j + 1] = ct[j];
        ce[j + 1] = ce[j];
        j--;
      }
      ct[j + 1] = t;
      ce[j + 1] = e;
    }
    let tIn,
      i = 0;
    if (n > 0 && ce[0]) {
      tIn = ct[0];
      i = 1;
    } else {
      let tb = 2.5 * k;
      for (let s = 0; s < inner.n - 1; s++) {
        const t = crossingT(ox, oy, -dx, -dy, inner.x[s], inner.y[s], inner.x[s + 1], inner.y[s + 1]);
        if (t >= 0 && t < tb) tb = t;
      }
      tIn = -tb;
    }
    let tissue = 0;
    while (i < n && ct[i] < tOut) {
      if (ce[i]) {
        i++;
        continue;
      }
      const bb = i + 1 < n ? ct[i + 1] : tOut + 1.5 * k;
      tissue += Math.min(bb, tOut) - ct[i];
      i += 2;
    }
    return tIn + tissue;
  }

  /** Walk from (ox, oy): the last inner crossing before the first outer one. Sets mix/miy/mox/moy/md. */
  measure(ox, oy, dx, dy, maxLen, fan) {
    const k = this.k,
      outer = this.outer,
      inner = this.inner;
    let tOut = Infinity;
    for (let i = 0; i < outer.n - 1; i++) {
      const t = crossingT(ox, oy, dx, dy, outer.x[i], outer.y[i], outer.x[i + 1], outer.y[i + 1]);
      if (t >= 0 && t <= maxLen && t < tOut) tOut = t;
    }
    if (tOut === Infinity) return false;
    let tIn;
    if (fan) tIn = this.fanInner(ox, oy, dx, dy, tOut);
    else {
      tIn = -Infinity;
      const lim = tOut + 1.5 * k;
      for (let i = 0; i < inner.n - 1; i++) {
        const t = crossingT(ox, oy, dx, dy, inner.x[i], inner.y[i], inner.x[i + 1], inner.y[i + 1]);
        if (t >= 0 && t > tIn && t < lim) tIn = t;
      }
      if (tIn === -Infinity) tIn = Math.max(0, tOut - 3.5 * k);
    }
    this.md = Math.max(0, tOut - tIn);
    const ti = Math.min(tIn, tOut);
    this.mix = ox + dx * ti;
    this.miy = oy + dy * ti;
    this.mox = ox + dx * tOut;
    this.moy = oy + dy * tOut;
    return true;
  }

  sample(region) {
    const i = this.gn++;
    this.gix[i] = this.mix;
    this.giy[i] = this.miy;
    this.gox[i] = this.mox;
    this.goy[i] = this.moy;
    this.gmx[i] = this.mix + (this.mox - this.mix) * 0.5;
    this.gmy[i] = this.miy + (this.moy - this.miy) * 0.5;
    this.gd[i] = this.md;
    this.greg[i] = region;
  }

  /** Geometry of an articulation `a` (Float64Array in KEYS order). */
  compute(a) {
    const k = this.k,
      body = this.body,
      palate = this.palate;
    const condX = this.condyle[0],
      condY = this.condyle[1];
    const lar = a[LARYNX] * k;
    const glottisY = this.py(0) + lar;
    // jaw: rotation about the condyle
    const jawR = Math.hypot(condX - this.px(6.95), condY - this.py(7.75));
    const phi = (-clamp(a[JAW], -0.2, 3) * k) / jawR;
    const sinP = Math.sin(phi),
      cosP = Math.cos(phi);
    const jx = (x, y) => condX + (this.px(x) - condX) * cosP - (this.py(y) - condY) * sinP;
    const jy = (x, y) => condY + (this.px(x) - condX) * sinP + (this.py(y) - condY) * cosP;
    // velum flap from the hard palate's end
    const vOpen = clamp(a[VELUM] / 1.2, 0, 1);
    const vAng = (194 + 46 * vOpen) * DEG;
    const vLen = 2.8 * k;
    const vel = this.vel.clear(),
      velOral = this.velOral.clear(),
      velNasal = this.velNasal.clear();
    const nx = -Math.sin(vAng),
      ny = Math.cos(vAng);
    for (let i = 0; i <= 10; i++) {
      const s = i / 10;
      const sag = Math.sin(s * PI) * k * (0.3 * vOpen - 0.12);
      const cx = this.pns[0] + vLen * s * Math.cos(vAng);
      const cy = this.pns[1] + vLen * s * Math.sin(vAng) - sag;
      const th = (0.48 - 0.2 * s) * k;
      velOral.push(cx + nx * th, cy + ny * th);
      velNasal.push(cx - nx * th, cy - ny * th);
      vel.push(cx, cy);
    }
    for (let i = 0; i < velOral.n; i++) {
      const u = i / 10 / 0.35;
      if (u < 1) {
        const w = (1 - u) * (1 - u);
        velOral.x[i] += (palate.x[0] - velOral.x[i]) * w;
        velOral.y[i] += (palate.y[0] - velOral.y[i]) * w;
      }
    }
    // outer wall: pharynx, velum, palate, incisors, upper lip
    const outer = this.outer.clear(),
      phar = this.pharWall;
    const uvY = velOral.y[velOral.n - 1] - 0.3 * k;
    for (let i = 0; i < phar.n; i++) {
      if (phar.y[i] < uvY) {
        outer.push(phar.x[i], phar.y[i]);
        continue;
      }
      if (i > 0) {
        const ax = phar.x[i - 1],
          ay = phar.y[i - 1];
        const t = clamp((uvY - ay) / Math.max(1e-9, phar.y[i] - ay), 0, 1);
        outer.push(ax + (phar.x[i] - ax) * t, ay + (phar.y[i] - ay) * t);
      }
      break;
    }
    const roofStart = outer.n;
    for (let i = velOral.n - 1; i >= 0; i--) outer.push(velOral.x[i], velOral.y[i]);
    outer.append(palate, 1);
    const roofEnd = outer.n - 1;
    const prot = clamp(a[LIPPROT], -0.2, 1.6) * k;
    const spread = clamp(a[LIPWIDTH], 0, 1);
    const yMid = (7.85 - 0.3 * a[JAW]) * k;
    const lab = clamp(a[LABIO], 0, 1);
    const ap = a[LIPAP] * k;
    const lipFrontX = this.px(8.15 + 0.12 * (1 - spread)) + prot * 0.95;
    let ulX = lipFrontX - 0.15 * k,
      ulY = yMid + ap * 0.35 + lab * 0.35 * k;
    let llX = lipFrontX - 0.25 * k,
      llY = yMid - ap * 0.65;
    const incX = palate.x[palate.n - 1],
      incY = palate.y[palate.n - 1];
    if (lab > 0) {
      llX += (incX + 0.05 * k - llX) * lab;
      llY += (incY - Math.max(ap, -0.1) - llY) * lab;
      ulX += (incX + 0.55 * k - ulX) * lab * 0.7;
      ulY += (incY + 0.45 * k - ulY) * lab * 0.7;
    }
    const ubx = this.px(7.32),
      uby = this.py(8.35);
    bezier3(this.upperLipIn, ubx, uby, ubx + 0.3 * k + prot * 0.4, uby + 0.05 * k, ulX - 0.35 * k, ulY + 0.12 * k, ulX, ulY, 7);
    outer.append(this.upperLipIn);
    // tongue
    const r = body.tongueRadius * k;
    let bx = this.px(a[TBX]),
      by = this.py(a[TBY]);
    const b0x = this.px(NEUTRAL[TBX]),
      b0y = this.py(NEUTRAL[TBY]);
    const vallX = this.px(0.75) + 0.45 * (bx - b0x) + a[ROOT] * k,
      vallY = this.py(3.3) + 0.3 * (by - b0y) + 0.55 * lar;
    const epiBX = this.px(0.3),
      epiBY = this.py(2.4) + lar;
    const epiTX = this.px(0) + 0.35 * (vallX - 0.75 * k),
      epiTY = this.py(4.5) + lar * 0.8 + 0.15 * (by - b0y);
    const thB = 200 * DEG;
    const pbx = bx + r * Math.cos(thB),
      pby = by + r * Math.sin(thB);
    const tbx = Math.sin(thB),
      tby = -Math.cos(thB);
    const hr = Math.hypot(vallX - pbx, vallY - pby) / 3;
    bezier3(this.root, vallX, vallY, vallX + 0.08 * k, vallY + hr, pbx - tbx * hr, pby - tby * hr, pbx, pby, 9);
    let tipX = this.px(a[TTX]),
      tipY = this.py(a[TTY]);
    const dT = Math.hypot(tipX - bx, tipY - by);
    if (dT < r * 1.05) {
      const l = dT || 1;
      tipX = bx + ((tipX - bx) / l) * r * 1.05;
      tipY = by + ((tipY - by) / l) * r * 1.05;
    }
    const dd = Math.hypot(tipX - bx, tipY - by);
    let thF = dd <= r * 1.0001 ? Math.atan2(tipY - by, tipX - bx) : Math.atan2(tipY - by, tipX - bx) + Math.acos(r / dd);
    while (thF > thB) thF -= 2 * PI;
    while (thF < thB - 2 * PI) thF += 2 * PI;
    const arcPts = this.arcPts.clear();
    for (let i = 0; i < ARC_POINTS; i++) {
      const g = thB + ((thF - thB) * i) / (ARC_POINTS - 1);
      arcPts.push(bx + r * Math.cos(g), by + r * Math.sin(g));
    }
    const pfx = arcPts.x[ARC_POINTS - 1],
      pfy = arcPts.y[ARC_POINTS - 1];
    const bl = Math.hypot(pfx - tipX, pfy - tipY);
    const curl = clamp(a[TTCURL], 0, 1);
    const ctrlX = pfx + Math.sin(thF) * bl * 0.5,
      ctrlY = pfy - Math.cos(thF) * bl * 0.5 + (0.18 + 0.5 * curl) * k;
    const blade = this.blade;
    bezier2(blade, pfx, pfy, ctrlX, ctrlY, tipX, tipY, 7);
    if (a[DORSUM] > 0) {
      const x0 = bx,
        x1 = tipX,
        depth = a[DORSUM];
      const dip = (pl, from, to) => {
        for (let i = from; i < to; i++) {
          const u = (pl.x[i] - x0) / Math.max(1e-6, x1 - x0);
          if (u <= 0 || u >= 1) continue;
          const w = Math.sin(PI * Math.pow(u, 0.8));
          pl.y[i] += -depth * 0.9 * k * w * w;
        }
      };
      dip(arcPts, 0, arcPts.n);
      dip(blade, 1, blade.n - 1);
    }
    const frenX = jx(5.7, 6.15),
      frenY = jy(5.7, 6.15);
    bezier2(this.under, tipX, tipY, tipX - 0.3 * k - curl * 0.4 * k, tipY - 0.6 * k, frenX, frenY, 6);
    const floor = this.floor.clear().push(frenX, frenY).push(jx(6.2, 6.25), jy(6.2, 6.25)).push(jx(6.45, 6.55), jy(6.45, 6.55));
    const lowerTeeth = this.lowerTeeth
      .clear()
      .push(jx(6.45, 6.55), jy(6.45, 6.55))
      .push(jx(6.72, 7.15), jy(6.72, 7.15))
      .push(jx(6.95, 7.75), jy(6.95, 7.75))
      .push(jx(7.12, 7.45), jy(7.12, 7.45));
    const llbx = jx(7.12, 7.45),
      llby = jy(7.12, 7.45);
    bezier3(this.lowerLipIn, llbx, llby, llbx + 0.25 * k + prot * 0.3, llby - 0.05 * k, llX - 0.3 * k, llY - 0.12 * k, llX, llY, 7);
    // acoustic inner wall
    const inner = this.inner.clear().push(epiBX, epiBY).push(epiTX, epiTY);
    const yRoot = epiTY + 0.05 * k;
    const rootPl = this.root;
    const back = this.back.clear().append(rootPl).append(arcPts, 1);
    let start = 0;
    while (start < back.n && !(back.y[start] > yRoot)) start++;
    if (start === back.n) start = back.n - 1;
    else if (start > 0) {
      const ax = back.x[start - 1],
        ay = back.y[start - 1];
      const t = clamp((yRoot - ay) / Math.max(1e-9, back.y[start] - ay), 0, 1);
      inner.push(ax + (back.x[start] - ax) * t, ay + (back.y[start] - ay) * t);
    }
    if (start < rootPl.n) inner.append(rootPl, start).append(arcPts, 1);
    else inner.append(arcPts, start - rootPl.n + 1);
    inner.append(blade, 1).append(this.under, 1).append(floor, 1).append(lowerTeeth, 1).append(this.lowerLipIn);
    // grid
    this.gn = 0;
    const yEpiTop = glottisY + 2.4 * k * body.pharynx;
    const yPharTop = this.polarC[1];
    const nPh = 12;
    let split = -1;
    for (let i = 0; i < nPh; i++) {
      const y = lerp(yEpiTop + 0.12 * k, yPharTop, i / nPh);
      if (this.measure(4.6 * k, y, -1, 0, 9 * k, false)) this.sample(1);
    }
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const ang = lerp(180, 36, t) * DEG;
      const w = t < 0.45 ? 0 : (t - 0.45) / 0.55;
      const e = w * w * (3 - 2 * w);
      const cx = this.polarC[0] + (this.polarC2[0] - this.polarC[0]) * e,
        cy = this.polarC[1] + (this.polarC2[1] - this.polarC[1]) * e;
      if (!this.measure(cx, cy, Math.cos(ang), Math.sin(ang), 8 * k, true)) continue;
      if (split < 0 && ang <= 150 * DEG) split = this.gn;
      this.sample(split < 0 ? 1 : 2);
    }
    const xStart = incX + 0.03 * k;
    const xEnd = Math.max(xStart + 0.3 * k, Math.min(ulX, llX) - 0.04 * k);
    const teethIdx = this.gn;
    for (let i = 0; i < 6; i++) {
      const x = lerp(xStart, xEnd, i / 5);
      if (!this.measure(x, 4 * k, 0, 1, 8 * k, false)) continue;
      if (x > llX) {
        const face = Math.min(llY - ((x - llX) * 4) / 3, this.moy);
        const open = smoothstep(LAB_FRONT_OPENS, 1, lab) * smoothstep(0, LAB_FRONT_RAMP * k, x - llX);
        const yIn = lerp(face, this.moy - 3.5 * k, open);
        this.mix = x;
        this.miy = yIn;
        this.md = this.moy - yIn;
      }
      this.sample(3);
    }
    const lipW = (1.1 + (body.lipWidth - 1.1) * spread) * k;
    const gn = this.gn;
    // soft tissue contact: near the roof the gap is the distance to the tongue's surface
    const roof = this.roof.clear().append(outer, roofStart, roofEnd + 1);
    const cum = this.cum;
    cum[0] = 0;
    for (let i = 1; i < roof.n; i++) cum[i] = cum[i - 1] + Math.hypot(roof.x[i] - roof.x[i - 1], roof.y[i] - roof.y[i - 1]);
    const tipPts = this.tipPts.clear().append(blade, 2).append(this.under, 1, 3);
    this.closestApproach(tipPts);
    this.contactTip = this.caD;
    this.tipNx = this.caNx;
    this.tipNy = this.caNy;
    this.closestApproach(arcPts);
    this.contactBody = this.caD;
    this.bodyNx = this.caNx;
    this.bodyNy = this.caNy;
    {
      const outl = this.outline.clear().append(rootPl).append(arcPts, 1).append(blade, 1).append(this.under, 1).append(floor, 1);
      outl.push(rootPl.x[0], rootPl.y[0]);
      const press = 1 - smoothstep(-0.06 * k, 0, Math.min(this.contactTip, this.contactBody));
      const half = 0.1 * k * (1 + press);
      const roofLen = cum[roof.n - 1];
      for (let g = 0; g < gn; g++) {
        const gx = this.gox[g],
          gy = this.goy[g];
        this.project(gx, gy);
        const pdist = this.pDist,
          ps = this.pS;
        const onRoof = 1 - smoothstep(0.15 * k, 0.25 * k, pdist);
        if (onRoof <= 0) continue;
        let dc = signedGap(outl, gx, gy);
        if (dc - half - pdist <= 0.6 * k) {
          for (let f = -1; f <= 1; f += 0.5) {
            if (f === 0) continue;
            const s = clamp(ps + f * half, 0, roofLen);
            let i = 0;
            while (i + 2 < roof.n && cum[i + 1] < s) i++;
            const l = cum[i + 1] - cum[i];
            const u = l > 1e-9 ? clamp((s - cum[i]) / l, 0, 1) : 0;
            dc = Math.min(dc, signedGap(outl, roof.x[i] + (roof.x[i + 1] - roof.x[i]) * u, roof.y[i] + (roof.y[i + 1] - roof.y[i]) * u));
          }
        }
        const w = (1 - smoothstep(0.15 * k, 0.6 * k, dc)) * onRoof;
        const cap = (1 - smoothstep(0.45 * k, 0.6 * k, dc)) * onRoof;
        if (w <= 0 && cap <= 0) continue;
        const dp = Math.max(0, dc);
        const d = this.gd[g];
        const dm = d + (Math.min(d, dp) - d) * cap;
        this.gd[g] = dm + (dp - dm) * w;
      }
    }
    // lip contact
    {
      const edgeX = Math.min(ulX, llX);
      const rl = 0.6 * k;
      const labOpen = smoothstep(0, LAB_HANDOVER, lab);
      const apEff = labOpen >= 1 ? Infinity : ap + (LAB_GAP * k * labOpen) / (1 - labOpen);
      for (let g = 0; g < gn; g++) {
        if (this.greg[g] !== 3 || this.gmx[g] < incX) continue;
        const dxl = Math.max(0, edgeX - this.gmx[g]);
        this.gd[g] = Math.min(this.gd[g], Math.max(0, apEff + (dxl * dxl) / (2 * rl)));
      }
    }
    // areas: A = alpha * d^beta per region
    const area = this.garea;
    for (let g = 0; g < gn; g++) {
      const d = this.gd[g];
      const reg = this.greg[g];
      if (reg === 1) area[g] = 2.0 * Math.pow(d, 1.4);
      else if (reg === 2) {
        const ahead = smoothstep(0, 0.4 * k, this.gmx[g] - tipX);
        const q = Math.pow(d, 1.4);
        area[g] = lerp(2.6 * q, 1.6 * q, ahead);
      } else {
        const u = clamp((this.gmx[g] - incX) / (0.45 * k), 0, 1);
        area[g] = lerp(2.0 * Math.pow(d, 1.4), (PI / 4) * d * lipW, u);
      }
    }
    for (let i = 1; i < gn - 1; i++) {
      const lim = 1.35 * Math.max(area[i - 1], area[i + 1]);
      if (area[i] > lim) area[i] = lim;
    }
    if (a[LATERAL] > 0) {
      for (let g = 0; g < gn; g++)
        if (this.greg[g] >= 2 && Math.hypot(this.gmx[g] - tipX, this.gmy[g] - tipY) < 1.4 * k) area[g] = Math.max(area[g], a[LATERAL] * 0.35 * k * k);
    }
    let s = 2.4 * k * body.pharynx;
    for (let i = 0; i < gn; i++) {
      if (i > 0) s += Math.hypot(this.gmx[i] - this.gmx[i - 1], this.gmy[i] - this.gmy[i - 1]);
      this.gs[i] = s;
    }
    this.teethS = this.gs[teethIdx < gn ? teethIdx : gn - 1];
    this.lipS = this.gs[gn - 1];
    this.pharynxLength = this.gs[split > 0 ? split : nPh];
    this.velumPort = Math.max(0, a[VELUM]) * k * k;
    this.lipGap = Math.max(0, ulY - llY);
    this.lipSpan = lipW;
    if (this.draw) {
      this.tongue.clear().append(rootPl).append(arcPts, 1).append(blade, 1).append(this.under, 1).append(floor, 1);
      bezier3(this.lipOut, ulX, ulY, ulX + 0.25 * k, ulY + 0.35 * k, this.px(8.3), this.py(9.6), this.px(7.9), this.py(10.4), 6);
      this.upperLip.clear().append(this.upperLipIn).append(this.lipOut, 1);
      bezier3(this.lipOut, llX, llY, llX + 0.3 * k, llY - 0.4 * k, jx(8.1, 6.3), jy(8.1, 6.3), jx(7.6, 5.6), jy(7.6, 5.6), 6);
      this.lowerLip.clear().append(this.lowerLipIn).append(this.lipOut, 1);
      const jb = this.jawBone.clear();
      for (const [x, y] of JAW_BONE) jb.push(jx(x, y), jy(x, y));
    }
  }

  epilaryngealArea(a, s, len) {
    const u = s / len;
    const vent = 0.95 * (1 - 0.75 * clamp(a[VENTRICULAR], 0, 1));
    const top = lerp(1.9, 0.35, clamp(a[EPILARYNX], 0, 1));
    const f = (x) => (x < 0.3 ? 1.3 : x < 0.5 ? vent : Math.min(lerp(1.2, top, (x - 0.5) / 0.5), top));
    let area = f(u);
    if (Math.abs(u - 0.3) < 0.03) area = lerp(f(0.27), f(0.33), (u - 0.27) / 0.06);
    if (Math.abs(u - 0.5) < 0.03) area = lerp(f(0.47), f(0.53), (u - 0.47) / 0.06);
    return area * this.k * this.k;
  }

  areaAt(a, s, epiLen) {
    const flare = 0.1 * epiLen;
    if (s <= epiLen - flare) return this.epilaryngealArea(a, s, epiLen);
    const gs = this.gs,
      ga = this.garea;
    if (s <= epiLen) return lerp(this.epilaryngealArea(a, s, epiLen), ga[0], (s - (epiLen - flare)) / flare);
    if (s <= gs[0]) return ga[0];
    let lo = 0,
      hi = this.gn - 1;
    if (s >= gs[hi]) return ga[hi];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (gs[m] <= s) lo = m;
      else hi = m;
    }
    return lerp(ga[lo], ga[hi], (s - gs[lo]) / Math.max(1e-9, gs[hi] - gs[lo]));
  }

  /** One uniform tube from s0 to s1: harmonic-mean section areas and the sub-section minima. */
  fill(a, s0, s1, out, mins) {
    const n = out.length,
      d = (s1 - s0) / n,
      epiLen = 2.4 * this.k * this.body.pharynx;
    const gs = this.gs,
      ga = this.garea,
      gn = this.gn;
    let gi = 0;
    for (let i = 0; i < n; i++) {
      let inv = 0,
        closed = false,
        mn = Infinity;
      for (let j = 0; j < 8; j++) {
        const area = this.areaAt(a, s0 + d * (i + (j + 0.5) / 8), epiLen);
        if (area < mn) mn = area;
        if (area <= 1e-5) {
          closed = true;
          break;
        }
        inv += 1 / area;
      }
      const a0 = s0 + d * i;
      const a1 = s0 + d * (i + 1) + (i === n - 1 ? 1e-6 : 0);
      while (gi < gn && gs[gi] < a0) gi++;
      for (let q = gi; q < gn && gs[q] <= a1; q++) {
        if (ga[q] < mn) mn = ga[q];
        if (ga[q] <= 1e-5) closed = true;
      }
      out[i] = closed ? 0 : 8 / inv;
      mins[i] = closed ? 0 : Math.min(mn, out[i]);
    }
  }
}
const JAW_BONE = [
  [7.25, 6.75],
  [7.4, 5.4],
  [6.4, 4.6],
  [3.5, 4.4],
  [1.2, 5.2],
  [-0.6, 7.4],
  [-1.9, 9.6],
];

// ---------------------------------------------------------------- airway (voice/human_airway.rs)

const TEETH_STROUHAL = 1.0;
const LOWER_AIRWAY_R = 0.8;
const LOWER_AIRWAY_L = 5.2e-3;
const JET_SPREAD = 0.17;
const FRICATION_FADE_AREA = 0.9;
const TEETH_LEVEL_HZ = 5000;
const TEETH_HIGHPASS_HZ = 1200;
const NOISE_GLOTTIS = 3.2e-6,
  NOISE_CONSTRICTION = 1.364e-6,
  NOISE_TEETH = 3.0e-6;

class Airway {
  constructor(fs, body) {
    const k = body.scale;
    this.body = body;
    this.tract = new Tract(body);
    const net = (this.net = new Network(fs));
    const dxMin = C_SOUND / fs / 0.93;
    const phMinLen = 8.7 * k * (0.55 + 0.45 * body.pharynx) - 1.6 * k;
    const orMinLen = 8.3 * k - 1.0 * k;
    const nPh = (this.nPh = Math.max(8, Math.floor(phMinLen / dxMin)));
    const nOr = (this.nOr = Math.max(8, Math.floor(orMinLen / dxMin)));
    const trLen = 12 * k;
    this.trachea = net.addTube({
      n: Math.floor(Math.max(6, Math.floor(trLen / Math.max(dxMin, 0.9 * k)))),
      length: trLen,
      area: 2.5 * k * k,
      wall: WALL_TRACHEA,
    });
    this.pharynx = net.addTube({ n: nPh, length: 8.8 * k, area: 3 * k * k, wall: WALL_SOFT, radiating: 0.25, perimeter: 1.25 });
    this.oral = net.addTube({ n: nOr, length: 8.3 * k, area: 3 * k * k, wall: WALL_SOFT, radiating: 0.25, perimeter: 1.5 });
    const naLen = 11.4 * k;
    const nNa = Math.max(8, Math.floor(naLen / Math.max(dxMin, 0.5 * k)));
    const naAreas = Array.from({ length: nNa }, (_, i) => {
      const u = (i + 0.5) / nNa;
      return (u < 0.18 ? 2.6 : u < 0.75 ? 2.0 - 0.6 * (u - 0.18) : u < 0.9 ? 1.4 : 1.0) * k * k;
    });
    this.nasal = net.addTube({ n: nNa, length: naLen, area: naAreas, wall: WALL_NASAL, perimeter: 3.2, viscous: 2.5 });
    const nFo = Math.max(1, Math.min(3, Math.floor((2 * k) / dxMin)));
    const fossa = net.addTube({ n: nFo, length: 2 * k, area: 0.9 * k * k, wall: WALL_SOFT, perimeter: 1.3 });
    this.lungs = net.addPressureNode();
    const trA = 2.5 * k * k;
    const rAc = (0.5 * RHO * C_SOUND) / trA;
    this.lungPort = net.addPort(this.lungs, this.trachea.first, { area: trA, length: 1, kIn: 0, kOut: 0, resistance: rAc });
    this.lungExcess = rAc - (LOWER_AIRWAY_R * (CM_H2O / 1000)) / (k * k * k);
    this.lungCoef = 1 - Math.exp((-this.lungExcess * k) / LOWER_AIRWAY_L / fs);
    this.subNode = this.trachea.first + this.trachea.n - 1;
    this.glottisPort = net.addPort(this.subNode, this.pharynx.first, { area: 0, length: 0.3 * k, kIn: 0.37, kOut: 1, slit: 1.4 * k });
    const phLast = this.pharynx.first + nPh - 1;
    net.connect(phLast, this.oral.first);
    this.velumPort = net.addPort(phLast, this.nasal.first, { area: 0, length: k, kIn: 0.3, kOut: 0.8 });
    net.connect(this.pharynx.first + Math.min(nPh - 1, Math.round((2.6 / 8.8) * nPh)), fossa.first);
    const sinusVol = 14 * k * k * k;
    const sinusLen = Math.cbrt(sinusVol);
    const sinus = net.addTube({ n: 1, length: sinusLen, area: sinusVol / sinusLen, perimeter: 1.2 });
    const sinusPort = net.addPort(this.nasal.first + Math.round(nNa * 0.45), sinus.first, {
      area: 0.12 * k * k,
      length: 0.5 * k,
      kIn: 0,
      kOut: 0,
      half: false,
    });
    net.addRadiation(this.oral.first + nOr - 1);
    net.addRadiation(this.nasal.first + nNa - 1);
    net.finalize();
    const nose = this.nasal;
    net.side = {
      port: this.velumPort,
      radiator: 1,
      nodes: [...Array.from({ length: nose.n }, (_, i) => nose.first + i), sinus.first],
      branches: [...Array.from({ length: nose.n - 1 }, (_, i) => nose.base + i), this.velumPort, sinusPort],
    };
    const A = (n) => new Float64Array(n);
    this.phAreas = A(nPh);
    this.orAreas = A(nOr);
    this.phMin = A(nPh);
    this.orMin = A(nOr);
    this.base = [A(nPh), A(nOr), A(nPh), A(nOr)];
    this.phLen = 8.8;
    this.orLen = 8.3;
    this.dxStable = C_SOUND / fs / 0.97;
    this.baseDt = 0;
    this.seen = A(N_ARTIC);
    this.have = false;
    this.limited = true;
    this.reused = false;
  }

  branchOf(t, i) {
    return t.base + clamp(i, 0, t.n - 2);
  }

  apply(a, dt) {
    this.reused = false;
    // a posture that has not moved, with every area arrived, has the geometry it already has
    if (dt > 0 && this.have && !this.limited) {
      let same = true;
      for (let i = 0; i < N_ARTIC; i++) {
        const d = a[i] - this.seen[i];
        if (d > 4e-4 || d < -4e-4) {
          same = false;
          break;
        }
      }
      if (same) {
        this.reused = true;
        this.updateNoise();
        return;
      }
    }
    if (dt > 0) {
      this.base[0].set(this.phAreas);
      this.base[1].set(this.orAreas);
      this.base[2].set(this.phMin);
      this.base[3].set(this.orMin);
    }
    this.baseDt = dt;
    this.commit(a, dt);
  }
  /** Again within the same control step, after a contact correction: still limited against the step's start. */
  reapply(a) {
    this.commit(a, this.baseDt);
  }

  commit(a, dt) {
    const tract = this.tract;
    tract.compute(a);
    this.seen.set(a.subarray(0, N_ARTIC));
    this.have = true;
    this.limited = false;
    const sp = tract.pharynxLength;
    tract.fill(a, 0, sp, this.phAreas, this.phMin);
    tract.fill(a, sp, tract.lipS, this.orAreas, this.orMin);
    const phLen = sp,
      orLen = tract.lipS - sp;
    if (dt > 0) {
      this.limit(this.phAreas, this.base[0], this.phMin, this.base[2], 1e9, dt);
      const lipsFrom = Math.floor(this.orAreas.length * (1 - (tract.lipS - tract.teethS) / orLen));
      this.limit(this.orAreas, this.base[1], this.orMin, this.base[3], lipsFrom, dt);
    }
    this.phLen = phLen;
    this.orLen = orLen;
    this.net.setTubeTargets(this.pharynx, this.phAreas, Math.max(phLen, this.nPh * this.dxStable), this.phMin);
    this.net.setTubeTargets(this.oral, this.orAreas, Math.max(orLen, this.nOr * this.dxStable), this.orMin);
    this.net.portAreaTarget[this.velumPort] = tract.velumPort;
    this.updateNoise();
  }

  /** Physiological rate limits on how fast a section opens and closes (sharpness of bursts, no clicks). */
  limit(cur, old, mins, oldMins, lipsFrom, dt) {
    const k2 = this.body.scale * this.body.scale;
    const openR = 45 * k2,
      gain = 40,
      sealR = 5 * k2,
      lo = 0.03 * k2,
      hi = 0.4 * k2,
      ease = 0.03 * k2,
      lipR = 7 * k2;
    const closeR = (area) => {
      if (area < ease) return sealR * Math.sqrt(Math.max(0, area) / ease);
      const u = area <= lo ? 0 : area >= hi ? 1 : (area - lo) / (hi - lo);
      return sealR + (openR - sealR) * u * u * (3 - 2 * u);
    };
    const openRate = (i, area) => (i < lipsFrom ? openR : lipR + (openR - lipR) * smoothstep(lo, 2 * lo, area));
    for (let i = 0; i < cur.length; i++) {
      const d = cur[i] - old[i];
      if (d > 0) {
        const lim = (openRate(i, old[i]) + gain * cur[i]) * dt;
        if (d > lim) {
          cur[i] = old[i] + lim;
          this.limited = true;
        }
      } else {
        const lim = (closeR(old[i]) + gain * old[i]) * dt;
        if (d < -lim) {
          cur[i] = old[i] - lim;
          this.limited = true;
        }
      }
      const dm = mins[i] - oldMins[i];
      if (dm > 0) {
        const lim = (openRate(i, oldMins[i]) + gain * mins[i]) * dt;
        if (dm > lim) {
          mins[i] = oldMins[i] + lim;
          this.limited = true;
        }
      } else {
        const lim = (closeR(oldMins[i]) + gain * oldMins[i]) * dt;
        if (dm < -lim) {
          mins[i] = oldMins[i] - lim;
          this.limited = true;
        }
      }
      if (mins[i] > cur[i]) mins[i] = cur[i];
      if (mins[i] < 0) mins[i] = 0;
    }
  }

  toBranch(gi) {
    return gi < this.nPh ? this.branchOf(this.pharynx, gi) : this.branchOf(this.oral, gi - this.nPh);
  }

  /** Turbulence: at the glottis, the narrowest constriction and the teeth. Weights are smooth so sources fade. */
  updateNoise() {
    const net = this.net,
      k = this.body.scale,
      tract = this.tract;
    net.addNoise(this.glottisPort, this.branchOf(this.pharynx, 1), this.branchOf(this.trachea, this.trachea.n - 2), NOISE_GLOTTIS, 3500, 300);
    const nPh = this.nPh,
      nOr = this.nOr;
    let minA = Infinity,
      minI = -1;
    for (let i = 0; i < nPh + nOr; i++) {
      const area = i < nPh ? this.phMin[i] : this.orMin[i - nPh];
      if (area > 0 && area < minA) {
        minA = area;
        minI = i;
      }
    }
    const k2 = k * k;
    const wArea = minI >= 0 ? 1 - smoothstep(0.35 * k2, FRICATION_FADE_AREA * k2, minA) : 0;
    if (wArea > 0) {
      const nTot = nPh + nOr;
      const dxPh = this.phLen / nPh,
        dxOr = this.orLen / nOr;
      const off = Math.max(1, Math.round((0.9 * k) / (minI < nPh ? dxPh : dxOr)));
      const src = this.toBranch(Math.min(minI, nTot - 2));
      const fwd = this.toBranch(Math.min(nTot - 2, minI + off));
      const bwd = this.toBranch(Math.max(0, minI - off));
      net.addNoise(src, fwd, bwd, NOISE_CONSTRICTION * wArea, 2600, 350);
      const sMin = minI < nPh ? (minI + 0.5) * dxPh : this.phLen + (minI - nPh + 0.5) * dxOr;
      const behind = (tract.teethS - sMin) / k;
      const wt = smoothstep(1.0, 1.5, behind) * (1 - smoothstep(2.6, 4.0, behind)) * (1 - smoothstep(0.2 * k2, 0.5 * k2, minA));
      if (wt > 1e-3) {
        const tb = this.toBranch(nPh + Math.min(nOr - 2, Math.max(0, Math.round((tract.teethS - this.phLen) / dxOr))));
        const aJet = Math.max(net.branchArea[src], 1e-6);
        const vJet = Math.abs(net.u[src]) / aJet;
        const dJet = 2 * Math.sqrt(aJet / PI);
        const eddy = Math.max(dJet, JET_SPREAD * (tract.teethS - sMin));
        const top = TEETH_STROUHAL * ((vJet * dJet) / (eddy * eddy));
        const spread = Math.sqrt(TEETH_LEVEL_HZ / Math.max(top, TEETH_HIGHPASS_HZ));
        net.addNoise(src, tb, bwd, NOISE_TEETH * wt * spread, top, TEETH_HIGHPASS_HZ);
      }
    }
    net.commitNoise();
  }
}

// ---------------------------------------------------------------- voice (voice/human_voice.rs) and the public face of it

/** Vowels for live playing: the calibrated postures [tbX, tbY, jaw, lipAp, lipProt, lipWidth, root, larynx, ttCurl]. */
export const LIVE_VOWELS = {
  man: {
    a: [2.292, 5.667, 1.649, 2, 0, 1, -0.373, 0.37, 0],
    e: [3.6, 7.236, 0.745, 1.315, 0, 1, 0.269, 0.506, 0],
    i: [3.683, 7.739, 0.413, 1.046, 0, 1, 0.514, 0.798, 0],
    o: [1.519, 6.592, 0.668, 0.405, 0.597, 0.027, 0.227, 0.061, 0],
    u: [2.419, 7.428, 0.203, 0.291, 1.4, 0.065, 0.402, 0.252, 0],
    ɑ: [2.022, 5.692, 1.685, 2, 0, 1, -0.354, 0.217, 0],
    ɛ: [3.403, 6.556, 1.041, 1.519, 0, 1, 0.048, 0.379, 0],
    ɔ: [1.501, 6.115, 1.182, 0.844, 0.31, 0.539, -0.328, 0.175, 0],
    ə: [2.944, 6.685, 0.505, 0.323, 0.352, 0.533, 0.421, 0.149, 0],
  },
  woman: {
    a: [2.191, 5.739, 1.637, 2, 0, 1, -0.407, 0.641, 0],
    e: [3.593, 7.368, 0.8, 1.369, 0, 1, 0.08, 0.853, 0],
    i: [3.754, 7.647, 0.459, 1.092, 0, 1, 0.295, 1.016, 0],
    o: [1.827, 7.11, 0.966, 0.288, 1.4, 0.304, 0.221, 0.46, 0],
    u: [2.243, 7.381, 0.266, 0.187, 1.4, 0.301, 0.205, 0.24, 0],
    ɑ: [1.847, 5.832, 1.682, 2, 0, 1, -0.665, 0.523, 0],
    ɛ: [3.1, 6.484, 1.181, 1.642, 0, 1, -0.105, 0.773, 0],
    ɔ: [1.397, 6.219, 1.256, 0.904, 0.281, 0.59, -0.619, 0.254, 0],
    ə: [2.996, 6.841, 0.818, 0.599, 0.351, 0.544, 0.279, 0.14, 0],
  },
};
const VOWEL_KEYS = [TBX, TBY, JAW, LIPAP, LIPPROT, LIPWIDTH, ROOT, LARYNX, TTCURL];

const effortAt = (pressure) => clamp((Math.abs(pressure) - 2.2) / 10, 0, 1);
const MAX_PENETRATION = 0.1;

export class Singer {
  /** `body`: "man" or "woman". */
  constructor(sampleRate, body = "man") {
    this.fsOut = sampleRate;
    this.bodyName = body === "woman" ? "woman" : "man";
    this.body = BODIES[this.bodyName];
    const m = (this.m = Math.max(1, Math.floor(60000 / sampleRate) + 1));
    const fs = (this.fs = sampleRate * m);
    this.airway = new Airway(fs, this.body);
    this.glottis = new Glottis(fs);
    this.artic = new Articulators();
    this.score = new Score();
    this.source = {
      f0: 110,
      glide: 0.06,
      pressure: 7.2,
      breathiness: 0.15,
      tension: 0.5,
      roughness: 0.1,
      vibratoDepth: 0,
      vibratoRate: 6,
      drift: 5,
      brightness: 0.25,
    };
    this.dec = new Decimator(m);
    this.ctrlEvery = 64 * m;
    this.ctrlCounter = 0;
    this.gate = 0;
    this.scoreBreathHold = 0;
    this.pLung = 0;
    this.pLungNow = 0;
    this.pLungStep = 0;
    this.lungFlow = 0;
    this.f0 = 110;
    this.scoreF0 = false;
    this.outputGain = 5.5e-7 * (this.body.scale >= 1 ? 1 : 0.875);
    this.dcX = 0;
    this.dcY = 0;
    this.dcCoef = Math.exp((-2 * PI * 25) / sampleRate);
    this.limEnv = 0;
    this.limHold = 0;
    this.limHoldN = Math.round(0.025 * sampleRate);
    this.limRelease = Math.exp(-1 / (0.2 * sampleRate));
    this.clock = 0;
    this.baseAbduction = 0;
    this.peak = 0;
    this.quiet = 0;
    this.wait = 0;
    /** true while there is nothing to compute */
    this.idle = true;
    this.held = null;
    this.tag = 0;
    this.live = { vowel: "a", vibrato: 32 };
    this.airway.apply(this.artic.x, 0);
    this.airway.net.snapToTargets();
    this.applySource();
  }

  applySource() {
    const s = this.source,
      g = this.glottis,
      body = this.body;
    const k2 = body.scale * body.scale;
    g.amplitude = 0.17 * body.foldLength * body.scale;
    const scored = g.abduction - this.baseAbduction;
    this.baseAbduction = 0.1 * s.breathiness * s.breathiness * k2;
    g.abduction = this.baseAbduction + scored;
    g.chink = (0.008 + 0.03 * s.breathiness) * k2;
    g.openQuotient = 0.78 - 0.36 * s.tension + body.openPhase;
    g.openWithAbduction = 0.98;
    const bright = s.brightness - 0.25;
    g.closureSharpness = clamp(0.4 * s.tension + 1.375 * Math.max(0, s.tension - 0.6) + 0.8 * bright, 0, 1);
    g.skew = 0.56 + 0.16 * s.tension + 0.2 * bright;
    g.jitter = 0.0021 + 0.0245 * s.roughness;
    g.shimmer = 0.02 + 0.22 * s.roughness;
    g.vibratoRate = s.vibratoRate;
    g.drift = s.drift;
    if (this.score.g.length === 0) {
      g.vibratoDepth = s.vibratoDepth;
      g.effort = effortAt(s.pressure);
    }
  }

  /**
   * Sing a plan from `plan.js`: {gestures, f0, pressure?, tension?, origin?}. Gesture times minus `origin` are seconds from now.
   */
  setScore(plan) {
    const shift = -(plan.origin ?? 0);
    this.score.g.length = 0;
    this.held = null;
    this.clock = 0;
    this.ctrlCounter = 0;
    let begin = Infinity;
    for (const g of plan.gestures) {
      this.score.add(g, shift);
      begin = Math.min(begin, g.t0 - g.rampIn + shift);
    }
    if (!plan.gestures.length) return;
    this.source.f0 = plan.f0 ?? this.source.f0;
    this.source.pressure = plan.pressure ?? 9;
    this.source.tension = plan.tension ?? 0.55;
    this.applySource();
    // the silence before the first movement is counted off, not computed
    this.wait = Math.max(0, Math.floor((begin - 0.25) * this.fsOut));
    this.quiet = 0;
    this.idle = false;
  }

  vowelGesture(name, t0, t1, rampIn, rampOut, tag) {
    const table = LIVE_VOWELS[this.bodyName];
    const v = table[name] ?? table.a;
    const to = [];
    for (let i = 0; i < VOWEL_KEYS.length; i++) if (v[i] !== null) to.push(VOWEL_KEYS[i], v[i]);
    this.score.add({ t0, t1, rampIn, rampOut, strength: 1, tag, to });
  }

  /** Start a held note, or move to it in one breath when a note is already held. */
  noteOn({ midi, velocity = 0.8, vowel } = {}) {
    const hz = midiToHz(midi);
    const legato = this.held !== null;
    if (vowel) this.live.vowel = vowel;
    this.source.pressure = 5.5 + 4.5 * clamp(velocity, 0, 1);
    this.source.tension = 0.45 + 0.15 * clamp(velocity, 0, 1);
    this.applySource();
    if (this.idle || this.score.g.length === 0) {
      this.source.f0 = hz;
      this.f0 = hz;
    }
    this.idle = false;
    this.quiet = 0;
    this.wait = 0;
    const now = this.clock;
    if (legato) this.score.release(this.held.tag, now + 0.03);
    const tag = ++this.tag;
    const hold = now + 30;
    this.held = { tag, midi };
    this.vowelGesture(this.live.vowel, now + 0.015, hold, legato ? 0.06 : 0.04, 0.07, tag);
    this.score.add({ t0: now + (legato ? 0.01 : 0.015), t1: hold, rampIn: 0.06, rampOut: 0.06, strength: 6, tag, to: [F0, hz] });
    this.score.add({ t0: now + (legato ? 0 : -0.005), t1: hold, rampIn: 0.04, rampOut: 0.07, strength: 1, tag, to: [BREATH, 1] });
    this.score.add({ t0: now + 0.24, t1: hold, rampIn: 0.3, rampOut: 0.06, strength: 4, tag, to: [VIBRATO, this.live.vibrato] });
  }

  noteOff() {
    if (!this.held) return;
    this.score.release(this.held.tag, this.clock);
    this.held = null;
  }

  /** Change the vowel of the held note (and of the next ones). */
  vowel(name) {
    if (name === this.live.vowel) return;
    this.live.vowel = name;
    if (!this.held) return;
    const now = this.clock,
      old = this.held.tag;
    // the old posture lets go as the new one comes in; the note's pitch and breath keep their tag
    for (const g of this.score.g) if (g.tag === old && g.strength === 1 && g.to[0] !== BREATH) g.t1 = Math.min(g.t1, now);
    this.vowelGesture(name, now + 0.08, now + 30, 0.08, 0.07, old);
  }

  /** Add `to - from` samples of mono voice into `out[from..to)`. */
  process(out, from, to) {
    if (this.idle) return;
    let i = from;
    if (this.wait > 0) {
      const skip = Math.min(this.wait, to - from);
      this.wait -= skip;
      this.clock += skip / this.fsOut;
      i += skip;
    }
    const air = this.airway,
      net = air.net,
      g = this.glottis,
      dec = this.dec,
      m = this.m;
    const lungs = air.lungs,
      lungPort = air.lungPort,
      sub = air.subNode,
      supra = air.pharynx.first,
      gp = air.glottisPort;
    for (; i < to; i++) {
      for (let j = 0; j < m; j++) {
        if (this.ctrlCounter <= 0) {
          this.control();
          if (this.idle) return;
        }
        this.ctrlCounter--;
        this.pLungNow += this.pLungStep;
        this.lungFlow += air.lungCoef * (net.u[lungPort] - this.lungFlow);
        net.p[lungs] = this.pLungNow + air.lungExcess * this.lungFlow;
        const a = g.next(net.p[sub] - net.p[supra]);
        net.portArea[gp] = a;
        net.portAreaTarget[gp] = a;
        net.portAreaStep[gp] = 0;
        dec.push(net.step());
      }
      let v = dec.value * this.outputGain;
      const hp = v - this.dcX + this.dcCoef * this.dcY;
      this.dcX = v;
      this.dcY = hp;
      v = hp;
      const av = v < 0 ? -v : v;
      if (av >= this.limEnv) {
        this.limEnv = av;
        this.limHold = this.limHoldN;
      } else if (this.limHold > 0) this.limHold--;
      else this.limEnv *= this.limRelease;
      if (this.limEnv > 0.75) v *= 0.75 / this.limEnv;
      const al = v < 0 ? -v : v;
      if (al > 0.85) v = Math.sign(v) * (0.85 + 0.15 * Math.tanh((al - 0.85) / 0.15));
      if (al > this.peak) this.peak = al;
      out[i] += v;
    }
  }

  /** Control rate (750 Hz at 48 kHz): articulators, geometry, breath, pitch. */
  control() {
    const dt = this.ctrlEvery / this.fs;
    // nothing left to sing and the tail has died: stop computing until the next note
    if (this.score.g.length === 0 && this.gate === 0 && this.pLungNow === 0 && this.peak < 3e-5) {
      if (++this.quiet > 0.25 / dt) {
        this.idle = true;
        this.airway.net.flushState();
        this.dcX = this.dcY = this.limEnv = 0;
        return;
      }
    } else this.quiet = 0;
    this.peak = 0;
    this.articulate(dt);
    this.airway.net.beginBlock(this.ctrlEvery);
    this.ctrlCounter = this.ctrlEvery;
  }

  /** The control step without the acoustic block: what `face.js` runs to see a plan move. */
  articulate(dt) {
    const t = this.clock,
      g = this.glottis,
      score = this.score,
      source = this.source;
    let breathAct = 0,
      breathVal = 0,
      f0Target = source.f0;
    if (score.g.length > 0) {
      score.blendAll(t);
      const value = score.value,
        weight = score.weight;
      this.artic.step(dt, score, 0.05);
      const k2 = this.body.scale * this.body.scale;
      const abAct = weight[ABDUCTION] > 0 ? Math.min(1, weight[ABDUCTION] / 2) : 0;
      g.abduction = this.baseAbduction + value[ABDUCTION] * abAct * k2;
      g.closure = weight[CLOSURE] > 0 ? Math.max(0, value[CLOSURE] * Math.min(1, weight[CLOSURE] / 2)) : 0;
      if (weight[BREATH] > 0) {
        breathAct = Math.min(1, weight[BREATH]);
        breathVal = value[BREATH];
      }
      const vw = weight[VIBRATO];
      g.vibratoDepth = vw > 0 ? (source.vibratoDepth * 0.05 + value[VIBRATO] * vw) / (0.05 + vw) : source.vibratoDepth;
      const pw = weight[F0];
      this.scoreF0 = pw > 0;
      if (pw > 0) f0Target = (source.f0 * 0.02 + value[F0] * pw) / (0.02 + pw);
      if (Math.trunc(this.clock * 10) !== Math.trunc((this.clock - dt) * 10)) score.prune(t - 0.2);
    } else {
      this.artic.step(dt, null, 1);
      g.abduction = this.baseAbduction;
      g.closure = 0;
      this.scoreF0 = false;
    }
    this.clock += dt;
    this.airway.apply(this.artic.x, dt);
    if (!this.airway.reused && this.enforceContacts()) this.airway.reapply(this.artic.x);
    const goal = breathVal * breathAct > 0 ? breathVal * breathAct : Math.min(0, breathVal * breathAct);
    this.scoreBreathHold = breathAct > 0 ? 0.15 : Math.max(0, this.scoreBreathHold - dt);
    const tau = goal > this.gate ? 0.025 : this.scoreBreathHold > 0 ? 0.02 : 0.07;
    this.gate += (goal - this.gate) * (1 - Math.exp(-dt / tau));
    this.gate = tiny(this.gate);
    // a breath let go never reaches zero by itself
    if (goal === 0 && this.gate < 1e-6 && this.gate > -1e-6) this.gate = 0;
    g.flushTiny();
    this.dcX = tiny(this.dcX);
    this.dcY = tiny(this.dcY);
    this.limEnv = tiny(this.limEnv);
    this.lungFlow = tiny(this.lungFlow);
    this.pLung = source.pressure * CM_H2O * this.gate;
    if (this.pLung === 0 && Math.abs(this.pLungNow) < 1e-6) this.pLungNow = 0;
    this.pLungStep = (this.pLung - this.pLungNow) / this.ctrlEvery;
    g.effort = effortAt(source.pressure * this.gate);
    const glide = this.scoreF0 ? 0.03 : Math.max(0.002, source.glide);
    this.f0 *= Math.pow(f0Target / this.f0, 1 - Math.exp(-dt / glide));
    g.f0 = this.f0;
  }

  /** The tongue cannot travel into the palate: it is put back along the contact normal and loses that velocity. */
  enforceContacts() {
    const tract = this.airway.tract;
    const k = tract.k;
    const lim = -MAX_PENETRATION * k;
    let changed = false;
    const x = this.artic.x,
      v = this.artic.v;
    const fix = (d, nx, ny, ix, iy) => {
      if (!(d < lim)) return;
      changed = true;
      const depth = lim - d;
      const sx = (x[ix] > 0.5 ? 1 / 0.86 : 1) / k;
      const sy = 1 / k;
      x[ix] += nx * depth * sx;
      x[iy] += ny * depth * sy;
      const vn = (v[ix] * nx) / sx + (v[iy] * ny) / sy;
      if (vn < 0) {
        v[ix] -= vn * nx * sx;
        v[iy] -= vn * ny * sy;
      }
    };
    const ct = tract.contactTip,
      cb = tract.contactBody,
      tnx = tract.tipNx,
      tny = tract.tipNy,
      bnx = tract.bodyNx,
      bny = tract.bodyNy;
    fix(ct, tnx, tny, TTX, TTY);
    fix(cb, bnx, bny, TBX, TBY);
    return changed;
  }
}

// ---------------------------------------------------------------- a plan as numbers, for a worklet table

/** A phrase plan as floats: [count, f0, pressure, tension, origin, then per gesture t0 t1 rampIn rampOut strength speed hold n, n × (key value)]. */
export function packPlan(plan, length) {
  const out = new Float32Array(length);
  const o = plan.origin ?? 0;
  out.set([plan.gestures.length, plan.f0, plan.pressure ?? 9, plan.tension ?? 0.55, 0]);
  let i = 5;
  for (const g of plan.gestures) {
    if (i + 8 + g.to.length > length) throw new Error(`glass singer: the phrase does not fit in ${length} numbers; split it at a rest`);
    out.set([g.t0 - o, g.t1 - o, g.rampIn, g.rampOut, g.strength, g.speed ?? 0, g.hold ?? 0, g.to.length], i);
    out.set(g.to, i + 8);
    i += 8 + g.to.length;
  }
  return out;
}

export function unpackPlan(read) {
  const count = read(0);
  const gestures = [];
  let i = 5;
  for (let j = 0; j < count; j++) {
    const n = read(i + 7);
    const to = [];
    for (let q = 0; q < n; q++) to.push(read(i + 8 + q));
    gestures.push({
      t0: read(i),
      t1: read(i + 1),
      rampIn: read(i + 2),
      rampOut: read(i + 3),
      strength: read(i + 4),
      speed: read(i + 5),
      hold: read(i + 6),
      to,
    });
    i += 8 + n;
  }
  return { f0: read(1), pressure: read(2), tension: read(3), gestures };
}
