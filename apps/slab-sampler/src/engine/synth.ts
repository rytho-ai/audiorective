// Drum, bass and key hits synthesised as plain PCM maths (no nodes): each function returns a mono AudioBuffer.

const TAU = Math.PI * 2;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

function buf(sr: number, data: Float32Array, peak = 0.9): AudioBuffer {
  let m = 0;
  for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i]!));
  const g = m > 0 ? peak / m : 1;
  const out = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: sr });
  const ch = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) ch[i] = data[i]! * g;
  // a 2 ms fade at the end so a hit never ends on a step
  const f = Math.min(data.length, Math.round(sr * 0.002));
  for (let i = 0; i < f; i++) ch[data.length - 1 - i]! *= i / f;
  out.copyToChannel(ch, 0);
  return out;
}

const alloc = (sr: number, sec: number) => new Float32Array(Math.max(8, Math.round(sr * sec)));
const hp = (x: Float32Array, a: number) => {
  // one-pole high-pass, a = coefficient near 1 (higher = lower cutoff)
  let y = 0,
    px = 0;
  for (let i = 0; i < x.length; i++) {
    y = a * (y + x[i]! - px);
    px = x[i]!;
    x[i] = y;
  }
  return x;
};
const lp = (x: Float32Array, a: number) => {
  let y = 0;
  for (let i = 0; i < x.length; i++) x[i] = y += a * (x[i]! - y);
  return x;
};
const crush = (x: Float32Array, bits: number, hold: number) => {
  const q = 2 ** (bits - 1);
  let h = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % hold === 0) h = Math.round(x[i]! * q) / q;
    x[i] = h;
  }
  return x;
};

export type KitStyle = { pitch: number; decay: number; drive: number; crush: number; seed: number };

export function kick(sr: number, k: KitStyle, long = false): AudioBuffer {
  const d = alloc(sr, (long ? 0.7 : 0.45) * k.decay);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = (45 + 110 * Math.exp(-t * 28)) * k.pitch * (long ? 0.8 : 1);
    ph += (TAU * f) / sr;
    const env = Math.exp((-t * 7) / (long ? 1.6 : 1) / k.decay);
    d[i] = Math.tanh(Math.sin(ph) * env * (1.5 + k.drive)) + (t < 0.004 ? Math.sin(t * 9000) * 0.3 : 0);
  }
  return buf(sr, k.crush ? crush(d, k.crush, 1) : d);
}

export function snare(sr: number, k: KitStyle, tone = 185): AudioBuffer {
  const r = rng(k.seed + 11);
  const d = alloc(sr, 0.28 * k.decay);
  const n = hp(Float32Array.from({ length: d.length }, r), 0.86);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    d[i] = Math.sin(TAU * tone * k.pitch * t * (1 + 0.3 * Math.exp(-t * 40))) * Math.exp(-t * 22) * 0.7 + n[i]! * Math.exp(-t * (14 / k.decay)) * 0.8;
  }
  return buf(sr, k.crush ? crush(d, k.crush, 2) : d);
}

export function clap(sr: number, k: KitStyle): AudioBuffer {
  const r = rng(k.seed + 23);
  const d = alloc(sr, 0.3 * k.decay);
  const n = lp(hp(Float32Array.from({ length: d.length }, r), 0.9), 0.5);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const burst = [0, 0.011, 0.022].reduce((a, o) => a + (t >= o ? Math.exp(-(t - o) * 150) : 0), 0);
    d[i] = n[i]! * (burst * 0.5 + Math.exp(-Math.max(0, t - 0.03) * 20) * (t > 0.03 ? 0.8 : 0));
  }
  return buf(sr, d);
}

const METAL = [2, 3, 4.16, 5.43, 6.79, 8.21];
export function hat(sr: number, k: KitStyle, open: boolean): AudioBuffer {
  const r = rng(k.seed + (open ? 31 : 37));
  const d = alloc(sr, (open ? 0.5 : 0.09) * k.decay);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let s = 0;
    for (const m of METAL) s += Math.sign(Math.sin(TAU * 40 * m * k.pitch * t)) * 0.12;
    d[i] = (s + r() * 0.5) * Math.exp((-t * (open ? 7 : 55)) / k.decay);
  }
  hp(d, 0.9);
  return buf(sr, k.crush ? crush(d, k.crush, 2) : d, 0.7);
}

