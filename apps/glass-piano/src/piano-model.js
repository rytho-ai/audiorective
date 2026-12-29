// Grand piano, physical model. No recordings, no tables taken from recordings.
//
// Chain per note: a nonlinear felt hammer (F = K x^p with hysteresis) is integrated against the modes of the string at the
// strike point; the resulting force pulse drives a bank of decaying string modes (stiff-string partials, 1 to 3 strings
// coupled at the bridge: one fast "prompt" mode and slow detuned "aftersound" modes). A radiation curve turns bridge force
// into sound. The hammer pulse and a short key thump also drive a shared soundboard of 110 damped modes. Open strings ring
// in sympathy when the pedal is down. Longitudinal vibration of the bass strings, the felt landing on a string and the
// pedal mechanism are small separate sources.
//
// Events: {type:"on", id, midi, velocity 0..1} · {type:"off", id} · {type:"set", key:"pedal", value 0..1}
//         {type:"set", key:"seed", value}  (optional, restarts the hand's random variations)
// process(out, from, to) adds mono; processStereo(outL, outR, from, to) adds a gentle spread (use one or the other).
//
// The constants below are physical parameters fitted to measurements of a concert grand (losses, inharmonicity, felt,
// hammer mass ratio, strike position, radiation).

const FIT = {
  k0: 22.105,
  k1: 4.855,
  k2: -1.928, // ln felt stiffness, u = (midi - 60) / 24
  p0: 2.234,
  p1: 0.585, // felt exponent
  m0: 0.207,
  m1: 1.405,
  m2: 0.137, // ln (hammer mass / string mass)
  b0: 0.1193,
  b1: -0.0096,
  b2: -0.0062, // strike position / length
  vmax: 4.5,
  gam: 2.575,
  gm1: -0.121, // hammer speed = vmax * velocity^(gam + gm1 u) (m/s)
  fc: 137.8,
  ho: 3.2,
  fh: 2403,
  lq: 1.64,
  tilt: -0.178,
  bf: 307,
  bg: -6.9, // radiation
  g0: -29.55,
  g1: 0.03,
  g2: 4.89, // level over the register, dB
};
export const MASTER = 1.1,
  KNOCK = 1.0,
  BOARD_HIT = 3.6;
const PEDAL_NOISE = 0.0006,
  FELT_NOISE = 0.25,
  LONG = 20,
  BASS_HARD = 3.2;
const VOICES = 32,
  MODES = 420,
  HN = 128,
  BLOCK = 64,
  FMAX = 14000,
  BOARD = 110,
  SYM = 120;
const TAU = 2 * Math.PI;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

class Voice {
  constructor(maxPulse) {
    this.w = new Float64Array(MODES);
    this.r = new Float64Array(MODES);
    this.cs = new Float64Array(MODES);
    this.a1 = new Float64Array(MODES);
    this.a2 = new Float64Array(MODES);
    this.g = new Float64Array(MODES);
    this.y1 = new Float64Array(MODES);
    this.y2 = new Float64Array(MODES);
    this.rest = new Uint8Array(MODES);
    this.la1 = new Float64Array(3);
    this.la2 = new Float64Array(3);
    this.lg = new Float64Array(3);
    this.l1 = new Float64Array(3);
    this.l2 = new Float64Array(3);
    this.F = new Float64Array(maxPulse);
    this.active = false;
    this.n = 0;
  }
}

export class Piano {
  constructor(sampleRate) {
    const sr = (this.sr = sampleRate);
    this.maxPulse = Math.ceil(0.014 * sr) + 8;
    this.voices = Array.from({ length: VOICES }, () => new Voice(this.maxPulse));
    this.rand = rng(0x5a17);
    this.pedal = 0;
    this.mono = new Float64Array(BLOCK);
    this.vb = new Float64Array(BLOCK);
    this.L = new Float64Array(BLOCK);
    this.R = new Float64Array(BLOCK);
    this.sq = new Float64Array(BLOCK);
    this.bin = new Float64Array(BLOCK);
    this.sin = new Float64Array(BLOCK);
    // hammer scratch
    this.hq = new Float64Array(HN);
    this.hv = new Float64Array(HN);
    this.hc = new Float64Array(HN);
    this.hs = new Float64Array(HN);
    this.hw = new Float64Array(HN);
    this.hphi = new Float64Array(HN);
    this.#makeBoard();
    this.#makeSympathetic();
  }

