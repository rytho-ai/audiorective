// A drum kit from physics: round skins that ring in the modes of a circular membrane and drop in pitch as the stretch of a hard hit relaxes,
// snare wires that rattle only while the lower skin throws them (and answer the toms and the kick through the air), cymbals as metal plates
// with hundreds of modes, and a hi-hat whose two plates are held together by a foot.
// Plain JavaScript without imports: the worklet gets this file as text (`?raw`, `export` stripped) and Node runs it as a module.

// Frequencies of the first modes of a circular membrane over the fundamental, with the number of nodal diameters of each.
const J = [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.6, 4.06, 4.15, 4.6, 5.13, 5.98, 7.02, 8.2];
const ORDER = [0, 1, 2, 0, 3, 1, 4, 2, 0, 5, 3, 6, 1, 4, 2, 0];
/** Where each piece is hit when nobody says: 0 is the centre of the head, 1 the rim. */
export const SPOTS = { kick: 0.11, snare: 0.36, tom: 0.22, hat: 0.6, ride: 0.6, crash: 0.8 };
/** General MIDI percussion numbers to pieces. */
export const PIECES = {
  31: "sticks",
  35: "kick",
  36: "kick",
  37: "sidestick",
  38: "snare",
  40: "snare",
  41: "floor",
  42: "hat",
  43: "floor",
  44: "pedal",
  45: "tomLo",
  46: "open",
  47: "tomLo",
  48: "tomHi",
  49: "crash",
  50: "tomHi",
  51: "ride",
  53: "bell",
  57: "crash",
  59: "ride",
};

// A note carries one number besides its pitch: velocity (7 bits) and the place on the piece share it, so both reach the kernel on the same sample.
export function packHit(velocity, spot) {
  const v = Math.max(1, Math.min(127, Math.round(velocity * 127)));
  const s = spot === undefined || spot === null ? 0 : 0.05 + 0.9 * Math.max(0, Math.min(1, spot));
  return (v + s) / 128;
}
export function unpackHit(x) {
  const y = x * 128;
  const v = Math.floor(y + 1e-4);
  const s = y - v;
  return { velocity: v / 127, spot: s < 0.02 ? undefined : Math.max(0, Math.min(1, (s - 0.05) / 0.9)) };
}

/** Bessel function of the first kind, by its integral; used once per mode at a stroke. */
function besselJ(m, x) {
  let sum = 0;
  for (let k = 0; k < 24; k++) {
    const t = (Math.PI * (k + 0.5)) / 24;
    sum += Math.cos(m * t - x * Math.sin(t));
  }
  return sum / 24;
}
const reach = (i, spot) => Math.abs(besselJ(ORDER[i], 2.405 * J[i] * 0.9 * spot)) + 0.14;

class Skin {
  constructor(sr, f0, n, t60, tilt, air) {
    this.sr = sr;
    this.n = n;
    this.f = J.slice(0, n).map((r, i) => f0 * (i ? 1 + (r - 1) * air : 1));
    this.d = this.f.map((f) => 6.91 / (t60 * Math.pow(f0 / f, tilt)) / sr);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.stretch = 0;
    this.relax = Math.exp(-1 / (0.03 * sr));
    this.gain = new Float64Array(n).fill(1);
    this.on = false;
    this.k = 0;
    this.c = new Float64Array(n);
    this.s = new Float64Array(n);
  }
  push(i, x) {
    this.im[i] += x;
    this.on = true;
  }
  step() {
    if (!this.on) return 0;
    const n = this.n,
      re = this.re,
      im = this.im,
      c = this.c,
      s = this.s,
      gain = this.gain;
    if ((this.k++ & 7) === 0)
      for (let i = 0; i < n; i++) {
        const w = (6.2832 * this.f[i] * (1 + this.stretch)) / this.sr,
          e = 1 - this.d[i];
        c[i] = Math.cos(w) * e;
        s[i] = Math.sin(w) * e;
      }
    this.stretch *= this.relax;
    let y = 0,
      m = 0;
    for (let i = 0; i < n; i++) {
      const a = re[i] * c[i] - im[i] * s[i],
        b = re[i] * s[i] + im[i] * c[i];
      re[i] = a;
      im[i] = b;
      y += a * gain[i];
      m += Math.abs(a) + Math.abs(b);
    }
    if (m < 1e-7) {
      this.on = false;
      this.k = 0;
      re.fill(0);
      im.fill(0);
    }
    return y;
  }
}

