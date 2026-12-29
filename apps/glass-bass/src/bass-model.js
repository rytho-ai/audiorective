// Electric bass as physics up to the pickups: four waveguide strings, two polarisations each, two magnetic pickups, a passive tone pot.
// No imports: the worklet gets this file as text (see audio.ts), Node runs the same file in tests. All noise is seeded.
// The string code is the bass half of an owner-approved guitar/bass model; amplifier and cabinet are library effects, not here.

export const OPEN = [28, 33, 38, 43]; // E1 A1 D2 G2
export const FRETS = 20;
export const GHOST = 0.2; // a velocity below this is a muted ghost note
const TAU = 2 * Math.PI,
  N = 4096,
  MASK = N - 1,
  M = 8;
const STIFF = [2.2e-4, 1.6e-4, 1.2e-4, 9e-5];
const LOSS_A = 0.04,
  LOSS_B = 7.0e-4; // flat-wound: long fundamental, dark upper partials
// The index and middle fingers contact different parts of the winding.
const PADS = [
  { at: 0.221, width: 0.018 },
  { at: 0.168, width: 0.012 },
];
const NECK = 0.22,
  BRIDGE = 0.09,
  APERTURE = 0.03; // pickup positions as fractions of the open length
const PRE = 0.004; // seconds of scrape before the string leaves the finger
export const LEVEL = 0.42;

export const mtof = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/**
 * Which plucking finger plays the next note: 0 index, 1 middle. Fingers alternate; crossing to a lower string soon after
 * rakes, so the same finger carries on. After a rest of more than 1.2 s the index leads again.
 */
export function nextFinger(last, string, gap) {
  if (!last || gap > 1.2) return 0;
  if (string < last.string && gap < 0.7) return last.finger;
  return 1 - last.finger;
}

function biquad(type, f, q, sr) {
  const w = (TAU * Math.min(f, sr * 0.45)) / sr,
    c = Math.cos(w),
    al = Math.sin(w) / (2 * q);
  const hp = type === "hp";
  const b0 = hp ? (1 + c) / 2 : (1 - c) / 2,
    b1 = hp ? -(1 + c) : 1 - c,
    a0 = 1 + al;
  return { b0: b0 / a0, b1: b1 / a0, b2: b0 / a0, a1: (-2 * c) / a0, a2: (1 - al) / a0, s1: 0, s2: 0 };
}
function run(q, x) {
  const y = q.b0 * x + q.s1 + 1e-25;
  q.s1 = q.b1 * x - q.a1 * y + q.s2;
  q.s2 = q.b2 * x - q.a2 * y;
  return y;
}
const apDelay = (a, w) => 1 - (2 * Math.atan2(a * Math.sin(w), 1 + a * Math.cos(w))) / w;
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
    this.l1 = 0;
    this.l2 = 0;
    this.D = 100;
    this.di = 0;
  }
  clear() {
    this.buf.fill(0);
    this.ap.fill(0);
    this.l1 = 0;
    this.l2 = 0;
  }
  setDelay(D) {
    // 6-point Lagrange read, D samples behind the write position
    this.D = D;
    const di = Math.floor(D) - 2,
      x = D - di,
      h = this.h;
    this.di = di;
    for (let k = 0; k < 6; k++) {
      let v = 1;
      for (let j = 0; j < 6; j++) if (j !== k) v *= (x - j) / (k - j);
      h[k] = v;
    }
  }
}

class Str {
  constructor() {
    this.pol = [new Polar(), new Polar()];
    this.exc = new Float64Array(N + 2048);
    this.excN = 0;
    this.excI = 0;
    this.active = false;
    this.hold = false;
    this.ghost = false;
    this.midi = 0;
    this.f = 100;
    this.cents = 0.3;
    this.sharp = 0;
    this.relax = 9;
    this.d1 = 0;
    this.d2 = 0;
    this.a = 0;
    this.taps = [10, 12, 6, 8];
    this.tapF = 100;
    this.flux = 0;
    this.quiet = 0;
    this.kill = 0;
    this.killG = 1;
    this.killN = 0;
    this.mute = 0;
    this.muteTo = 0;
    this.g0 = [0.99, 0.99];
    this.g1 = 1;
    this.g2 = 0;
    // the finger itself: a thump on the body and a scratch of skin on the winding
    this.thump = 0;
    this.thumpPhase = 0;
    this.scratch = 0;
    this.scratchDecay = 0.99;
    this.slide = 0;
    this.sl1 = 0;
    this.sl2 = 0;
    this.th1 = 0;
    this.gate = 0;
    this.pitch = 0;
  }
}

