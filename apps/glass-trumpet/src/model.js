// A B flat trumpet from physics: lips as a mass on a spring that the breath blows open, the tube as its measured resonances,
// the wave steepening on its way to the bell (this makes loud notes brassy), and the bell, which lets high notes out first.
// Events: {type:"on", id, midi, velocity, slur} · {type:"off", id} · {type:"breath", value 0..1} · {type:"valves", mask "13"} · {type:"set", key:"vibrato"|"air"|"mic", value} (mic: where the top falls away, 3600 Hz in front of the bell, lower beside it)
// A valve alone makes no sound here for the same reason as on the real one: without breath the lips stand still.
const RHO = 1.2,
  RHOC2 = 1.42e5,
  ZC = 3.9e6;
//            pedal   2     3     4     5     6     7     8     9    10    11    12    13    14
const PEAK = [22, 28, 34, 42, 50, 57, 60, 57, 49, 38, 27, 18, 11, 7].map((v) => v * 1e6);
const Q = [12, 20, 26, 31, 35, 37, 38, 37, 34, 30, 26, 22, 18, 15];
const DROP = { 1: 2, 2: 1, 3: 3 };
// concert midi 52..86 -> which resonance the lips pick and which valves go down
export function fingering(midi) {
  const open = [
    [58, 2],
    [65, 3],
    [70, 4],
    [74, 5],
    [77, 6],
    [82, 8],
    [84, 9],
    [86, 10],
  ];
  for (const [m, n] of open)
    if (m >= midi && m - midi <= 6) {
      const d = m - midi;
      return { n, drop: d, mask: ["", "2", "1", "12", "23", "13", "123"][d] };
    }
  return { n: 2, drop: Math.max(0, 58 - midi), mask: "123" };
}
// [concert midi, lip frequency / note frequency at breath 0 .25 .5 .75 1, mouth pressure in Pa at the same, tuning slide in semitones, 1 / lip mass per area, how far the lips rest apart in m (soft notes: they never quite close), evenness in dB]
// prettier-ignore
const FIT = [
  [58, [0.79, 0.79, 0.79, 0.79, 0.79], [1400, 1400, 2258, 2258, 2258], [1.6, 1.6, 1.6, 1.6, 1.6], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [8.2, 9, 8.7, 9, 9]],
  [59, [0.79, 0.82, 0.82, 0.82, 0.82], [1400, 5874, 5874, 5874, 5874], [0.81, 1.11, 1.11, 1.11, 1.11], 0.16, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [9, 3.5, 6.8, 9, 9]],
  [60, [0.79, 0.79, 0.79, 0.79, 0.79], [1778, 1778, 1400, 1400, 1400], [1.37, 1.37, 1.24, 1.24, 1.24], 0.25, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [6.8, 9, 9, 9, 9]],
  [61, [0.79, 0.79, 0.91, 0.91, 0.91], [1400, 1778, 2868, 2868, 2868], [0.99, 1.05, 0.7, 0.7, 0.7], 0.25, [0.0001, 0.0001, 0.00045, 0.00045, 0.00045], [9, 9, 9, 9, 9]],
  [62, [0.79, 0.79, 0.79, 0.79, 0.79], [3642, 3642, 3642, 3642, 3642], [0.86, 0.86, 0.86, 0.86, 0.86], 0.16, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [0.3, 3.6, 6.8, 9, 9]],
  [63, [0.82, 0.79, 0.79, 0.79, 0.79], [2868, 7460, 7460, 7460, 7460], [0.82, 0.98, 0.98, 0.98, 0.98], 0.16, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [8.2, -5.4, -2.1, 1.1, 4.4]],
  [64, [0.79, 0.79, 0.76, 0.76, 0.76], [1400, 1778, 2868, 2868, 2868], [0.84, 0.85, 0.66, 0.66, 0.66], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [7.7, 8.5, 0.6, 3.8, 7.1]],
  [65, [0.79, 0.79, 0.76, 0.76, 0.76], [1778, 4625, 2868, 2868, 3642], [0.92, 1.22, 0.6, 0.6, 0.64], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [5.1, -2.2, 0.6, 3.8, 4.6]],
  [66, [0.79, 0.79, 0.76, 0.76, 0.76], [1778, 1778, 3642, 3642, 3642], [0.85, 0.85, 0.54, 0.54, 0.54], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [5.2, 8.4, -1.5, 1.7, 5]],
  [67, [0.79, 0.79, 0.76, 0.76, 0.76], [2258, 2868, 3642, 3642, 3642], [0.84, 0.9, 0.47, 0.47, 0.47], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [2.3, 2.5, -1.6, 1.7, 4.9]],
  [68, [0.79, 0.79, 0.76, 0.76, 0.76], [1778, 2868, 4625, 4625, 4625], [0.77, 0.86, 0.47, 0.47, 0.47], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [4.3, 2.3, -4.1, -0.9, 2.4]],
  [69, [0.82, 0.82, 0.79, 0.79, 0.79], [4625, 5874, 5874, 9475, 9475], [0.9, 0.93, 0.78, 0.86, 0.86], 0.25, [0.0001, 0.0001, 0.0001, 0.00025, 0.00025], [-0.1, 0.9, -1.8, -3.3, 0]],
  [70, [0.82, 0.82, 0.79, 0.79, 0.79], [4625, 5874, 5874, 5874, 7460], [0.85, 0.88, 0.73, 0.73, 0.77], 0.25, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [-0.3, 0.5, -1.9, 1.3, 2]],
  [71, [0.82, 0.79, 0.79, 0.76, 0.76], [2868, 2868, 4625, 4625, 5874], [0.75, 0.61, 0.67, 0.22, 0.23], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [3.2, 1.7, 0.2, -0.8, 0.1]],
  [72, [0.82, 0.82, 0.79, 0.79, 0.76], [3642, 3642, 4625, 5874, 7460], [0.73, 0.73, 0.64, 0.67, 0.23], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [0.6, 3.9, -0.1, 0.7, -2.2]],
  [73, [0.82, 0.82, 0.79, 0.79, 0.79], [3642, 4625, 4625, 5874, 5874], [0.7, 0.72, 0.61, 0.64, 0.64], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [0.2, 1.1, -0.5, 0.3, 3.6]],
  [74, [0.82, 0.82, 0.79, 0.79, 0.79], [3642, 4625, 4625, 5874, 7460], [0.67, 0.7, 0.57, 0.6, 0.63], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [-0.2, 0.8, -0.9, 0, 0.9]],
  [75, [0.82, 0.82, 0.79, 0.79, 0.79], [3642, 3642, 5874, 7460, 7460], [0.86, 0.86, 0.78, 0.81, 0.81], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [-0.6, 2.6, -3.5, -2.5, 0.7]],
  [76, [0.82, 0.82, 0.79, 0.79, 0.79], [4625, 4625, 5874, 5874, 7460], [0.82, 0.82, 0.74, 0.74, 0.77], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [-3.2, 0.1, -3.8, -0.6, 0.4]],
  [77, [0.82, 0.82, 0.79, 0.79, 0.79], [5874, 5874, 7460, 7460, 7460], [0.85, 0.85, 0.74, 0.74, 0.74], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [-5.7, -2.4, -6.1, -2.8, 0.4]],
  [78, [0.82, 0.82, 0.82, 0.79, 0.79], [7460, 9475, 9475, 9475, 9475], [0.78, 0.85, 0.85, 0.64, 0.64], 0.25, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [-7.5, -6.5, -3.3, -4.7, -1.4]],
  [79, [0.94, 0.79, 0.79, 0.79, 0.79], [2868, 5874, 5874, 5874, 7460], [0.46, 0.68, 0.68, 0.68, 0.72], 0.38, [0.00025, 0.0001, 0.0001, 0.0001, 0.0001], [9, -7.5, -4.2, -1, 0.1]],
  [80, [0.91, 0.91, 0.82, 0.79, 0.79], [2868, 2868, 5874, 7460, 7460], [2.3, 2.3, 0.79, 0.67, 0.67], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [3.4, 6.6, 0.2, -3.3, -0.1]],
  [81, [0.94, 0.94, 0.79, 0.79, 0.79], [9475, 9475, 9475, 9475, 9475], [0.78, 0.78, 0.69, 0.69, 0.69], 0.38, [0.00045, 0.00045, 0.00025, 0.00025, 0.00025], [-3.4, -0.2, -9, -6.1, -2.9]],
  [82, [1, 1, 0.82, 0.82, 0.82], [5874, 5874, 7460, 7460, 7460], [0.7, 0.7, 0.77, 0.77, 0.77], 0.38, [0.0001, 0.0001, 0.0001, 0.0001, 0.0001], [9, 9, -2.6, 0.7, 3.9]],
];
class Bore {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.os = 2;
    this.fs = sampleRate * this.os;
    const M = PEAK.length;
    this.s1 = new Float64Array(M);
    this.s2 = new Float64Array(M);
    this.g = new Float64Array(M);
    this.a = new Float64Array(M);
    this.b = new Float64Array(M);
    this.x = 0;
    this.v = 0;
    this.pm = 0;
    this.pmTo = 0;
    this.fl = 440;
    this.flTo = 440;
    this.drop = 0;
    this.dropTo = 0;
    this.moving = 0;
    this.f0 = 466.16;
    this.trim = 1;
    this.open = 1;
    this.vib = 0;
    this.vibAmt = 0.5;
    this.air = 1;
    this.phase = 0;
    this.age = 0;
    this.id = null;
    this.seed = 22222;
    this.breathing = 0;
    this.line = new Float64Array(4096);
    this.w = 0;
    this.tap = new Float64Array(4);
    this.lp = new Float64Array(5);
    this.h1 = 0;
    this.h2 = 0;
    this.n1 = 0;
    this.n2 = 0;
    this.period = 0;
    this.since = 0;
    this.up = false;
    this.d1 = new Float64Array(8);
    this.slide = 0.8;
    this.tune();
    this.quiet = 1e9;
    this.wobble = 0;
    this.dc = 0;
    this.held = 0;
    this.mean = 0;
    this.size = 0;
    this.h3 = 0;
    this.tongue = 0;
    this.K = 1;
    this.hc2 = 1 - Math.exp((-2 * Math.PI * 520) / this.fs);
    this.LIP = { mu: 0.25, q: 14, width: 0.011, rest: 0.00012 };
    this.ratio = 0;
    this.kick = 1.4;
    this.soft = 0.17;
    this.even = 1;
    this.evenTo = 1;
    this.bloom = 0;
    this.rest = 0.00012;
    this.restTo = 0.00012;
    this.q1 = 0;
    this.q2 = 0;
    this.lpg = Math.tan((Math.PI * 3600) / this.fs);
    this.lpd = 1 / (1 + this.lpg / 0.82 + this.lpg * this.lpg);
    this.dip = 0;
    this.lean = 0;
    this.lost = 0;
    this.tries = 0;
    this.last = 0;
    this.slideTo = 0;
    this.mu = 0.25;
    this.sway = 0;
    this.sway2 = 0;
    this.shake = 0;
    this.human = 1;
    this.push = 0;
  }
  rnd() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 1073741823.5 - 1;
  }
  tune() {
    // resonances for the present length of tube
    const k = 2 ** (-(this.drop + this.slide) / 12),
      soft = 1 - 0.45 * this.moving;
    this.V = 0;
    for (let i = 0; i < PEAK.length; i++) {
      const f = (i ? (i + 1) * 116.54 : 84) * k,
        q = Q[i] * soft,
        g = Math.tan((Math.PI * f) / this.fs),
        d = 1 / (1 + g / q + g * g),
        z = (PEAK[i] * soft) / q;
      this.g[i] = g;
      this.a[i] = d;
      this.b[i] = z;
      this.V += z * g * d;
    }
  }
  event(e) {
    if (e.type === "on") {
      const slur = e.slur && this.id !== null,
        { n, drop } = fingering(e.midi);
      this.n = n;
      this.dropTo = drop;
      this.f0 = 440 * 2 ** ((e.midi - 69) / 12);
      this.id = e.id;
      this.level = e.velocity;
      this.mu = this.hold(e.velocity, e.midi, 4);
      this.restTo = this.hold(e.velocity, e.midi, 5);
      this.evenTo = 10 ** ((this.hold(e.velocity, e.midi, 6) || 0) / 20);
      if (!slur) this.even = this.evenTo;
      if (!slur) this.rest = this.restTo;
      this.pmTo = this.pressure(e.velocity, e.midi);
      this.flTo = this.f0 * this.lipRatio(e.midi, e.velocity);
      if (!slur) {
        this.age = 0;
        this.tongue = 1;
        this.fl = this.flTo * 1.0;
        this.drop = drop;
        this.slide = this.slideTo = this.hold(e.velocity, e.midi, 3);
        this.dip = 0;
        this.tune();
        this.held = 0;
        this.period = 0;
        this.v = this.kick * (0.5 + 0.5 * e.velocity) * (1 + 0.35 * this.rnd());
        this.push = 0.22 + 0.12 * this.rnd();
        this.bloom = this.soft + this.human * 0.04 * this.rnd();
      } else {
        // a slur: the breath gives way for a moment while lips and valves find the next slot
        this.lean = Math.sign(this.f0 - (this.last || this.f0));
        this.dip = 1;
        this.slideTo = this.hold(e.velocity, e.midi, 3);
        this.period = 0;
        this.age = Math.min(this.age, 0.3);
      }
      this.lost = 0;
      this.tries = 0;
      this.last = this.f0;
      this.wobble = 1 + 0.004 * this.rnd();
      this.since = 0;
      this.quiet = 0;
    } else if (e.type === "off") {
      if (e.id === this.id) {
        this.pmTo = 0;
        this.id = null;
      }
    } else if (e.type === "breath") {
      this.level = e.value;
      const m = Math.round(69 + 12 * Math.log2(this.f0 / 440));
      this.flTo = this.f0 * this.lipRatio(m, e.value);
      this.restTo = this.hold(e.value, m, 5);
      this.evenTo = 10 ** ((this.hold(e.value, m, 6) || 0) / 20);
      this.pmTo = e.value > 0.02 ? this.pressure(e.value, m) : 0;
      this.quiet = 0;
    } else if (e.type === "valves") {
      this.dropTo = [...e.mask].reduce((n, c) => n + DROP[c], 0);
    } else if (e.type === "set") {
      if (e.key === "vibrato") this.vibAmt = e.value;
      if (e.key === "air") this.air = e.value;
      if (e.key === "K") this.K = e.value;
      if (e.key === "mic") {
        this.lpg = Math.tan((Math.PI * e.value) / this.fs);
        this.lpd = 1 / (1 + this.lpg / 0.82 + this.lpg * this.lpg);
      }
      if (e.key in this.LIP) this.LIP[e.key] = e.value;
    }
  }
  // Interpolate each note’s lip and pressure settings across breath levels.
  // the row found for exactly this note, since every length of tube wants its own lips
  hold(v, midi, k) {
    const r = FIT[Math.min(FIT.length - 1, Math.max(0, Math.round(midi) - FIT[0][0]))];
    if (r[k] === undefined) return 0;
    if (typeof r[k] === "number") return r[k];
    const x = Math.min(3.999, Math.max(0, v) * 4),
      j = Math.floor(x);
    return r[k][j] + (x - j) * (r[k][j + 1] - r[k][j]);
  }
  pressure(v, midi) {
    return this.hold(v, midi, 2);
  }
  lipRatio(midi, v) {
    return this.ratio || this.hold(v, midi, 1);
  }
  process(out, from, to) {
    if (this.quiet > this.sr) return;
    const { embouchure, fs, os, s1, s2, g, a, b, line, tap, lp, d1 } = this,
      M = PEAK.length,
      dt = 1 / fs,
      rise = 1 - Math.exp(-1 / (0.011 * fs)),
      fall = 1 - Math.exp(-1 / (0.018 * fs)),
      glide = 1 - Math.exp(-1 / (0.012 * fs)),
      C = Math.sqrt(2 / RHO),
      L = this.LIP;
    for (let i = from; i < to; i++) {
      if ((i & 15) === 0) {
        // the slow things: valves, lips, the player's ear
        const gap = this.dropTo - this.drop;
        this.moving = Math.min(1, Math.abs(gap));
        if (Math.abs(gap) > 1e-4) {
          this.drop += gap * 0.045 * (48000 / this.sr);
          if (Math.abs(this.dropTo - this.drop) < 0.01) this.drop = this.dropTo;
          this.tune();
        }
        const t = (this.age += 16 / this.sr);
        this.vib += ((this.id !== null ? Math.min(1, Math.max(0, (t - 0.32) / 0.45)) : 0) - this.vib) * 0.02;
        this.phase += (2 * Math.PI * 5.0 * (1 + 0.1 * Math.sin(t * 1.7) + 2.5 * this.sway2) * 16) / this.sr;
        if (this.dip > 0.01) {
          this.dip *= 1 - 16 / (0.026 * this.sr);
          this.slide += (this.slideTo - this.slide) * 0.05;
          this.tune();
        }
        this.sway += 0.004 * (this.rnd() - this.sway);
        this.sway2 += 0.0012 * (this.rnd() - this.sway2);
        this.shake += 0.03 * (this.rnd() - this.shake);
        this.drift = this.human * (0.05 * this.sway2 + 0.011 * this.shake);
        this.gust = this.human * (0.45 * this.sway + 0.1 * this.shake);
        if (this.period > 0 && this.dip < 0.2 && t > 0.028 && this.id !== null) {
          const c = 12 * Math.log2(fs / this.period / this.f0);
          if (Math.abs(c) < 0.75) {
            this.lost = 0;
            this.slide = Math.min(this.slideTo + 1.6, Math.max(this.slideTo - 0.9, this.slide + c * (0.07 + 0.22 * Math.exp(-t / 0.14))));
            this.tune();
          } else if (++this.lost > (0.022 * this.sr) / 16) {
            this.lost = 0;
            this.tries++;
            this.lean = -Math.sign(c) * Math.min(3, 1 + 0.6 * this.tries);
            this.dip = 1;
            this.slide = this.slideTo;
            this.period = 0;
          } // on the neighbour's slot: ease off and find the right one
        }
      }
      const vib = this.vib * this.vibAmt * Math.sin(this.phase);
      let y = 0;
      for (let o = 0; o < os; o++) {
        this.push *= 1 - 1 / (0.03 * fs);
        this.pm +=
          (this.pmTo * (1 + 0.05 * vib + this.push - this.bloom - 0.86 * this.dip + (this.gust || 0)) - this.pm) *
          (this.pmTo > this.pm ? rise : fall);
        this.fl += (this.flTo - this.fl) * glide;
        this.rest += (this.restTo - this.rest) * glide;
        this.bloom *= 1 - 1 / (0.16 * fs);
        this.tongue *= 1 - 1 / (0.004 * fs);
        const wl = 2 * Math.PI * this.fl * this.trim * this.wobble * (1 + 0.05 * this.lean * this.dip) * (1 + 0.012 * vib + (this.drift || 0));
        let past = 0;
        for (let m = 0; m < M; m++) past += b[m] * a[m] * (s1[m] - g[m] * s2[m]);
        const white = this.rnd();
        this.n1 += 0.35 * (white - this.n1);
        this.n2 += 0.06 * (this.n1 - this.n2);
        const hiss = this.n1 - this.n2;
        const c = L.width * Math.max(this.x, 0) * C * (1 - 0.92 * this.tongue),
          D = this.pm - past,
          V = this.V,
          r = Math.abs(D),
          q = (Math.sqrt(V * V * c * c + 4 * r) - V * c) / 2;
        let u = D < 0 ? -c * q : c * q;
        u *= 1 + 0.05 * this.air * hiss;
        const p = past + V * u;
        for (let m = 0; m < M; m++) {
          const bp = a[m] * (s1[m] + g[m] * (u - s2[m])),
            low = s2[m] + g[m] * bp;
          s1[m] = 2 * bp - s1[m];
          s2[m] = 2 * low - s2[m];
        }
        const hit = this.x < 0 ? 3 : 1,
          acc = (this.pm - p) * this.mu - (wl / L.q) * (this.x < 0 ? 2.5 : 1) * this.v - hit * wl * wl * (this.x - this.rest); // Optional nonlinear lip force and radiated air jet, integrated at the bore rate.
        const extra = embouchure ? embouchure.step(this, wl, p, u, hiss) : 0;
        this.v += (acc + extra) * dt;
        this.x += this.v * dt;
        if (this.x > 0.004) {
          this.x = 0.004;
          this.v = Math.min(0, this.v);
        }
        this.mean += 0.004 * (p - this.mean);
        this.size += 0.004 * (Math.abs(p - this.mean) - this.size);
        this.since++; // one cycle: the mouthpiece pressure climbs through its middle after having been well below it
        if (p < this.mean - 0.8 * this.size) this.up = true;
        if (this.up && p > this.mean && this.since > (0.7 * fs) / this.f0) {
          const was = this.since;
          this.period = this.period && Math.abs(was - this.period) < 0.15 * this.period ? this.period + 0.06 * (was - this.period) : was;
          this.since = 0;
          this.up = false;
        }
        // outgoing wave, steepened in four stretches of tube: the higher the pressure the faster it travels
        let w = 0.5 * (p + ZC * u) + (embouchure ? embouchure.jet : 0);
        this.dc += 0.0006 * (w - this.dc);
        w -= this.dc;
        const k = ((1.2 * 1.55) / 343 / RHOC2) * fs * this.K * 0.25;
        for (let s = 0; s < 4; s++) {
          const base = s * 1024;
          line[base + this.w] = w;
          let d = 60 - Math.max(-55, Math.min(55, k * tap[s]));
          d = 60 - Math.max(-55, Math.min(55, k * this.read(base, d)));
          w = this.read(base, d);
          tap[s] = w;
          lp[s] += 0.86 * (w - lp[s]);
          w = lp[s];
        }
        this.w = (this.w + 1) & 1023;
        // the bell: below about 1.3 kHz most of the wave turns back into the tube
        const hc = 1 - Math.exp((-2 * Math.PI * 1300) / fs);
        this.h1 += hc * (w - this.h1);
        let rad = w - this.h1;
        this.h3 += this.hc2 * (rad - this.h3);
        rad -= this.h3;
        {
          const g = this.lpg,
            bp = this.lpd * (this.q1 + g * (rad - this.q2)),
            lo = this.q2 + g * bp;
          this.q1 = 2 * bp - this.q1;
          this.q2 = 2 * lo - this.q2;
          rad = lo;
        } // off the axis of the bell the top falls away
        // halve the rate again
        d1[0] += 0.55 * (rad - d1[0]);
        d1[1] += 0.55 * (d1[0] - d1[1]);
        y += d1[1];
      }
      this.even += (this.evenTo - this.even) * 0.0008;
      y *= 0.5 * 0.00012 * this.even;
      out[i] += y;
      if (this.id === null && this.pmTo === 0 && Math.abs(y) < 1e-6) this.quiet++;
      else this.quiet = 0;
    }
  }
  read(base, d) {
    const r = this.w - d + 2048,
      i = Math.floor(r),
      f = r - i,
      l = this.line,
      a = l[base + ((i - 1) & 1023)],
      b = l[base + (i & 1023)],
      c = l[base + ((i + 1) & 1023)],
      e = l[base + ((i + 2) & 1023)];
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)));
  }
}
// Reduced-order valve network for the Glass trumpet's existing impedance modes.
// Each piston exposes two paths. Project the mean delay and the energy lost to
// phase cancellation back into the resonators, leaving their state intact.
const steps = [2, 1, 3];
const length = steps.map((d) => 2 ** (d / 12) - 1);
const transit = 1 / (2 * 116.54); // one-way effective open bore delay in seconds

