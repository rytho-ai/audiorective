// Six independently metered electric strings. Each delay loop follows one
// polarization of a stiff string. The two pickup taps span the magnet.
// The studio routes the resulting signals through its own pedals, amp and cab.
const TAU = 2 * Math.PI,
  N = 4096,
  MASK = N - 1,
  M = 8;
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

const GUITAR = {
  open: [40, 45, 50, 55, 59, 64],
  B: [6e-5, 4.5e-5, 3.5e-5, 6.5e-5, 4e-5, 2.5e-5], // stiffness of the open strings (three wound, three plain)
  lossA: 0.2, // 1/T60 = lossA + lossB * (f - 150 Hz), fitted to the DI references
  neck: 0.25,
  bridge: 0.07, // pickup positions and magnetic width, fractions of the open length
  level: 0.28,
};

// Phase delay in samples at w of a first-order allpass (a + z^-1)/(1 + a z^-1).
const apDelay = (a, w) => 1 - (2 * Math.atan2(a * Math.sin(w), 1 + a * Math.cos(w))) / w;
// Loss shelf (1-d) + d(1-p)/(1 - p z^-1): magnitude in dB of loss per unit d (linearised) and phase delay.
const shelfLoss = (p, w) => {
  const c = Math.cos(w),
    den = 1 - 2 * p * c + p * p;
  return 8.686 * (1 - ((1 - p) * (1 - p * c)) / den);
};
const shelfDelay = (p, d, w) => {
  const c = Math.cos(w),
    s = Math.sin(w),
    den = 1 - 2 * p * c + p * p,
    re = 1 - d + (d * (1 - p) * (1 - p * c)) / den,
    im = (-d * (1 - p) * p * s) / den;
  return -Math.atan2(im, re) / w;
};

class Polar {
  constructor() {
    this.buf = new Float64Array(N);
    this.pos = 0;
    this.ap = new Float64Array(M);
    this.h = new Float64Array(6);
    this.clear();
  }
  clear() {
    this.buf.fill(0);
    this.ap.fill(0);
    this.l1 = 0;
    this.l2 = 0;
    this.D = 100;
    this.di = 0;
    this.g = 0.99;
  }
  // 6-point Lagrange read, D samples behind the write position (D > 3)
  setDelay(D) {
    this.D = D;
    const di = Math.floor(D) - 2,
      x = D - di;
    this.di = di;
    const h = this.h;
    for (let k = 0; k < 6; k++) {
      let v = 1;
      for (let j = 0; j < 6; j++) if (j !== k) v *= (x - j) / (k - j);
      h[k] = v;
    }
  }
}

class Wire {
  constructor() {
    this.pol = [new Polar(), new Polar()];
    this.exc = new Float64Array(N + 1024);
    this.excN = 0;
    this.excI = 0;
    this.active = false;
    this.low = 0;
    this.midi = 0;
    this.f = 100;
    this.fTo = 100;
    this.cents = 0.3;
    this.sharp = 0;
    this.relax = 9;
    this.glide = 0;
    this.glideN = 1;
    this.fFrom = 100;
    this.d1 = 0;
    this.d2 = 0;
    this.a = 0;
    this.tap1 = 10;
    this.tap2 = 12;
    this.flux = 0;
    this.quiet = 0;
    this.kill = 0;
    this.killG = 1;
    this.killN = 0;
    this.fade = 0;
    this.mute = 0;
    this.hold = 0;
    this.g0 = [0.99, 0.99];
  }
}

export const setups = {
  hollow: { pickup: 0.04, drive: 0.1, pickAt: 0.215, pickW: 0.011, aperture: 0.045, lossB: 0.00039, tone: -0.21 },
  clean: { pickup: 0.37, drive: 0.19, pickAt: 0.16, pickW: 0.006, aperture: 0.024, lossB: 0.00024, tone: 0.035 },
  edge: { pickup: 0.93, drive: 0.59, pickAt: 0.104, pickW: 0.004, aperture: 0.018, lossB: 0.00019, tone: 0.17 },
};
function stringModes(open, sr) {
  return open.flatMap((note, index) =>
    [1, 2, 3].map((partial) => {
      const w = (2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * partial) / sr;
      const r = Math.exp((-6.91 * partial ** 0.45) / (0.42 * sr));
      return { index, a: 2 * r * Math.cos(w), b: -r * r, g: 2 * (1 - r) * Math.sin(w), x: 0, y: 0 };
    }),
  );
}