// A cymbal: modes at constant density, as in a thin plate. Modes that have died away (the high ones first) are no longer computed.
class Plate {
  constructor(sr, rnd, n, lo, hi, t60lo, t60hi, climb) {
    this.n = n;
    this.c = new Float64Array(n);
    this.s = new Float64Array(n);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.a = new Float64Array(n);
    this.up = new Float64Array(n);
    this.w = new Float64Array(n);
    this.f = new Float64Array(n);
    this.d = new Float64Array(n);
    this.sr = sr;
    this.on = false;
    this.hold = 1;
    this.live = 0;
    this.k = 0;
    for (let i = 0; i < n; i++) {
      const f = lo * Math.pow(hi / lo, Math.pow((i + rnd() * 0.9) / n, 0.62));
      this.f[i] = f;
      const w = (6.2832 * f) / sr,
        t = t60lo * Math.pow(f / lo, Math.log(t60hi / t60lo) / Math.log(hi / lo));
      this.d[i] = Math.exp(-6.91 / (t * sr));
      this.c[i] = Math.cos(w);
      this.s[i] = Math.sin(w);
      this.up[i] = 1 - Math.exp(-1 / ((0.0004 + climb * Math.pow(f / hi, 1.2)) * sr));
      this.w[i] = 0.35 + 0.65 * rnd();
    }
  }
  hit(v, edge, rnd, v0, bright) {
    const n = this.n;
    this.on = true;
    this.live = n;
    for (let i = 0; i < n; i++) {
      const x = this.f[i] / 1000,
        soft = 1 / (1 + Math.pow(x / (11 + 14 * v0), 2)),
        low = Math.pow(x / (x + edge), 1.6) * (1 + bright * x);
      this.a[i] += v * soft * low * this.w[i] * (0.6 + 0.8 * rnd()) * (rnd() > 0.5 ? 1 : -1);
    }
  }
  step() {
    if (!this.on) return 0;
    const c = this.c,
      s = this.s,
      re = this.re,
      im = this.im,
      a = this.a,
      up = this.up,
      d = this.d,
      h = this.hold,
      n = this.live;
    let y = 0;
    for (let i = 0; i < n; i++) {
      const g = a[i] * up[i];
      a[i] -= g;
      const x = (re[i] * c[i] - im[i] * s[i]) * d[i] * h,
        z = (re[i] * s[i] + im[i] * c[i]) * d[i] * h + g;
      re[i] = x;
      im[i] = z;
      y += x;
    }
    if ((++this.k & 511) === 0) {
      let top = n;
      while (top > 0) {
        const i = top - 1;
        if (re[i] * re[i] + im[i] * im[i] + a[i] * a[i] > 4e-11) break;
        re[i] = im[i] = a[i] = 0;
        top--;
      }
      this.live = top;
      if (top === 0) this.on = false;
    }
    return y;
  }
}