class Valves {
  constructor() {
    this.open = new Float64Array(3); // bypass area fractions
    this.start = new Float64Array(3);
    this.goal = new Float64Array(3);
    this.remaining = 0;
  }
  set(mask, samples) {
    this.start.set(this.open);
    let changed = false;
    for (let i = 0; i < 3; i++) {
      this.goal[i] = +mask.includes(String(i + 1));
      if (this.goal[i] !== this.start[i]) changed = true;
    }
    this.remaining = this.duration = changed ? samples : 0;
    if (!this.remaining) this.open.set(this.goal);
  }
  advance(samples) {
    this.remaining -= samples;
    const t = 1 - this.remaining / this.duration;
    const a = t * t * (3 - 2 * t);
    // Cascading compensated valve lengths preserves the base fingering at rest.
    let scale = 1;
    for (let i = 0; i < 3; i++) {
      this.open[i] = this.start[i] + a * (this.goal[i] - this.start[i]);
      scale *= 1 + this.open[i] * length[i];
    }
    return 12 * Math.log2(scale);
  }
  load(tube) {
    // |(1-a) + a exp(-j*w*delay)|² for each parallel section.
    // Map the accumulated one-way loss to modal damping. Limit the effect
    // near a transmission zero where the single-pole approximation fails.
    const trip = transit * 2 ** ((tube.drop + tube.slide) / 12);
    tube.V = 0;
    for (let m = 0; m < tube.g.length; m++) {
      const g = tube.g[m],
        omega = 2 * tube.fs * Math.atan(g);
      let power = 1;
      for (let j = 0; j < 3; j++) {
        const a = this.open[j];
        if (a > 0 && a < 1) power *= 1 - 4 * a * (1 - a) * Math.sin(0.5 * omega * transit * length[j]) ** 2;
      }
      const loss = -Math.log(Math.max(0.05, power)) / (trip * omega);
      tube.a[m] = 1 / (1 / tube.a[m] + g * loss);
      tube.V += tube.b[m] * g * tube.a[m];
    }
  }
}