export class Strings {
  constructor(sr) {
    this.sr = sr;
    this.cfg = { ...GUITAR };
    this.s = GUITAR.open.map(() => new Wire());
    this.seed = 22222;
    this.p1 = Math.exp((-TAU * 900) / sr);
    this.p2 = Math.exp((-TAU * 3500) / sr);
    this.rings = stringModes(GUITAR.open, sr);
    this.opt = { pick: 0.5, damping: 0.34, mute: 0 };
    this.frame = 0;
    this.sleep = true;
    this.pending = [];
    this.setup("clean");
  }
  setup(name) {
    if (!Object.hasOwn(setups, name)) return;
    const profile = setups[name];
    Object.assign(this.cfg, profile);
    this.opt.pickup = profile.pickup;
    this.cutoff = 1 - Math.exp((-TAU * 3400 * (0.6 + 0.73 * (0.55 + profile.tone))) / this.sr);
    this.drive = 0.55 * 10 ** (profile.drive * 1.5);
  }
  rand() {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return this.seed / 4294967296;
  }
  jit(a) {
    return (this.rand() * 2 - 1) * a;
  }
  // Messages from the clock can arrive out of order, including a pitch
  // change in the middle of the same audio block as its note.
  send(m, now) {
    if (m.kind === "set") {
      if (m.key === "voicing") this.setup(Object.keys(setups)[Math.round(m.value * 2)]);
      else if (m.key === "pluck") this.opt.pick = 1 - m.value;
      else if (m.key === "mute") this.opt.mute = m.value;
      else if (m.key === "pickup" || m.key === "damping") this.opt[m.key] = m.value;
      if (m.key === "damping" || m.key === "voicing" || m.key === "pickup") {
        for (const s of this.s)
          if (s.active) {
            if (m.key !== "pickup") {
              this.losses(s);
              this.tune(s);
            }
            this.taps(s);
          }
      }
      return;
    }
    if (m.kind === "mute") {
      this.pending.length = 0;
      for (const s of this.s)
        if (s.active) {
          s.hold = 0;
          s.fade = 1;
        }
      for (const mode of this.rings) mode.x = mode.y = 0;
      return;
    }
    m.frame = m.when == null ? now : Math.round(m.when * this.sr);
    let i = this.pending.length;
    while (i && this.pending[i - 1].frame > m.frame) i--;
    this.pending.splice(i, 0, m);
  }
  apply(m) {
    const s = this.s[m.string];
    if (!s || !(m.hz > 0)) return;
    const midi = 69 + 12 * Math.log2(m.hz / 440);
    if (m.kind === "pluck") {
      this.on({ midi, string: m.string, velocity: m.velocity });
      s.fade = 0;
      s.started = this.frame;
      this.sleep = false;
      return;
    }
    if (m.kind !== "pitch" || !s.hold) return;
    const distance = Math.abs(s.midi - midi);
    if (distance > 0.35) this.rub(s, 0.007 * Math.min(distance, 12), 0.022);
    s.fTo = m.hz;
    s.midi = midi;
    s.glide = s.glideN = Math.max(1, Math.round((this.sr * (distance > 0.35 ? 0.04 : 0.009)) / 16));
    s.fFrom = s.f;
  }
  taps(s) {
    const cfg = this.cfg,
      ratio = s.tapF / hz(cfg.open[s.index]),
      P = this.sr / s.tapF;
    const xp = cfg.neck + (cfg.bridge - cfg.neck) * this.opt.pickup;
    s.tap1 = clamp((xp - cfg.aperture / 2) * ratio, 0.02, 0.48) * P;
    s.tap2 = clamp((xp + cfg.aperture / 2) * ratio, 0.03, 0.5) * P;
  }
  rub(s, amp, seconds) {
    const n = Math.min(s.exc.length, Math.round(seconds * this.sr));
    let lp = 0,
      i = s.excI;
    if (i >= s.excN) {
      s.exc.fill(0, 0, n);
      s.excI = 0;
      s.excN = n;
      i = 0;
    }
    for (let k = 0; k < n && i + k < s.excN; k++) {
      lp += 0.3 * (this.jit(1) - lp);
      s.exc[i + k] += amp * lp * Math.sin((Math.PI * k) / n);
    }
  }
  on(e) {
    const cfg = this.cfg,
      sr = this.sr,
      o = this.opt;
    const idx = e.string,
      s = this.s[idx];
    s.index = idx;
    const fret = clamp(e.midi - cfg.open[idx], 0, 30),
      ratio = Math.pow(2, fret / 12),
      v = clamp(e.velocity ?? 0.7, 0.02, 1);
    const was = s.active;
    s.midi = e.midi;
    s.f = s.fTo = hz(e.midi);
    s.glide = 0;
    s.hold = 1;
    s.mute = 0;
    s.quiet = 0;
    s.active = true;
    // stiffness: fit the allpass coefficient to the delay difference between the fundamental and ~3 kHz
    const P = sr / s.f,
      B = cfg.B[idx] * Math.pow(2, fret / 6),
      K = clamp(Math.round(3000 / s.f), 3, 40),
      w1 = TAU / P;
    const fK = K * s.f * Math.sqrt((1 + B * K * K) / (1 + B)),
      wK = (TAU * fK) / sr,
      want = P - (K * sr) / fK;
    let lo = -0.88,
      hi = 0;
    for (let i = 0; i < 24; i++) {
      const a = (lo + hi) / 2;
      if (M * (apDelay(a, w1) - apDelay(a, wK)) > want || M * apDelay(a, w1) > 0.5 * P) lo = a;
      else hi = a;
    }
    s.a = hi;
    this.losses(s);
    // the hand: position, width, angle and force are never twice the same
    const beta = clamp((cfg.pickAt + (0.5 - o.pick) * 0.09) * ratio * (1 + this.jit(0.14)), 0.04, 0.5);
    const force = Math.pow(v, 1.4) * (1 + this.jit(0.1));
    const halfW = cfg.pickW * 0.01 * (1.9 - v) * (1.5 - o.pick) * (1 + this.jit(0.35)); // seconds
    const L = Math.round(P),
      W = clamp(Math.round(halfW * 2 * sr), 2, L >> 1);
    const pre = Math.round(0.0035 * sr * (1 + this.jit(0.3))); // scrape before the release
    const n = pre + L + W;
    s.exc.fill(0, 0, n);
    s.excN = n;
    s.excI = 0;
    const width = beta * P;
    for (let i = 0; i < L + W; i++) {
      // rectangle of length beta*P (the derivative of the plucked triangle), rounded by the width of the pick
      let acc = 0;
      for (let k = 0; k < 8; k++) {
        const t = i - W * (0.5 + 0.5 * Math.sign(k - 3.5) * Math.sqrt(Math.abs(k - 3.5) / 3.5) * 0.9);
        if (t >= 0 && t < L) acc += clamp(width - t, 0, 1) - width / L;
      }
      s.exc[pre + i] += (force * acc) / 8;
    }
    let l1 = 0,
      l2 = 0;
    const c1 = 1 - Math.exp((-TAU * 5200) / sr),
      c2 = 1 - Math.exp((-TAU * 1800) / sr);
    const nz = 0.38 * force * (0.6 + o.pick * 0.8) * (1 + this.jit(0.6));
    for (let i = 0; i < pre + W; i++) {
      l1 += c1 * (this.jit(1) - l1);
      l2 += c2 * (l1 - l2);
      const env = i < pre ? Math.pow(i / pre, 2) : 1 - (i - pre) / W;
      s.exc[i] += nz * (l1 - l2) * env;
    }
    // the pick stops the old vibration for about one period before the new release
    s.kill = s.killN = was ? L : 0;
    s.killG = 0.25 + this.jit(0.08);
    // pickup: two taps across the magnet's width, at a fixed distance from the bridge
    s.tapF = s.f;
    this.taps(s);
    // the fretting finger arrives: louder after a change of position on a wound string
    if (fret > 0) this.rub(s, (idx < 3 ? 0.03 : 0.012) * (0.3 + this.rand()), 0.012);
    const ang = 0.55 + this.jit(0.18);
    s.g1 = Math.cos(ang);
    s.g2 = Math.sin(ang);
    s.cents = 0.65 + this.jit(0.25);
    s.sharp = 5 * v * v * (1 + this.jit(0.4));
    s.relax = 0; // a hard pluck stretches the string: sharp at first, then settles
    this.tune(s);
    if (o.mute > 0.5) s.sharp *= 0.52;
  }
  losses(s) {
    const sr = this.sr,
      cfg = this.cfg,
      f0 = s.f,
      p1 = this.p1,
      p2 = this.p2;
    let s00 = 0,
      s01 = 0,
      s02 = 0,
      s11 = 0,
      s12 = 0,
      s22 = 0,
      r0 = 0,
      r1 = 0,
      r2 = 0;
    for (let k = 0; k < 9; k++) {
      const f = k === 0 ? f0 : Math.max(f0 * 1.5, 250 * Math.pow(1.42, k));
      if (f > sr * 0.4) break;
      const want = (60 * ((cfg.lossA + cfg.lossB * Math.max(0, f - 150)) * (0.32 + 2 * this.opt.damping))) / f0,
        w = (TAU * f) / sr;
      const wt = (k === 0 ? 3 : 1) / (want * want),
        x1 = shelfLoss(p1, w),
        x2 = shelfLoss(p2, w);
      s00 += wt;
      s01 += wt * x1;
      s02 += wt * x2;
      s11 += wt * x1 * x1;
      s12 += wt * x1 * x2;
      s22 += wt * x2 * x2;
      r0 += wt * want;
      r1 += wt * x1 * want;
      r2 += wt * x2 * want;
    }
    let g = r0 / s00,
      d1 = 0,
      d2 = 0;
    for (let it = 0; it < 80; it++) {
      // non-negative least squares by coordinate descent
      g = Math.max(0, (r0 - s01 * d1 - s02 * d2) / s00);
      d1 = clamp((r1 - s01 * g - s12 * d2) / (s11 || 1), 0, 0.9);
      d2 = clamp((r2 - s02 * g - s12 * d1) / (s22 || 1), 0, 0.9);
    }
    s.d1 = d1;
    s.d2 = d2;
    s.g0[0] = Math.pow(10, -g / 20);
    s.g0[1] = Math.pow(10, -(g * 1.35 + 0.008) / 20);
  }
  tune(s) {
    const sr = this.sr;
    for (let j = 0; j < 2; j++) {
      const p = s.pol[j],
        f = s.f * Math.pow(2, (s.cents * (j ? 1.4 : -0.6) + s.sharp * Math.exp(-s.relax / 0.12)) / 1200),
        w = (TAU * f) / sr;
      p.setDelay(clamp(sr / f - M * apDelay(s.a, w) - shelfDelay(this.p1, s.d1, w) - shelfDelay(this.p2, s.d2, w), 4, N - 8));
    }
  }
  process(outputs, frame) {
    const sr = this.sr,
      p1 = this.p1,
      p2 = this.p2;
    for (let n = 0; n < outputs[0][0].length; n++) {
      this.frame = frame + n;
      while (this.pending.length && this.pending[0].frame <= this.frame) this.apply(this.pending.shift());
      if (this.sleep) continue;
      let active = false;
      let sum = 0;
      for (let i = 0; i < 6; i++) {
        const s = this.s[i];
        if (!s.active) continue;
        active = true;
        if ((this.frame & 63) === 0 && s.relax < 0.5) {
          s.relax += 64 / sr;
          this.tune(s);
        }
        if ((this.frame & 15) === 0) {
          if (s.glide > 0) {
            s.glide--;
            const t = 1 - s.glide / s.glideN,
              u = t * t * (3 - 2 * t);
            s.f = s.fFrom * Math.pow(s.fTo / s.fFrom, u + 0.035 * Math.sin(Math.PI * t * t) * t);
            this.tune(s);
          }
        }
        const attack = (this.frame - s.started) / sr;
        const contact = attack < 0.106 ? 0.013 : attack < 0.32 ? 0.024 : 0.042;
        const delta = (attack > 10 ? 1 : this.opt.mute) - s.mute;
        s.mute += clamp(delta, -1 / (0.013 * sr), 1 / (contact * sr));
        const x = s.excI < s.excN ? s.exc[s.excI++] : 0;
        let k = 1;
        if (s.kill > 0) {
          k = 1 - (1 - s.killG) * Math.min(1, s.kill / 16, (s.killN - s.kill + 1) / 16);
          s.kill--;
        }
        const damp = s.mute > 0 ? 1 - s.mute * (1 - Math.pow(10, -3 / (0.22 * s.f))) : 1;
        const d2 = s.d2 + s.mute * 0.5 * Math.max(0, 0.35 - s.d2);
        const stretch = s.tapF / s.f; // a bend changes tension, not the pickup position
        let y = 0,
          energy = 0;
        for (let j = 0; j < 2; j++) {
          const p = s.pol[j],
            b = p.buf,
            h = p.h,
            at = p.pos - p.di;
          let r =
            h[0] * b[at & MASK] +
            h[1] * b[(at - 1) & MASK] +
            h[2] * b[(at - 2) & MASK] +
            h[3] * b[(at - 3) & MASK] +
            h[4] * b[(at - 4) & MASK] +
            h[5] * b[(at - 5) & MASK];
          p.l1 = (1 - p1) * r + p1 * p.l1;
          r += s.d1 * (p.l1 - r);
          p.l2 = (1 - p2) * r + p2 * p.l2;
          r += d2 * (p.l2 - r);
          const a = s.a,
            ap = p.ap;
          for (let m = 0; m < M; m++) {
            const u = a * r + ap[m];
            ap[m] = r - a * u;
            r = u;
          }
          let v = r * s.g0[j] * damp * k + x * (j ? s.g2 : s.g1) + 1e-22;
          b[p.pos & MASK] = v;
          const t1 = s.tap1 * stretch,
            t2 = s.tap2 * stretch,
            i1 = t1 | 0,
            i2 = t2 | 0,
            f1 = t1 - i1,
            f2 = t2 - i2;
          const q1 = b[(p.pos - i1) & MASK] * (1 - f1) + b[(p.pos - i1 - 1) & MASK] * f1;
          const q2 = b[(p.pos - i2) & MASK] * (1 - f2) + b[(p.pos - i2 - 1) & MASK] * f2;
          y += (v - 0.5 * (q1 + q2)) * (j ? 0.5 * s.g2 : s.g1);
          p.pos = (p.pos + 1) & MASK;
          energy += v * v;
        }
        // distance to the pole piece: flux is not linear in the string's displacement
        s.flux = s.flux * 0.999 + (y * s.f * 4) / sr;
        const signal = y * (1 + 0.22 * s.flux + 0.12 * s.flux * s.flux);
        s.low += this.cutoff * (signal - s.low);
        const driven = s.low / Math.sqrt(1 + (s.low * this.drive) ** 2);
        const level = driven * this.cfg.level * (1 + this.cfg.drive);
        if (s.fade) {
          s.fade *= Math.exp(-1 / (0.003 * sr));
          outputs[i][0][n] = level * s.fade;
          if (s.fade < 0.00001) {
            s.active = false;
            s.low = s.flux = 0;
            for (const p of s.pol) p.clear();
          }
          continue;
        }
        outputs[i][0][n] = level;
        sum += level;
        if (energy < 1e-9 && s.excI >= s.excN) {
          if (++s.quiet > 2400) {
            s.active = false;
            s.hold = 0;
            s.flux = 0;
            s.pol[0].clear();
            s.pol[1].clear();
          }
        } else s.quiet = 0;
      }
      // Through the bridge, open strings answer in sympathy.
      for (const m of this.rings) {
        if (this.s[m.index].hold) {
          m.x = m.y = 0;
          continue;
        }
        const y = m.a * m.y + m.b * m.x + m.g * sum;
        m.x = m.y;
        m.y = y;
        outputs[m.index][0][n] += 0.065 * y;
        if (Math.abs(y) > 1e-8) active = true;
      }
      this.sleep = !active;
    }
  }
}