  // ---- soundboard: dense damped modes, density rising with frequency ----
  #makeBoard() {
    const sr = this.sr,
      R = rng(0xb0a4d);
    const f = () => new Float64Array(BOARD);
    this.ba1 = f();
    this.ba2 = f();
    this.bg = f();
    this.by1 = f();
    this.by2 = f();
    this.bl = f();
    this.br = f();
    this.bm = f();
    for (let i = 0; i < BOARD; i++) {
      const x = (i + 0.8 * R()) / BOARD,
        fr = 52 * Math.pow(5200 / 52, Math.pow(x, 0.8));
      const t60 = (0.55 / (1 + fr / 260) + 0.03) * (0.6 + 0.8 * R()),
        r = Math.pow(10, -3 / (t60 * sr)),
        w = (TAU * fr) / sr;
      this.ba1[i] = 2 * r * Math.cos(w);
      this.ba2[i] = -r * r;
      // band-pass gain: unit peak response, shaped so the low body dominates
      const shape = Math.pow(fr / 200, 0.35) / (1 + Math.pow(fr / 1400, 1.6)) / (1 + Math.pow(68 / fr, 4));
      this.bg[i] = Math.sin(w);
      const a = shape * (0.35 + R()) * (R() < 0.5 ? -1 : 1),
        spread = (R() - 0.5) * 1.6;
      this.bm[i] = a;
      this.bl[i] = a * (1 + 0.5 * spread);
      this.br[i] = a * (1 - 0.5 * spread) * (R() < 0.18 ? -1 : 1);
    }
    this.boardLive = 0;
    this.pnLen = Math.round(0.07 * this.sr);
    this.pnPos = this.pnLen;
    this.pnAmp = 0;
    this.pnSeed = 0x9ed;
    this.pnLp = 0;
    this.pnLp2 = 0;
  }

  // ---- sympathetic resonance: fundamentals and low partials of the undamped strings ----
  #makeSympathetic() {
    const f = () => new Float64Array(SYM),
      R = rng(0x57a1);
    this.sf = f();
    this.sa1 = f();
    this.sa2 = f();
    this.sy1 = f();
    this.sy2 = f();
    this.sg = f();
    for (let i = 0; i < SYM; i++) {
      const midi = 34 + (i % 40),
        h = 1 + Math.floor(i / 40);
      this.sf[i] = 440 * Math.pow(2, (midi - 69) / 12) * h * (1 + (R() - 0.5) * 0.001);
    }
    this.#tuneSympathetic();
    this.symLive = 0;
  }
  #tuneSympathetic() {
    const sr = this.sr;
    for (let i = 0; i < SYM; i++) {
      const t60 = this.pedal > 0.05 ? (0.4 + 3.5 * this.pedal) / (1 + this.sf[i] / 900) : 0.12;
      const r = Math.pow(10, -3 / (t60 * sr)),
        w = (TAU * this.sf[i]) / sr;
      this.sa1[i] = 2 * r * Math.cos(w);
      this.sa2[i] = -r * r;
      this.sg[i] = (1 - r) * Math.sin(w);
    }
  }

  event(e) {
    if (e.type === "on") this.#on(e);
    else if (e.type === "off") {
      for (const v of this.voices) if (v.active && v.id === e.id && v.held) v.held = false;
    } else if (e.type === "set" && e.key === "pedal") {
      const p = clamp(+e.value || 0, 0, 1);
      if (Math.abs(p - this.pedal) > 0.2) {
        this.pnPos = 0;
        this.pnAmp = PEDAL_NOISE * Math.abs(p - this.pedal) * (0.7 + 0.6 * this.rand());
      }
      this.pedal = p;
      this.#tuneSympathetic();
    } else if (e.type === "set" && e.key === "seed") this.rand = rng(e.value);
  }

  #free() {
    let best = null,
      level = Infinity;
    for (const v of this.voices) {
      if (!v.active) return v;
      const l = v.age < 0.05 ? v.level + 1e3 : v.level;
      if (l < level) {
        level = l;
        best = v;
      }
    }
    return best;
  }

  #on(e) {
    const sr = this.sr,
      rand = this.rand,
      jit = (a) => 1 + a * (2 * rand() - 1);
    const midi = clamp(e.midi, 21, 108),
      vel = clamp(e.velocity ?? 0.7, 0.02, 1);
    for (const o of this.voices)
      if (o.active && o.midi === midi) {
        o.held = false;
        o.restruck = true;
      }
    const v = this.#free();
    const u = (midi - 60) / 24,
      uh = clamp(u, -1.15, 1.0);
    const f0 = 440 * Math.pow(2, (midi - 69) / 12);
    const B = Math.exp(-9.35 + 0.083 * Math.max(0, midi - 46)) + 2e-4 * Math.exp(-(midi - 21) / 5);
    const beta = (FIT.b0 + FIT.b1 * uh + FIT.b2 * uh * uh) * jit(0.015);

    // ---- hammer against string ----
    const K = Math.exp(FIT.k0 + FIT.k1 * uh + FIT.k2 * uh * uh) * jit(0.06) * Math.exp(BASS_HARD * vel * clamp(-u - 0.55, 0, 0.6)); // the hard core of the large bass felts
    const p = clamp(FIT.p0 + FIT.p1 * uh, 1.7, 3.6);
    const Mh = 9e-3 * Math.exp(-0.15 * u),
      Ms = Mh / Math.exp(FIT.m0 + FIT.m1 * uh + FIT.m2 * uh * uh);
    const V = FIT.vmax * Math.pow(vel, clamp(FIT.gam + FIT.gm1 * uh, 0.8, 4)) * jit(0.025);
    const sub = 2,
      dt = 1 / (sr * sub);
    let nh = 0;
    for (let n = 1; n <= HN; n++) {
      const fn = n * f0 * Math.sqrt((1 + B * n * n) / (1 + B));
      if (fn > FMAX) break;
      const w = TAU * fn;
      this.hw[nh] = w;
      this.hc[nh] = Math.cos(w * dt);
      this.hs[nh] = Math.sin(w * dt);
      this.hphi[nh] = Math.sin(Math.PI * beta * n);
      this.hq[nh] = 0;
      this.hv[nh] = 0;
      nh++;
    }
    const F = v.F,
      { hq, hv, hc, hs, hw, hphi } = this;
    F.fill(0);
    let xh = 0,
      vh = V,
      cp0 = 0,
      len = 0;
    const kick = (2 / Ms) * dt,
      vref = Math.max(V, 0.2);
    for (let i = 0; i < (this.maxPulse - 4) * sub; i++) {
      let ys = 0;
      for (let k = 0; k < nh; k++) ys += hq[k] * hphi[k];
      const c = Math.max(xh - ys, 0);
      const f = c > 0 ? K * Math.pow(c, p) * Math.max(0, 1 + (0.06 * (c - cp0)) / dt / vref) : 0;
      cp0 = c;
      F[(i / sub) | 0] += f / sub;
      vh -= (f / Mh) * dt;
      xh += vh * dt;
      for (let k = 0; k < nh; k++) {
        const q = hq[k],
          d = hv[k] + kick * f * hphi[k];
        hq[k] = q * hc[k] + (d / hw[k]) * hs[k];
        hv[k] = d * hc[k] - q * hw[k] * hs[k];
      }
      len = ((i / sub) | 0) + 1;
      if (c === 0 && vh <= 0 && i > 200) break;
    }
    v.len = len;

    // ---- string modes ----
    const nStr = midi < 34 ? 1 : midi < 46 ? 2 : 3;
    const dp = Math.exp(2.711 + 0.692 * uh - 0.096 * uh * uh),
      dl = Math.exp(1.61 - 0.042 * uh + 0.16 * uh * uh);
    const G = MASTER * Math.pow(10, (FIT.g0 + FIT.g1 * uh + FIT.g2 * uh * uh) / 20);
    const key = rng(0x1000 + midi); // the unison tuning belongs to the key, not to the blow
    const det1 = 0.45 + 0.8 * key(),
      det2 = 0.45 + 0.8 * key();
    const thin = 1 - 0.6 * clamp(u * 1.4, 0, 1); // short treble strings keep less of an aftersound
    const w1 = nStr === 1 ? 0 : 0.11 * thin * jit(0.3),
      w2 = nStr === 3 ? 0.07 * thin * jit(0.3) : 0;
    const limit = Math.min(FMAX, 0.45 * sr);
    let m = 0;
    const add = (fr, dbs, gain, rest) => {
      if (m >= MODES) return;
      const w = (TAU * fr) / sr,
        r = Math.pow(10, -dbs / (20 * sr));
      v.w[m] = w;
      v.r[m] = r;
      v.cs[m] = Math.cos(w);
      v.a1[m] = 2 * r * v.cs[m];
      v.a2[m] = -r * r;
      v.g[m] = (gain * Math.sin(w)) / sr;
      v.y1[m] = 0;
      v.y2[m] = 0;
      v.rest[m] = rest;
      m++;
    };
    for (let n = 1; n <= 200; n++) {
      const fn = n * f0 * Math.sqrt((1 + B * n * n) / (1 + B));
      if (fn > limit) break;
      const hp = Math.pow(fn / FIT.fc, FIT.ho),
        bump = Math.log2(fn / FIT.bf);
      let rad =
        (hp / Math.sqrt(1 + hp * hp) / Math.sqrt(1 + Math.pow(fn / FIT.fh, 2 * FIT.lq))) *
        Math.pow(fn / 1000, FIT.tilt) *
        Math.pow(10, (FIT.bg / 20) * Math.exp(-bump * bump));
      const lf = Math.log2(fn); // uneven response of the board, the same for every key
      rad *= Math.pow(10, (1.6 * Math.sin(11.3 * lf + 1) + 1.3 * Math.sin(23.9 * lf + 4)) / 20);
      const gain = G * f0 * Math.sin(Math.PI * beta * n) * rad;
      const e1 = Math.exp(0.7 * (key() - 0.5)),
        e2 = Math.exp(0.7 * (key() - 0.5)),
        share = 0.4 + 1.2 * key();
      const k = fn / 1000,
        d2 = dl * Math.pow(1 + k, 0.5) * (n === 1 ? 1 : e2);
      let d1 = dp * Math.pow(1 + k, 0.35) * jit(0.04) * (n === 1 ? 1 : e1);
      if (n === 1) d1 *= 1 + 3.5 * Math.exp(-Math.pow((midi - 34) / 7, 2)) + 0.35 * clamp((u - 0.1) * 3, 0, 1); // the board takes the lowest and highest fundamentals faster
      const rest = u < -0.25 && n <= 4 ? 1 : 0;
      if (nStr === 1 || fn > 7000) {
        add(fn, d1, gain, rest);
        continue;
      }
      const cents = Math.LN2 / 1200 / (1 + fn / 900); // the bridge pulls high partials together: slow beats only
      add(fn * (1 + 0.04 * cents * (key() - 0.5)), d1, gain * (1 - (w1 + w2) * share), 0);
      add(fn * (1 + (n === 1 ? 0.5 : 1.4) * det1 * cents * (0.8 + 0.4 * key())), d2, gain * w1 * share, rest);
      if (nStr === 3 && fn < 4500) add(fn * (1 - (n === 1 ? 0.5 : 1.4) * det2 * cents * (0.8 + 0.4 * key())), d2 * 1.25, gain * w2 * share, 0);
    }
    v.n = m;

    // ---- key and hammer noise into the board ----
    v.knock = KNOCK * 0.0009 * Math.pow(vel, 2) * jit(0.25) * Math.pow(2, -1.1 * clamp(u, -0.8, 1.5));
    v.force = (KNOCK * BOARD_HIT * G * Math.pow(2, -1.4 * u)) / sr;
    v.thumpLen = Math.round(0.012 * sr);
    v.noise = (rand() * 4294967296) >>> 0 || 1;
    v.lp = 0;
    v.lp2 = 0;
    v.lpk = 1 - Math.exp((-TAU * (350 + 900 * vel)) / sr);

    // longitudinal vibration of the wound and long strings: forced by the tension, that is by the square of the motion
    v.long = midi < 62 ? (LONG * clamp((58 - midi) / 22, 0, 1)) / MASTER : 0;
    const fl = Math.min(14.5 * f0, 2600),
      rl = Math.pow(10, -3 / (0.09 * sr));
    for (let j = 0; j < 3; j++) {
      const w = (TAU * fl * (j === 2 ? 2.86 : j ? 1.93 : 1)) / sr;
      v.la1[j] = 2 * rl * Math.cos(w);
      v.la2[j] = -rl * rl;
      v.lg[j] = (1 - rl) * Math.sin(w) * 2;
      v.l1[j] = 0;
      v.l2[j] = 0;
    }
    v.x1 = 0;

    v.active = true;
    v.stopped = false;
    v.held = true;
    v.restruck = false;
    v.id = e.id;
    v.midi = midi;
    v.pos = 0;
    v.age = 0;
    v.level = 1;
    v.damp = 0;
    v.damped = 0;
    v.felt = -1;
    v.tau = clamp(0.1 - 0.035 * u, 0.07, 0.2);
    v.pan = clamp((midi - 62) / 40, -0.7, 0.7);
  }

  #damper(v, n) {
    // the felt lands over a few tens of ms; above F6 there are no dampers
    let want = 0;
    if (v.stopped) want = 1;
    else if (!v.held && v.midi < 90) want = v.restruck ? 0.5 : this.pedal >= 0.5 ? 0 : 1 - this.pedal * 1.6;
    if (want === 0 && v.damp === 0) return;
    const dt = n / this.sr;
    if (v.felt < 0 && want > 0.5 && !v.restruck) {
      v.felt = 0;
      v.noise = (this.rand() * 4294967296) >>> 0 || 1;
    }
    v.damp += (want - v.damp) * (1 - Math.exp(-dt / (want > v.damp ? 0.022 : 0.008)));
    if (want === 0 && v.damp < 1e-3) v.damp = 0;
    v.damped += v.damp * dt;
    const full = Math.exp(-v.damp / ((v.stopped ? 0.008 : v.tau) * this.sr)),
      slow = v.stopped ? full : Math.exp(-v.damp / (6 * v.tau * this.sr));
    const late = v.damped > 3.2 * v.tau; // what the felt cannot stop: a faint rest in the bass
    for (let k = 0; k < v.n; k++) {
      const r = v.r[k] * (late && v.rest[k] ? slow : full);
      v.a1[k] = 2 * r * v.cs[k];
      v.a2[k] = -r * r;
    }
  }

  #voice(v, n) {
    const y = this.vb,
      F = v.F,
      pos = v.pos,
      inPulse = Math.max(0, Math.min(n, v.len - pos));
    y.fill(0, 0, n);
    this.#damper(v, n);
    for (let k = 0; k < v.n; k++) {
      const a1 = v.a1[k],
        a2 = v.a2[k],
        g = v.g[k];
      let y1 = v.y1[k],
        y2 = v.y2[k],
        i = 0;
      for (; i < inPulse; i++) {
        const z = a1 * y1 + a2 * y2 + g * F[pos + i];
        y2 = y1;
        y1 = z;
        y[i] += z;
      }
      for (; i < n; i++) {
        const z = a1 * y1 + a2 * y2;
        y2 = y1;
        y1 = z;
        y[i] += z;
      }
      v.y1[k] = y1;
      v.y2[k] = y2;
    }
    if (v.long) {
      let x1 = v.x1;
      for (let j = 0; j < n; j++) this.sq[j] = y[j] * y[j];
      for (let k = 0; k < 3; k++) {
        const a1 = v.la1[k],
          a2 = v.la2[k],
          g = v.lg[k];
        let z1 = v.l1[k],
          z2 = v.l2[k];
        for (let i = 0; i < n; i++) {
          const z = a1 * z1 + a2 * z2 + g * this.sq[i] + 1e-25;
          z2 = z1;
          z1 = z;
          y[i] += v.long * z;
        }
        v.l1[k] = z1;
        v.l2[k] = z2;
      }
      for (let i = 0; i < n; i++) {
        const s = this.sq[i];
        y[i] += v.long * 0.25 * (s - x1);
        x1 = s;
      } // phantom partials
      v.x1 = x1;
    }
    // drive of the board: hammer force through the bridge, and the thump of key and hammer
    const bin = this.bin;
    for (let i = 0; i < inPulse; i++) bin[i] += F[pos + i] * v.force;
    if (pos < v.thumpLen) {
      let s = v.noise,
        lp = v.lp,
        lp2 = v.lp2;
      for (let i = 0; i < n && pos + i < v.thumpLen; i++) {
        s ^= s << 13;
        s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5;
        s >>>= 0;
        const t = (pos + i) / v.thumpLen,
          env = Math.sin((Math.PI * Math.min(1, t * 2.5)) / 2) * (1 - t) * (1 - t);
        lp += v.lpk * ((s / 2147483648 - 1) * env - lp);
        lp2 += v.lpk * (lp - lp2);
        bin[i] += v.knock * lp2;
      }
      v.noise = s;
      v.lp = lp;
      v.lp2 = lp2;
    }
    v.pos += n;
    v.age += n / this.sr;
    if (v.felt >= 0 && v.felt < 0.05 * this.sr) {
      // felt brushing the moving string: louder on a string that still moves much
      let s = v.noise;
      const len = 0.05 * this.sr,
        a = FELT_NOISE * Math.min(v.level, 0.3) * Math.pow(2, (-0.5 * (v.midi - 60)) / 24);
      for (let i = 0; i < n && v.felt < len; i++, v.felt++) {
        s ^= s << 13;
        s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5;
        s >>>= 0;
        const t = v.felt / len;
        v.lp += 0.08 * ((s / 2147483648 - 1) * a * t * (1 - t) * (1 - t) - v.lp);
        y[i] += v.lp;
      }
      v.noise = s;
    }
    // drop modes that have died, and free silent voices
    if (v.pos >= v.len) {
      let level = 0;
      for (let k = v.n - 1; k >= 0; k--) {
        const y1 = v.y1[k],
          y2 = v.y2[k],
          s = Math.sin(v.w[k]);
        const amp = Math.sqrt(Math.abs(y1 * y1 + y2 * y2 - 2 * v.cs[k] * y1 * y2)) / Math.max(s, 1e-3);
        if (amp < 4e-6) {
          const j = --v.n;
          v.w[k] = v.w[j];
          v.r[k] = v.r[j];
          v.cs[k] = v.cs[j];
          v.a1[k] = v.a1[j];
          v.a2[k] = v.a2[j];
          v.g[k] = v.g[j];
          v.y1[k] = v.y1[j];
          v.y2[k] = v.y2[j];
          v.rest[k] = v.rest[j];
        } else level += amp;
      }
      v.level = level;
      if (v.n === 0 || level < 3e-5) v.active = false;
    }
  }

  #block(n, stereo) {
    const { mono, L, R, bin, vb } = this;
    mono.fill(0, 0, n);
    bin.fill(0, 0, n);
    if (stereo) {
      L.fill(0, 0, n);
      R.fill(0, 0, n);
    }
    let any = false;
    for (const v of this.voices) {
      if (!v.active) continue;
      any = true;
      this.#voice(v, n);
      if (stereo) {
        const gl = 1 - 0.45 * v.pan,
          gr = 1 + 0.45 * v.pan;
        for (let i = 0; i < n; i++) {
          L[i] += vb[i] * gl;
          R[i] += vb[i] * gr;
          mono[i] += vb[i];
        }
      } else for (let i = 0; i < n; i++) mono[i] += vb[i];
    }
    if (any) {
      this.boardLive = Math.round(0.8 * this.sr);
      if (this.pedal > 0.05) this.symLive = Math.round(5 * this.sr);
    }

    if (this.pnPos < this.pnLen) {
      let s = this.pnSeed;
      for (let i = 0; i < n && this.pnPos < this.pnLen; i++, this.pnPos++) {
        s ^= s << 13;
        s >>>= 0;
        s ^= s >>> 17;
        s ^= s << 5;
        s >>>= 0;
        const t = this.pnPos / this.pnLen;
        this.pnLp += 0.04 * ((s / 2147483648 - 1) * this.pnAmp * Math.sin(Math.PI * t) * (1 - t) - this.pnLp);
        bin[i] += this.pnLp;
      }
      this.pnSeed = s;
      this.boardLive = Math.round(0.8 * this.sr);
    }
    if (this.symLive > 0) {
      this.symLive -= n;
      const s = this.sin;
      s.fill(0, 0, n);
      for (let k = 0; k < SYM; k++) {
        const a1 = this.sa1[k],
          a2 = this.sa2[k],
          g = this.sg[k];
        let y1 = this.sy1[k],
          y2 = this.sy2[k];
        for (let i = 0; i < n; i++) {
          const z = a1 * y1 + a2 * y2 + g * mono[i] + 1e-25;
          y2 = y1;
          y1 = z;
          s[i] += z;
        }
        this.sy1[k] = y1;
        this.sy2[k] = y2;
      }
      for (let i = 0; i < n; i++) {
        const z = s[i] * 0.09;
        mono[i] += z;
        if (stereo) {
          L[i] += z;
          R[i] += z;
        }
      }
    }
    if (this.boardLive > 0) {
      this.boardLive -= n;
      for (let k = 0; k < BOARD; k++) {
        const a1 = this.ba1[k],
          a2 = this.ba2[k],
          g = this.bg[k];
        let y1 = this.by1[k],
          y2 = this.by2[k];
        if (stereo) {
          const l = this.bl[k],
            r = this.br[k];
          for (let i = 0; i < n; i++) {
            const z = a1 * y1 + a2 * y2 + g * bin[i] + 1e-25;
            y2 = y1;
            y1 = z;
            L[i] += z * l;
            R[i] += z * r;
          }
        } else {
          const m = this.bm[k];
          for (let i = 0; i < n; i++) {
            const z = a1 * y1 + a2 * y2 + g * bin[i] + 1e-25;
            y2 = y1;
            y1 = z;
            mono[i] += z * m;
          }
        }
        this.by1[k] = y1;
        this.by2[k] = y2;
      }
      return true;
    }
    return any || this.symLive > 0;
  }

  process(out, from, to) {
    for (let a = from; a < to; a += BLOCK) {
      const n = Math.min(BLOCK, to - a);
      if (!this.#block(n, false)) continue;
      const m = this.mono;
      for (let i = 0; i < n; i++) out[a + i] += m[i];
    }
  }

  processStereo(outL, outR, from, to) {
    for (let a = from; a < to; a += BLOCK) {
      const n = Math.min(BLOCK, to - a);
      if (!this.#block(n, true)) continue;
      for (let i = 0; i < n; i++) {
        outL[a + i] += this.L[i];
        outR[a + i] += this.R[i];
      }
    }
  }
}

// Stretch the contact pulse for soft felt, compress it for a hard hammer.
// Conserve impulse, then vary the high partial losses and damper travel.
const actions = {
  felt: { contact: 1.16, loss: 1.66, knock: 0.54, pedal: 0.74, release: 0.84, sympathy: 0.9, width: 700 },
  studio: { contact: 1.04, loss: 1.08, knock: 0.89, pedal: 0.92, release: 1.04, sympathy: 1.25, width: 3600 },
  bright: { contact: 0.75, loss: 0.79, knock: 1.16, pedal: 0.78, release: 0.76, sympathy: 1.06, width: 10500 },
};
export class Keys extends Piano {
  constructor(sr, tone = "studio") {
    super(sr);
    if (!Object.hasOwn(actions, tone)) throw Error("Unknown piano tone: " + tone);
    this.action = actions[tone];
    this.pulse = new Float64Array(this.maxPulse);
  }
  event(e) {
    if (e.type === "tone") {
      if (!Object.hasOwn(actions, e.value)) return;
      const pedal = this.pedal / this.action.pedal;
      this.action = actions[e.value];
      if (pedal) this.event({ type: "set", key: "pedal", value: pedal });
      return;
    }
    if (e.type === "hush") {
      for (const v of this.voices)
        if (v.active) {
          v.held = false;
          v.stopped = true;
        }
      this.symLive = 0;
      this.sy1.fill(0);
      this.sy2.fill(0);
      return;
    }
    const a = this.action;
    if (e.type === "set" && e.key === "pedal") {
      super.event({ ...e, value: e.value * a.pedal });
      this.sg.forEach((g, k) => {
        this.sg[k] = g * (1 + (a.sympathy - 1) * this.pedal);
      });
      return;
    }
    super.event(e);
    if (e.type !== "on") return;
    const v = this.voices.find((x) => x.active && x.held && x.id === e.id);
    const len = Math.min(this.maxPulse, Math.max(2, Math.round(v.len * a.contact * (1 + 0.16 * (0.55 - e.velocity)))));
    const scale = v.len / len;
    this.pulse.set(v.F);
    let before = 0,
      after = 0;
    for (let i = 0; i < v.len; i++) before += v.F[i];
    for (let i = 0; i < len; i++) {
      const t = i * scale,
        j = Math.floor(t);
      v.F[i] = this.pulse[j] * (1 - (t - j)) + (j + 1 < v.len ? this.pulse[j + 1] * (t - j) : 0);
      after += v.F[i];
    }
    if (after > 0) for (let i = 0; i < len; i++) v.F[i] *= before / after;
    v.len = len;
    v.knock *= a.knock;
    v.tau *= a.release;
    for (let i = 0; i < v.n; i++) {
      const hz = (v.w[i] * this.sr) / (2 * Math.PI);
      // The wider felt contact patch excites less of each short wavelength.
      v.g[i] /= 1 + (hz / a.width) ** 2;
      const r = v.r[i] ** (1 + ((a.loss - 1) * hz) / (hz + 750));
      v.r[i] = r;
      v.a1[i] = 2 * r * v.cs[i];
      v.a2[i] = -r * r;
    }
  }
}