// Connect the valve network to the bore resonators.
// Adapt only the bore loading and breath gesture during fingering changes.
class Trumpet extends Bore {
  // Keep the C4 lip setting across the unstable C-sharp fingering.
  hold(v, midi, k) {
    // The film fit starts at Bb3. The app can lower its first open note
    // by all six semitones. Stabilize that second partial at both device rates.
    if (midi <= 58) {
      if (k === 1) return midi < 56 ? 0.7 : 0.76;
      if (k === 2) return midi === 56 || midi === 57 ? 3000 : 2150;
      if (k === 3) return midi >= 57 ? 1.25 : 0.5;
      if (k === 4) return midi === 56 || midi === 57 ? 0.12 : 0.18;
      if (k === 5) return 0.0001;
      if (k === 6) return midi < 56 ? 13 : 9;
    }
    if (midi === 60 || midi === 61) {
      if (k === 1) return 0.79;
      if (k === 2) return (midi === 60 ? 3400 : 3270) * 2 ** (1.61 * (v - 0.68));
      if (k === 3 && midi === 61) return 1.05;
      if (k === 4) return 0.25;
      if (k === 5) return 0.0001;
    }
    return super.hold(v, midi, k);
  }

  valves = new Valves();
  settling = 0;
  lipTime = 0;
  tune() {
    super.tune();
    if (this.valves?.remaining) this.valves.load(this);
  }