export class Kit {
  constructor(sampleRate) {
    const sr = (this.sr = sampleRate);
    this.seed = 91;
    const r = () => (this.seed = (this.seed * 16807) % 2147483647) / 2147483647;
    this.r = r;
    this.kick = new Skin(sr, 57, 16, 0.62, 0.62, 0.98);
    this.kick.gain.set([1, 1.25, 1.1, 0.8, 0.5, 0.34, 0.24, 0.3, 0.3, 0.3, 0.34, 0.38, 0.4, 0.4, 0.4]);
    this.snare = new Skin(sr, 188, 12, 0.34, 0.3, 0.95);
    this.under = new Skin(sr, 335, 8, 0.2, 0.3, 1);
    this.hi = new Skin(sr, 150, 10, 0.62, 0.45, 0.95);
    this.lo = new Skin(sr, 116, 10, 0.74, 0.45, 0.95);
    this.floor = new Skin(sr, 86, 10, 0.95, 0.45, 0.95);
    this.hat = new Plate(sr, r, 210, 420, 16500, 2.0, 1.3, 0.003);
    this.ride = new Plate(sr, r, 220, 260, 16500, 5.0, 1.5, 0.008);
    this.crash = new Plate(sr, r, 260, 230, 16000, 4.0, 2.2, 0.03);
    this.bell = new Skin(sr, 590, 5, 2.4, 0.25, 2.1);
    this.wood = new Skin(sr, 1480, 4, 0.045, 0.4, 1.35);
    this.rim = new Skin(sr, 780, 6, 0.085, 0.35, 1.25);
    this.pulses = [];
    this.pending = [];
    this.wire = 0;
    this.wireLevel = 0;
    this.w1 = 0;
    this.w2 = 0;
    this.tap = 0;
    this.tapDecay = Math.exp(-1 / (0.0016 * sr));
    this.t1 = 0;
    this.out1 = 0;
    this.idle = true;
    this.lp = 1 - Math.exp((-6.2832 * 8200) / sr);
    this.hp = 1 - Math.exp((-6.2832 * 1100) / sr);
    this.wd = Math.exp(-1 / (0.068 * sr));
    this.dc = 0;
    // The hi-hat: 0 is pressed shut, 1 is wide open. `foot` is the last position the pedal was told.
    this.open = 0;
    this.foot = 0;
    this.hatHit = 0.5;
    this.rattle = 0;
  }
  // A beater or stick: a short push whose length falls with speed; where it lands decides which modes it finds.
  // At the default place this is the sound the kit was voiced with; away from it each mode follows the shape of its own nodal circles.
  strike(skin, v, ms, spot, home, amount) {
    const n = Math.max(4, Math.round((ms * 0.001 * this.sr) / (0.7 + 0.6 * v)));
    const w = new Array(skin.n);
    for (let i = 0; i < skin.n; i++) {
      const base = i === 0 ? 1 - 0.55 * home : Math.abs(Math.sin((i + 1) * 1.7 * (0.35 + home))) * (0.55 + 0.6 * home);
      const place = spot === home ? 1 : (reach(i, spot) / reach(i, home)) * (1 + (spot - home) * (i ? 0.7 : -0.3));
      w[i] =
        ((amount * base * Math.max(0.05, Math.min(4, place)) * (0.9 + 0.2 * this.r()) * 6.2832 * skin.f[0]) / Math.sqrt(skin.f[i] * skin.f[0])) * 1;
    }
    this.pulses.push({ skin, n, k: 0, w });
  }
  /** Hold time of the hi-hat for its present openness, as a factor per sample. */
  holdFor() {
    const closed = 0.022 + 0.034 * this.hatHit;
    return Math.exp(-1 / (closed * Math.pow(0.36 / closed, Math.pow(this.open, 0.8)) * this.sr));
  }
  /** The left foot: 0 shut, 1 wide open. Closing an open hat makes it chick. */
  pedal(openness) {
    if (openness === this.foot) return;
    this.foot = openness;
    if (openness < 0.1 && this.open > 0.25) this.chick(0.45);
    else this.open = openness;
    this.hat.hold = this.holdFor();
  }
  chick(v) {
    this.open = 0;
    this.hatHit = v * 0.6;
    this.hat.hold = this.holdFor();
    this.hat.hit(v * 0.12, 3.4, this.r, v * 0.7, 0.2);
    this.tap = Math.max(this.tap, 0.045 * v);
    this.idle = false;
  }
  hit(note, velocity, spot) {
    const piece = PIECES[note];
    if (!piece || !(velocity > 0)) return;
    const v = Math.min(1, Math.max(0.02, velocity * (0.94 + 0.12 * this.r()))),
      s = this.r() * 0.12;
    this.idle = false;
    if (piece === "kick") {
      const at = spot === undefined ? SPOTS.kick : spot;
      this.strike(this.kick, v, 2.3, spot === undefined ? 0.05 + s : at, spot === undefined ? 0.05 + s : SPOTS.kick, 0.00085 * v);
      this.kick.stretch = 0.42 * v * v + 0.1;
      this.tap = Math.max(this.tap, 0.05 * v * v);
      this.wire = Math.max(this.wire, 0.07 * v);
    } else if (piece === "snare") {
      const home = 0.25 + s * 2,
        at = spot === undefined ? home : spot,
        from = spot === undefined ? home : SPOTS.snare;
      this.strike(this.snare, v, 1.5, at, from, 0.001 * v);
      this.strike(this.under, v, 1.2, at, from, 0.00036 * v);
      if (at > 0.88) this.strike(this.rim, v, 0.3, 0.3, 0.3, 0.00075 * v * (at - 0.88) * 8);
      this.snare.stretch = 0.09 * v * v;
      this.tap = Math.max(this.tap, 0.1 * v);
      this.wire = Math.max(this.wire, v);
    } else if (piece === "sidestick") {
      this.strike(this.rim, v, 0.35, 0.3 + s, 0.3 + s, 0.0017 * v);
      this.strike(this.snare, v, 0.8, 0.8, SPOTS.snare, 0.00012 * v);
      this.rim.stretch = 0;
      this.tap = Math.max(this.tap, 0.06 * v);
      this.wire = Math.max(this.wire, 0.08 * v);
    } else if (piece === "tomHi" || piece === "tomLo" || piece === "floor") {
      const k = piece === "tomHi" ? this.hi : piece === "tomLo" ? this.lo : this.floor,
        home = 0.15 + s;
      this.strike(k, v, piece === "floor" ? 2.6 : 2.2, spot === undefined ? home : spot, spot === undefined ? home : SPOTS.tom, 0.00056 * v);
      k.stretch = 0.16 * v * v;
      this.tap = Math.max(this.tap, 0.035 * v);
      this.wire = Math.max(this.wire, 0.09 * v);
    } else if (piece === "hat" || piece === "open") {
      this.open = piece === "open" ? Math.max(this.foot, 0.95) : this.foot;
      this.hatHit = v;
      this.hat.hold = this.holdFor();
      // nearer the edge: more wash; nearer the bell: thinner and more pitched
      const at = spot === undefined ? SPOTS.hat : spot,
        o = this.open;
      this.hat.hit(v * (0.17 - 0.02 * o), (2.6 - 0.2 * o) * (1 + (SPOTS.hat - at) * 0.9), this.r, v, 0.3 - 0.04 * o);
      if (piece === "hat") this.tap = Math.max(this.tap, 0.03 * v);
    } else if (piece === "pedal") {
      this.chick(v);
    } else if (piece === "ride" || piece === "bell") {
      const at = piece === "bell" ? 0.05 : spot === undefined ? SPOTS.ride : spot,
        cup = at < 0.25;
      this.ride.hit(v * (cup ? 0.022 : 0.055) * (at > 0.85 ? 1.25 : 1), 2.8 * (1 + (SPOTS.ride - at) * 1.2), this.r, v, at > 0.85 ? 0.15 : 0.5);
      if (cup) this.strike(this.bell, v, 0.6, 0.3, 0.3, 0.00034 * v);
    } else if (piece === "crash") {
      const at = spot === undefined ? SPOTS.crash : spot;
      this.crash.hit(v * 0.085, 2.6 * (1 + (SPOTS.crash - at) * 1.1), this.r, v, 0.55);
    } else if (piece === "sticks") {
      this.strike(this.wood, v, 0.35, 0.3 + s, 0.3 + s, 0.0011 * v);
      this.wood.f = [1480, 2350, 3720, 5100].map((f) => f * (0.97 + 0.06 * this.r()));
      this.tap = Math.max(this.tap, 0.05 * v);
    }
  }
  /** Holds a note until `frame`, then strikes it: every voice of the module hands its hit in here. */
  queue(frame, note, packed) {
    this.pending.push({ frame, note, packed });
    this.idle = false;
  }
  /** One sample of the whole kit at `frame`; `foot` is the hi-hat pedal. */
  tick(frame, foot) {
    this.pedal(foot);
    const q = this.pending;
    for (let k = 0; k < q.length; k++)
      if (q[k].frame <= frame) {
        const e = q[k],
          h = unpackHit(e.packed);
        q.splice(k--, 1);
        this.hit(e.note, h.velocity, h.spot);
      }
    return this.sample();
  }
  sample() {
    if (this.idle) return 0;
    const pulses = this.pulses;
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k],
        f = Math.sin((Math.PI * (p.k + 0.5)) / p.n);
      for (let m = 0; m < p.w.length; m++) p.skin.push(m, f * p.w[m]);
      if (++p.k >= p.n) pulses.splice(k, 1);
    }
    const noise = this.r() * 2 - 1;
    const kick = this.kick.step(),
      hi = this.hi.step(),
      lo = this.lo.step(),
      floor = this.floor.step();
    // the air between the drums: toms and kick drive the snare's lower skin, which answers where its own modes are near
    const air = 0.6 * hi + 0.7 * lo + 0.7 * floor + 0.5 * kick;
    if (air !== 0 && Math.abs(air) > 2e-4) {
      this.under.push(0, air * 0.0016);
      this.under.push(1, air * 0.0012);
    }
    const sn = this.snare.step(),
      un = this.under.step() + sn * 0.35;
    // the wires: thrown by the lower skin, landing as many tiny blows
    const speed = Math.abs(un - this.out1);
    this.out1 = un;
    this.wireLevel = Math.max(this.wireLevel * this.wd, Math.min(1, speed * 2.2) * this.wire);
    if (this.wireLevel < 1e-5) this.wire *= 0.999;
    const throwing = this.wireLevel * (0.55 + 0.45 * Math.min(1, Math.abs(un) * 1.3));
    this.w1 += this.lp * (noise * throwing - this.w1);
    this.w2 += this.hp * (this.w1 - this.w2);
    const wires = this.w1 - this.w2;
    this.tap *= this.tapDecay;
    this.t1 += 0.42 * (noise * this.tap - this.t1);
    let hat = this.hat.step();
    // half open: the two plates touch and buzz against each other
    const buzz = 4 * this.open * (1 - this.open);
    if (buzz > 0.01) {
      this.rattle += 0.12 * (noise - this.rattle);
      hat *= 1 + buzz * 2.4 * this.rattle;
    }
    const y =
      1.5 * kick +
      0.95 * sn +
      3.6 * wires +
      1.1 * hi +
      1.15 * lo +
      1.25 * floor +
      this.t1 +
      hat +
      this.ride.step() +
      this.crash.step() +
      this.bell.step() +
      0.9 * this.wood.step() +
      0.8 * this.rim.step();
    this.dc += 0.0008 * (y - this.dc);
    const out = 0.62 * Math.tanh(1.1 * (y - this.dc));
    if (
      !this.kick.on &&
      !this.snare.on &&
      !this.under.on &&
      !this.hi.on &&
      !this.lo.on &&
      !this.floor.on &&
      !this.hat.on &&
      !this.ride.on &&
      !this.crash.on &&
      !this.bell.on &&
      !this.wood.on &&
      !this.rim.on &&
      !pulses.length &&
      !this.pending.length &&
      this.wireLevel < 1e-5 &&
      this.tap < 1e-6
    ) {
      this.idle = true;
      this.dc = this.w1 = this.w2 = this.t1 = this.wire = this.wireLevel = this.out1 = 0;
    }
    return out;
  }
}