export class BassStrings {
  constructor(sampleRate) {
    const sr = (this.sr = sampleRate);
    this.s = OPEN.map(() => new Str());
    this.seed = 22222;
    this.n = 0;
    this.tail = 0;
    this.last = null;
    this.toneValue = 0.6;
    this.blend = 0.35;
    this.p1 = Math.exp((-TAU * 900) / sr);
    this.p2 = Math.exp((-TAU * 3500) / sr);
    this.lc = biquad("lp", 2600, 0.9, sr);
    this.dc = biquad("hp", 28, 0.7, sr);
    this.setTone(0.6, true);
    this.cThump = 1 - Math.exp((-TAU * 220) / sr);
    this.cSlide = 1 - Math.exp((-TAU * 2600) / sr);
    this.cSlide2 = 1 - Math.exp((-TAU * 700) / sr);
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
  /** The passive tone pot: 0 rolls the highs off, 1 is open. */
  setTone(t, force) {
    if (!force && Math.abs(t - this.toneValue) < 1e-4) return;
    this.toneValue = t;
    const q = biquad("lp", 420 * Math.pow(12, clamp(t, 0, 1)), 0.9, this.sr),
      l = this.lc;
    l.b0 = q.b0;
    l.b1 = q.b1;
    l.b2 = q.b2;
    l.a1 = q.a1;
    l.a2 = q.a2;
  }
  /** 0 = neck pickup only, 1 = bridge pickup only. */
  setBlend(b) {
    this.blend = clamp(b, 0, 1);
  }
  get sounding() {
    return this.s.reduce((n, s) => n + (s.active ? 1 : 0), 0);
  }

  /**
   * One sample of the control signals of string i: gate (0/1), pitch in MIDI notes, velocity 0..1.
   * A rising gate plucks (or ghosts), a falling gate damps, a pitch change under a held gate is a hammer-on (a jump) or a slide (a glide).
   */
  control(i, gate, midi, velocity, short = false) {
    const s = this.s[i];
    const up = gate > 0.5;
    if (up && !s.gate) this.pluck(i, midi, velocity, short);
    else if (!up && s.gate) this.release(i);
    else if (up && (this.n & 15) === 0 && Math.abs(midi - s.midi) > 0.01) this.legato(i, midi);
    s.gate = up ? 1 : 0;
  }

  losses(s) {
    const sr = this.sr,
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
      const want = (60 * (LOSS_A + LOSS_B * Math.max(0, f - 150))) / f0,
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
  // a short filtered noise written into the string's excitation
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

  pluck(i, midi, velocity, short = false) {
    const sr = this.sr,
      s = this.s[i],
      v = clamp(velocity, 0.02, 1);
    const fret = clamp(midi - OPEN[i], 0, FRETS),
      ratio = Math.pow(2, fret / 12);
    const gap = this.last ? (this.n - this.last.n) / sr : 9;
    const finger = nextFinger(this.last, i, gap),
      middle = finger === 1;
    this.last = { finger, string: i, n: this.n };
    const was = s.active;
    s.midi = midi;
    s.f = mtof(midi);
    s.hold = true;
    s.ghost = v < GHOST;
    s.mute = s.ghost ? 1 : 0;
    s.start = this.n;
    s.muteStep = 1 / (0.05 * sr);
    s.muteTo = short && !s.ghost ? 0.115 : s.mute;
    s.quiet = 0;
    s.active = true;
    s.finger = finger;
    const P = sr / s.f,
      B = STIFF[i] * Math.pow(2, fret / 6),
      K = clamp(Math.round(3000 / s.f), 3, 40),
      w1 = TAU / P;
    const fK = K * s.f * Math.sqrt((1 + B * K * K) / (1 + B)),
      wK = (TAU * fK) / sr,
      want = P - (K * sr) / fK;
    let lo = -0.88,
      hi = 0;
    for (let k = 0; k < 24; k++) {
      const a = (lo + hi) / 2;
      if (M * (apDelay(a, w1) - apDelay(a, wK)) > want || M * apDelay(a, w1) > 0.5 * P) lo = a;
      else hi = a;
    }
    s.a = hi;
    this.losses(s);
    // A clipped stroke lands with more of the finger pad.
    const pad = PADS[finger];
    const beta = clamp(pad.at * ratio * (1 + this.jit(0.1)), 0.04, 0.5);
    const force = Math.pow(s.ghost ? v * 1.7 : v, 1.4) * (middle ? 0.95 : 1.04) * (1 + this.jit(0.09));
    const halfW = pad.width * 0.01 * (1.9 - v) * (short ? 1.2 : 1) * (1 + this.jit(0.25));
    const L = Math.round(P),
      W = clamp(Math.round(halfW * 2 * sr * Math.sqrt((P * 82) / sr) * 3), 2, L >> 1);
    const pre = Math.round(PRE * sr * (1 + this.jit(0.35)));
    const n = Math.min(s.exc.length, pre + L + W);
    s.exc.fill(0, 0, n);
    s.excN = n;
    s.excI = 0;
    const width = beta * P;
    for (let k = 0; k < L + W && pre + k < n; k++) {
      let acc = 0;
      for (let j = 0; j < 8; j++) {
        const t = k - W * (0.5 + 0.5 * Math.sign(j - 3.5) * Math.sqrt(Math.abs(j - 3.5) / 3.5) * 0.9);
        if (t >= 0 && t < L) acc += clamp(width - t, 0, 1) - width / L;
      }
      s.exc[pre + k] += (force * acc) / 8;
    }
    let l1 = 0,
      l2 = 0;
    const c1 = 1 - Math.exp((-TAU * (middle ? 950 : 1500)) / sr),
      c2 = 1 - Math.exp((-TAU * 300) / sr);
    const nz = 0.12 * force * (middle ? 1.3 : 0.9) * (1 + this.jit(0.5));
    for (let k = 0; k < pre + W && k < n; k++) {
      l1 += c1 * (this.jit(1) - l1);
      l2 += c2 * (l1 - l2);
      const env = k < pre ? Math.pow(k / pre, 2) : 1 - (k - pre) / W;
      s.exc[k] += nz * (l1 - l2) * env;
    }
    s.kill = s.killN = was ? L : 0;
    s.killG = 0.25 + this.jit(0.08);
    this.taps(s, ratio, P);
    const ang = (middle ? 0.66 : 0.48) + this.jit(0.14);
    s.g1 = Math.cos(ang);
    s.g2 = Math.sin(ang);
    s.cents = 0.3 + this.jit(0.2);
    s.sharp = (short ? 0.52 : 1) * 2.2 * v * v * (1 + this.jit(0.4));
    s.relax = 0;
    this.tune(s);
    // the soft thump of the finger and its scratch, heard by the pickups besides the string
    s.thump = 0.085 * force * (s.ghost ? 1.4 : 1) * (1 + this.jit(0.3));
    s.thumpPhase = 0;
    s.scratch = (middle ? 0.02 : 0.014) * force * (s.ghost ? 3 : 1) * (1 + this.jit(0.4));
    s.scratchDecay = Math.exp(-1 / (0.006 * sr));
    this.tail = Math.round(sr * 0.4);
  }
  // two pickups, each two taps across the magnet's width at a fixed distance from the bridge
  taps(s, ratio, P) {
    for (let j = 0; j < 2; j++) {
      const x = j ? BRIDGE : NECK;
      s.taps[2 * j] = clamp((x - APERTURE / 2) * ratio, 0.02, 0.48) * P;
      s.taps[2 * j + 1] = clamp((x + APERTURE / 2) * ratio, 0.03, 0.5) * P;
    }
    s.tapF = s.f;
  }
  /** The fretting hand changes the length of a ringing string: hammer-on or pull-off (a jump) or a slide (small steps). */
  legato(i, midi) {
    const s = this.s[i],
      step = midi - s.midi;
    s.midi = midi;
    s.f = mtof(midi);
    if (!s.active) return;
    if (Math.abs(step) > 0.4) {
      const up = step > 0;
      this.rub(s, up ? 0.05 : 0.025, up ? 0.012 : 0.02);
      s.thump = Math.max(s.thump, up ? 0.03 : 0.012);
      s.thumpPhase = 0;
    } else s.slide = Math.min(1, s.slide + Math.abs(step) * 0.55); // the winding passes under the fingertip
    this.tune(s);
  }
  /** The fretting hand lets go and rests on the string. */
  release(i) {
    const s = this.s[i];
    if (!s.hold) return;
    s.hold = false;
    s.muteTo = 1;
    const duration = (this.n - s.start) / this.sr;
    s.muteStep = 1 / (this.sr * (duration < 0.145 ? 0.013 : duration < 0.32 ? 0.024 : 0.042));
    if (s.active) {
      this.rub(s, 0.012, 0.022);
      s.scratch = 0.0025;
    }
  }

  /** One output sample of all four strings. Silence costs one comparison per string. */
  sample() {
    this.n++;
    let any = false;
    for (let i = 0; i < 4; i++) if (this.s[i].active) any = true;
    if (!any && this.tail <= 0) return 0;
    const sr = this.sr,
      p1 = this.p1,
      p2 = this.p2,
      n = this.n;
    const neckMix = 1 - this.blend,
      bridgeMix = this.blend * 1.3;
    let sum = 0,
      finger = 0;
    for (let i = 0; i < 4; i++) {
      const s = this.s[i];
      if (!s.active) continue;
      if ((n & 63) === 0 && s.relax < 0.5) {
        s.relax += 64 / sr;
        this.tune(s);
      }
      if (s.mute < s.muteTo) s.mute = Math.min(s.muteTo, s.mute + s.muteStep);
      const x = s.excI < s.excN ? s.exc[s.excI++] : 0;
      let k = 1;
      if (s.kill > 0) {
        k = 1 - (1 - s.killG) * Math.min(1, s.kill / 16, (s.killN - s.kill + 1) / 16);
        s.kill--;
      }
      // per pass of the loop: 60 dB in 0.22 s under a resting finger, in 0.07 s for a ghost note
      const damp = s.mute > 0 ? 1 - s.mute * (1 - Math.pow(10, -3 / ((s.ghost ? 0.07 : 0.22) * s.f))) : 1;
      const d2 = s.d2 + s.mute * 0.5 * Math.max(0, 0.35 - s.d2);
      const stretch = s.tapF / s.f;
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
        const v = r * s.g0[j] * damp * k + x * (j ? s.g2 : s.g1) + 1e-22;
        b[p.pos & MASK] = v;
        let q = 0;
        for (let t = 0; t < 4; t++) {
          const d = s.taps[t] * stretch,
            di = d | 0,
            fr = d - di;
          q += (b[(p.pos - di) & MASK] * (1 - fr) + b[(p.pos - di - 1) & MASK] * fr) * (t < 2 ? neckMix : bridgeMix);
        }
        y += ((neckMix + bridgeMix) * v - 0.5 * q) * (j ? 0.5 * s.g2 : s.g1);
        p.pos = (p.pos + 1) & MASK;
        energy += v * v;
      }
      s.flux = s.flux * 0.999 + (y * s.f * 4) / sr; // flux is not linear in the string's displacement
      sum += y * (1 + 0.22 * s.flux + 0.12 * s.flux * s.flux);
      if (s.thump > 1e-5) {
        s.th1 += this.cThump * (this.jit(1) - s.th1);
        finger += s.thump * (Math.sin(s.thumpPhase) + 0.7 * s.th1);
        s.thumpPhase += (TAU * 82) / sr;
        s.thump *= 1 - 1 / (0.014 * sr);
      }
      if (s.scratch > 1e-6 || s.slide > 1e-4) {
        const w = this.jit(1);
        s.sl1 += this.cSlide * (w - s.sl1);
        s.sl2 += this.cSlide2 * (s.sl1 - s.sl2);
        const band = s.sl1 - s.sl2;
        finger += band * (s.scratch * 2 + s.slide * (i < 2 ? 0.028 : 0.018));
        s.scratch *= s.scratchDecay;
        s.slide *= 1 - 1 / (0.03 * sr);
      }
      if (energy < 1e-9 && s.excI >= s.excN && s.thump <= 1e-5) {
        if (++s.quiet > 2400) {
          s.active = false;
          s.flux = 0;
          s.slide = 0;
          s.scratch = 0;
          s.thump = 0;
          s.pol[0].clear();
          s.pol[1].clear();
        }
      } else s.quiet = 0;
    }
    const z = run(this.dc, run(this.lc, sum + finger));
    if (!any) this.tail--;
    else this.tail = Math.round(sr * 0.4);
    return z * LEVEL;
  }
}