  event(e) {
    const slot = this.n;
    const linked = e.type === "on" && e.slur && this.id !== null;
    const nearby = linked && Math.abs(e.midi - 69 - 12 * Math.log2(this.f0 / 440)) < 5.5;
    super.event(e);
    if (e.type === "valves") {
      this.valves.set(e.mask, Math.round(0.012 * this.sr));
      return;
    }
    if (e.type !== "on") return;
    const crossing = nearby && slot !== this.n;
    const wide = nearby && !crossing && Math.abs(this.dropTo - this.drop) >= 3;
    const ms = wide ? 6 : crossing && this.n < slot ? 3 : 5;
    this.valves.set(fingering(e.midi).mask, linked ? Math.round(0.001 * ms * this.sr) : 0);
    this.settling = nearby ? Math.round(0.11 * this.sr) : 0;
    this.lipTime = crossing ? Math.round(0.001 * ms * this.sr) : 0;
    if (nearby) {
      this.dip = wide || crossing ? 0.04 : 0.13;
      if (this.n > slot) this.push += 0.24;
    }
    if (!linked) {
      this.moving = 0;
      this.tune();
    }
  }

  process(out, from, to) {
    while (from < to && (this.settling || this.valves.remaining || this.lipTime)) {
      const v = this.valves;
      const step = Math.min(to - from, 16 - (from & 15), v.remaining || Infinity, this.lipTime || Infinity, this.settling || Infinity);
      if (this.lipTime) {
        const move = step / this.lipTime;
        this.slide += (this.slideTo - this.slide) * move;
        this.fl += (this.flTo - this.fl) * move;
        this.lipTime -= step;
      }
      const target = this.dropTo;
      if (v.remaining) {
        const drop = v.advance(step);
        this.drop = this.dropTo = v.remaining ? drop : target;
        this.moving = 0;
        this.tune();
      }
      // Ignore cycles spanning two pitches before judging a wrong harmonic.
      if (this.settling) {
        this.lost = 0;
        this.settling -= step;
      }
      super.process(out, from, from + step);
      this.dropTo = target;
      from += step;
    }
    if (from < to) super.process(out, from, to);
  }
}
// The valve network and lips share the same pressure state.
// The lip correction feeds back into the bore on the next
// substep, while the air jet travels down the outgoing delay line.