export function tom(sr: number, k: KitStyle, f0: number): AudioBuffer {
  const d = alloc(sr, 0.5 * k.decay);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    ph += (TAU * f0 * k.pitch * (1 + 0.5 * Math.exp(-t * 18))) / sr;
    d[i] = Math.sin(ph) * Math.exp(-t * (8 / k.decay));
  }
  return buf(sr, d);
}

export function rim(sr: number, k: KitStyle): AudioBuffer {
  const d = alloc(sr, 0.06);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    d[i] = (Math.sin(TAU * 1700 * k.pitch * t) + Math.sin(TAU * 480 * k.pitch * t)) * Math.exp(-t * 90);
  }
  return buf(sr, d);
}

export function cowbell(sr: number, k: KitStyle): AudioBuffer {
  const d = alloc(sr, 0.35 * k.decay);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    d[i] = (Math.sign(Math.sin(TAU * 540 * k.pitch * t)) + Math.sign(Math.sin(TAU * 800 * k.pitch * t))) * 0.4 * Math.exp((-t * 11) / k.decay);
  }
  return buf(sr, lp(d, 0.6), 0.7);
}

export function clave(sr: number, k: KitStyle): AudioBuffer {
  const d = alloc(sr, 0.12);
  for (let i = 0; i < d.length; i++) d[i] = Math.sin(TAU * 2500 * k.pitch * (i / sr)) * Math.exp(-(i / sr) * 45);
  return buf(sr, d, 0.8);
}

export function shaker(sr: number, k: KitStyle): AudioBuffer {
  const r = rng(k.seed + 41);
  const d = alloc(sr, 0.18);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    d[i] = r() * Math.sin(Math.PI * Math.min(1, t / 0.18)) ** 2 * (t < 0.01 ? t / 0.01 : 1);
  }
  return buf(sr, hp(d, 0.88), 0.6);
}

export function crash(sr: number, k: KitStyle): AudioBuffer {
  const r = rng(k.seed + 53);
  const d = alloc(sr, 1.4 * k.decay);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let s = 0;
    for (const m of METAL) s += Math.sign(Math.sin(TAU * 55 * m * t)) * 0.08;
    d[i] = (s + r() * 0.6) * Math.exp((-t * 3.2) / k.decay);
  }
  return buf(sr, hp(d, 0.92), 0.7);
}

export function conga(sr: number, k: KitStyle, f0: number): AudioBuffer {
  const d = alloc(sr, 0.3);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    ph += (TAU * f0 * k.pitch * (1 + 0.15 * Math.exp(-t * 60))) / sr;
    d[i] = Math.sin(ph) * Math.exp(-t * 14) + (t < 0.006 ? Math.sin(t * 20000) * 0.3 : 0);
  }
  return buf(sr, d);
}

export type KitPad = { name: string; buffer: AudioBuffer };
/** A 16-pad drum kit; pads 5 and 6 are the closed and open hat (the mute group is the caller's job). */
export function drumKit(sr: number, k: KitStyle): KitPad[] {
  return [
    { name: "KICK", buffer: kick(sr, k) },
    { name: "KICK2", buffer: kick(sr, k, true) },
    { name: "SNARE", buffer: snare(sr, k) },
    { name: "CLAP", buffer: clap(sr, k) },
    { name: "HAT-C", buffer: hat(sr, k, false) },
    { name: "HAT-O", buffer: hat(sr, k, true) },
    { name: "RIM", buffer: rim(sr, k) },
    { name: "SNARE2", buffer: snare(sr, { ...k, seed: k.seed + 7 }, 230) },
    { name: "TOM-L", buffer: tom(sr, k, 90) },
    { name: "TOM-M", buffer: tom(sr, k, 130) },
    { name: "TOM-H", buffer: tom(sr, k, 190) },
    { name: "COWBLL", buffer: cowbell(sr, k) },
    { name: "CLAVE", buffer: clave(sr, k) },
    { name: "SHAKER", buffer: shaker(sr, k) },
    { name: "CRASH", buffer: crash(sr, k) },
    { name: "CONGA", buffer: conga(sr, k, 330) },
  ];
}