class Embouchure {
  strength = 0.012;
  jet = 0;
  dynamic = 0;
  weight = 0;
  stretch = 0;
  attack = 0;
  constructor(fs) {
    this.slew = 1 - Math.exp(-1 / (0.018 * fs));
    this.decay = Math.exp(-1 / (0.052 * fs));
  }
  step(t, wl, pressure, flow, hiss) {
    // The film score uses a narrow breath range. Smooth the automation
    // before expanding it into a timbre trajectory.
    const intensity = Math.max(0, Math.min(1, ((t.level ?? 0) - 0.645) / 0.102));
    this.dynamic += this.slew * (intensity - this.dynamic);
    const d = this.dynamic;
    this.attack *= this.decay;
    // Steeper outgoing pressure fronts transfer energy to the upper partials.
    t.K = 0.085 + 1.65 * d * d * d + 0.85 * this.attack;
    const drop = Math.abs(t.pm - pressure);
    const jetPressure = Math.min(1.5, Math.sqrt(drop / 3500));
    this.jet = hiss * t.air * jetPressure * Math.abs(flow) * 3.9e6 * (0.035 + 0.5 * this.attack);
    // Cubic spring near equilibrium. Saturate the incremental stiffness at
    // wide openings to keep the fixed integrator stable through lip contact.
    const y = t.x - t.rest;
    const y2 = y * y * 1e6;
    const k = y2 / (1 + 0.5 * y2);
    // Remove the recent energy-weighted mean stiffness to reduce pitch drift.
    this.weight += this.slew * (y2 - this.weight);
    this.stretch += this.slew * (y2 * k - this.stretch);
    return -wl * wl * y * this.strength * (0.6 + d) * (k - this.stretch / (this.weight + 0.001));
  }
}
export class ExpressiveTrumpet extends Trumpet {
  embouchure = new Embouchure(this.fs);
  event(e) {
    if (e.type === "on" && (!e.slur || this.id === null)) this.embouchure.attack = 1;
    const fall = e.type === "on" && e.slur && this.id !== null && 69 + 12 * Math.log2(this.f0 / 440) - e.midi > 3.5;
    super.event(e);
    // Give the lips a head start on a large descending valve change.
    if (fall && this.valves.remaining) {
      this.lipTime = Math.round(this.sr * 0.005);
      this.dip = 0.35;
    }
  }
}