const midiHz = (n: number) => 440 * 2 ** ((n - 69) / 12);
const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n: number) => `${NOTE[n % 12]}${Math.floor(n / 12) - 1}`;

/** Saw plus sub with a decaying low-pass: a chromatic bass starting at `root`. */
export function bassKit(sr: number, root: number): KitPad[] {
  return Array.from({ length: 16 }, (_, i) => {
    const f = midiHz(root + i);
    const d = alloc(sr, 0.9);
    let y = 0;
    for (let j = 0; j < d.length; j++) {
      const t = j / sr;
      const saw = 2 * ((f * t) % 1) - 1;
      const x = saw * 0.6 + Math.sin(TAU * f * t) * 0.8;
      const a = Math.min(0.6, 0.02 + 0.5 * Math.exp(-t * 6));
      y += a * (x - y);
      d[j] = y * Math.min(1, t / 0.004) * Math.exp(-t * 2.4);
    }
    return { name: noteName(root + i).toUpperCase(), buffer: buf(sr, d, 0.85) };
  });
}

/** A two-operator FM electric piano, chromatic from `root`. */
export function keysKit(sr: number, root: number): KitPad[] {
  return Array.from({ length: 16 }, (_, i) => {
    const f = midiHz(root + i);
    const d = alloc(sr, 1.6);
    for (let j = 0; j < d.length; j++) {
      const t = j / sr;
      const m = Math.sin(TAU * f * 14 * t) * 1.4 * Math.exp(-t * 9);
      const body = Math.sin(TAU * f * t + m) * Math.exp(-t * 2.2) + Math.sin(TAU * f * 2 * t) * 0.15 * Math.exp(-t * 5);
      d[j] = body * Math.min(1, t / 0.003);
    }
    return { name: noteName(root + i).toUpperCase(), buffer: buf(sr, d, 0.7) };
  });
}

/** Eight synthesised effects: riser, down-sweep, laser, impact, zap, noise burst, wobble, bell. */
export function fxKit(sr: number): KitPad[] {
  const r = rng(99);
  const mk = (sec: number, fn: (t: number, i: number) => number) => {
    const d = alloc(sr, sec);
    for (let i = 0; i < d.length; i++) d[i] = fn(i / sr, i);
    return d;
  };
  return [
    {
      name: "RISER",
      buffer: buf(
        sr,
        lp(
          mk(2, (t) => r() * (t / 2) ** 2),
          0.4,
        ),
        0.7,
      ),
    },
    {
      name: "FALL",
      buffer: buf(
        sr,
        lp(
          mk(1.5, (t) => r() * (1 - t / 1.5) ** 2),
          0.3,
        ),
        0.7,
      ),
    },
    {
      name: "LASER",
      buffer: buf(
        sr,
        mk(0.5, (t) => Math.sin(TAU * (2400 * Math.exp(-t * 6)) * t) * Math.exp(-t * 4)),
      ),
    },
    {
      name: "IMPACT",
      buffer: buf(
        sr,
        mk(1.6, (t) => Math.sin(TAU * 38 * t * (1 + Math.exp(-t * 20))) * Math.exp(-t * 3) + r() * 0.4 * Math.exp(-t * 9)),
      ),
    },
    {
      name: "ZAP",
      buffer: buf(
        sr,
        mk(0.25, (t) => Math.sign(Math.sin(TAU * 900 * Math.exp(-t * 14) * t)) * Math.exp(-t * 12)),
      ),
    },
    {
      name: "BURST",
      buffer: buf(
        sr,
        hp(
          mk(0.4, (t) => r() * Math.exp(-t * 9)),
          0.8,
        ),
        0.7,
      ),
    },
    {
      name: "WOBBLE",
      buffer: buf(
        sr,
        mk(1.2, (t) => Math.sin(TAU * 110 * t + 4 * Math.sin(TAU * 6 * t)) * Math.exp(-t * 1.5)),
      ),
    },
    {
      name: "BELL",
      buffer: buf(
        sr,
        mk(2.2, (t) => (Math.sin(TAU * 523 * t) + 0.5 * Math.sin(TAU * 1407 * t) + 0.3 * Math.sin(TAU * 2310 * t)) * Math.exp(-t * 2.4)),
      ),
    },
  ];
}