// One continuous lip and bore for the live controls and the two clocked pieces.
// Pitch is concert MIDI. Breath dropping to zero closes the gate.
export class LiveTrumpet {
  constructor(sr) {
    this.horn = new ExpressiveTrumpet(sr);
    this.horn.event({ type: "set", key: "mic", value: 2450 });
    this.frame = 0;
    this.buf = new Float32Array(16);
    this.serial = 0;
    this.target = 0;
    this.breath = 0;
  }
  sample(pitch, breath) {
    const h = this.horn;
    if (breath <= 0 || pitch <= 0) {
      if (h.id !== null) h.event({ type: "off", id: h.id });
      if (h.quiet > h.sr) return 0;
    } else {
      const key = Math.min(82, Math.max(52, Math.round(pitch)));
      const velocity = Math.min(0.75, Math.max(0.65, breath));
      if (h.id === null || this.key !== key) {
        h.event({ type: "on", midi: key, id: ++this.serial, velocity, slur: h.id !== null });
        this.key = key;
        this.target = key;
        this.breath = velocity;
      }
      // Follow fractional slider positions without rounding the pitch readout
      // or retriggering the tongue. Update slow controls once per 16 frames.
      if (this.frame === 0 && (this.target !== pitch || Math.abs(this.breath - velocity) > 0.0001)) {
        const delta = pitch - this.target;
        if (delta) {
          h.f0 = 440 * 2 ** ((pitch - 69) / 12);
          h.slideTo -= delta;
          h.slide -= delta;
          h.tune();
          this.target = pitch;
        }
        h.event({ type: "breath", value: velocity });
        this.breath = velocity;
      }
    }
    const i = this.frame;
    this.buf[i] = 0;
    h.process(this.buf, i, i + 1);
    this.frame = (i + 1) & 15;
    return this.buf[i];
  }
}
