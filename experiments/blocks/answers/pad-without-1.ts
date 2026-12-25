// Tidewash: a warm, wide, slowly moving pad.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

/** One note: five drifting saws and a sine below them, a soft low-pass for each side, and a slow envelope. */
const PadVoice = defineModule({
  type: "tidewash-voice",
  title: "Pad voice",
  params: {
    attack: param.number({ label: "Attack", default: 1.1, min: 0.01, max: 8, scale: "log", unit: "s" }),
    release: param.number({ label: "Release", default: 3.5, min: 0.1, max: 15, scale: "log", unit: "s" }),
    brightness: param.number({ label: "Brightness", default: 1300, min: 150, max: 12000, scale: "log", unit: "Hz" }),
    resonance: param.number({ label: "Resonance", default: 0.15, min: 0, max: 1 }),
    detune: param.number({ label: "Detune", default: 14, min: 0, max: 40, unit: "cents" }),
    width: param.number({ label: "Width", default: 0.8, min: 0, max: 1 }),
    body: param.number({ label: "Body", default: 0.25, min: 0, max: 1 }),
    motion: param.number({ label: "Motion", default: 0.5, min: 0, max: 1 }),
    speed: param.number({ label: "Motion speed", default: 0.18, min: 0.02, max: 2, scale: "log", unit: "Hz" }),
    touch: param.number({ label: "Touch", default: 0.4, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ voices: true }),
    gate: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    mod: jack.controlIn({ voices: true }),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
      function blep(t, dt) {
        if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
        if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
        return 0;
      }
    `,
    state: () => ({
      started: false,
      phase: new Float64Array(5),
      sub: 0,
      drift: new Float64Array(5),
      sweep: 0,
      env: 0,
      vel: 0.7,
      l1: 0,
      l2: 0,
      l3: 0,
      r1: 0,
      r2: 0,
      r3: 0,
    }),
    sample(io) {
      const s = io.state;
      const p = io.params;
      const sr = io.sampleRate;
      if (!s.started) {
        s.started = true;
        // Every voice and every saw starts somewhere else, so no two notes move together.
        for (let i = 0; i < 5; i++) {
          s.phase[i] = (0.137 + 0.618034 * (i + 5 * io.voice)) % 1;
          s.drift[i] = (0.311 + 0.381966 * (i + 5 * io.voice)) % 1;
        }
        s.sweep = (0.618034 * io.voice) % 1;
      }
      for (let i = 0; i < 5; i++) s.drift[i] = (s.drift[i] + (p.speed * (0.7 + 0.19 * i)) / sr) % 1;
      s.sweep = (s.sweep + (p.speed * 0.53) / sr) % 1;

      const gate = io.inputs.gate > 0.5;
      if (gate) {
        if (s.env < 0.001) s.vel = io.inputs.velocity;
        s.vel += (io.inputs.velocity - s.vel) * (1 - Math.exp(-1 / (0.02 * sr)));
        // Aims past 1 and stops there: a rounded rise that arrives after `attack` seconds.
        s.env = Math.min(1, s.env + (1.3 - s.env) * (1 - Math.exp(-1.466 / (p.attack * sr))));
      } else {
        s.env *= Math.exp(-6.9 / (p.release * sr));
      }
      if (!gate && s.env < 0.00005) {
        s.env = 0;
        s.l1 = 0;
        s.l2 = 0;
        s.l3 = 0;
        s.r1 = 0;
        s.r2 = 0;
        s.r3 = 0;
        io.outputs.left = 0;
        io.outputs.right = 0;
        return;
      }

      const freq = 261.6256 * Math.pow(2, io.inputs.pitch);
      let left = 0;
      let right = 0;
      for (let i = 0; i < 5; i++) {
        const spot = i - 2; // -2 to 2: where this saw sits in pitch and from left to right
        const wander = Math.sin(6.283185307 * s.drift[i]) * p.motion * 5;
        const cents = spot * 0.5 * p.detune + wander;
        const dt = Math.min(0.45, (freq * Math.pow(2, cents / 1200)) / sr);
        let ph = s.phase[i] + dt;
        if (ph >= 1) ph -= 1;
        s.phase[i] = ph;
        const saw = 2 * ph - 1 - blep(ph, dt);
        // The order across the stereo field is not the order in pitch, so neither side is the sharp one.
        const place = i === 0 ? -0.5 : i === 1 ? 1 : i === 2 ? 0 : i === 3 ? -1 : 0.5;
        const pan = place * p.width;
        left += saw * Math.sqrt(0.5 * (1 - pan));
        right += saw * Math.sqrt(0.5 * (1 + pan));
      }
      s.sub = (s.sub + (0.5 * freq) / sr) % 1;
      const low = Math.sin(6.283185307 * s.sub) * p.body * 1.6;
      left = left * 0.55 + low;
      right = right * 0.55 + low;

      const swing = Math.sin(6.283185307 * s.sweep) * p.motion * 0.7;
      const octaves = 0.45 * io.inputs.pitch + swing + 2.5 * io.inputs.mod + p.touch * 2 * (s.vel - 0.7) + 0.8 * (s.env - 1);
      const base = p.brightness * Math.pow(2, octaves);
      // The two sides open a little apart.
      const apart = Math.pow(2, 0.25 * p.width * p.motion * Math.sin(6.283185307 * s.drift[0]));
      const k = 1.6 - 1.35 * p.resonance;

      const gl = Math.tan((3.14159265 * Math.min(0.45 * sr, Math.max(30, base * apart))) / sr);
      const al = 1 / (1 + gl * (gl + k));
      const vl1 = al * (s.l1 + gl * (left - s.l2));
      const vl2 = s.l2 + gl * vl1;
      s.l1 = 2 * vl1 - s.l1;
      s.l2 = 2 * vl2 - s.l2;
      s.l3 += (vl2 - s.l3) * Math.min(1, (2.2 * gl) / (1 + gl));

      const gr = Math.tan((3.14159265 * Math.min(0.45 * sr, Math.max(30, base / apart))) / sr);
      const ar = 1 / (1 + gr * (gr + k));
      const vr1 = ar * (s.r1 + gr * (right - s.r2));
      const vr2 = s.r2 + gr * vr1;
      s.r1 = 2 * vr1 - s.r1;
      s.r2 = 2 * vr2 - s.r2;
      s.r3 += (vr2 - s.r3) * Math.min(1, (2.2 * gr) / (1 + gr));

      const amp = s.env * (1 - p.touch * 0.6 * (1 - s.vel)) * 0.085;
      io.outputs.left = s.l3 * amp;
      io.outputs.right = s.r3 * amp;
    },
  }),
});

/** Two wandering copies of each side, for a wider and thicker sound. */
const Chorus = defineModule({
  type: "tidewash-chorus",
  title: "Chorus",
  params: {
    mix: param.number({ label: "Chorus", default: 0.5, min: 0, max: 1 }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
      function tap(line, write, delay) {
        let at = write - delay;
        if (at < 0) at += line.length;
        const i = Math.floor(at);
        const j = i + 1 < line.length ? i + 1 : 0;
        return line[i] + (line[j] - line[i]) * (at - i);
      }
    `,
    state: () => ({
      a: new Float32Array(Math.ceil(sampleRate * 0.04)),
      b: new Float32Array(Math.ceil(sampleRate * 0.04)),
      w: 0,
      p1: 0,
      p2: 0,
    }),
    sample(io) {
      const s = io.state;
      const sr = io.sampleRate;
      const dryL = io.inputs.left;
      const dryR = io.inputs.right;
      s.a[s.w] = dryL;
      s.b[s.w] = dryR;
      s.p1 = (s.p1 + 0.31 / sr) % 1;
      s.p2 = (s.p2 + 0.47 / sr) % 1;
      const x = 6.283185307 * s.p1;
      const y = 6.283185307 * s.p2;
      const wetL = tap(s.a, s.w, (0.011 + 0.0032 * Math.sin(x)) * sr) + tap(s.a, s.w, (0.017 + 0.0021 * Math.sin(y + 2)) * sr);
      const wetR = tap(s.b, s.w, (0.012 + 0.0032 * Math.cos(x)) * sr) + tap(s.b, s.w, (0.019 + 0.0021 * Math.cos(y + 2)) * sr);
      s.w = s.w + 1 < s.a.length ? s.w + 1 : 0;
      const mix = io.params.mix;
      io.outputs.outLeft = dryL * (1 - 0.35 * mix) + wetL * 0.45 * mix;
      io.outputs.outRight = dryR * (1 - 0.35 * mix) + wetR * 0.45 * mix;
    },
  }),
});

/** A large soft room: eight delay lines that feed each other, then the output level. */
const Space = defineModule({
  type: "tidewash-space",
  title: "Space",
  params: {
    mix: param.number({ label: "Space", default: 0.35, min: 0, max: 1 }),
    decay: param.number({ label: "Space length", default: 5, min: 0.5, max: 20, scale: "log", unit: "s" }),
    volume: param.number({ label: "Volume", default: 3, min: -36, max: 12, unit: "dB" }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    state: () => ({
      // Eight lines side by side, each with room for 0.12 s.
      lines: new Float32Array(Math.ceil(sampleRate * 0.12) * 8),
      damp: new Float64Array(8),
      out: new Float64Array(8),
      w: 0,
      lfo: 0,
      hpL: 0,
      hpR: 0,
    }),
    sample(io) {
      const s = io.state;
      const sr = io.sampleRate;
      const size = s.lines.length / 8;
      s.lfo = (s.lfo + 0.13 / sr) % 1;
      const dark = 1 - Math.exp((-6.283185307 * 4500) / sr);
      for (let i = 0; i < 8; i++) {
        const seconds =
          i === 0 ? 0.0371 : i === 1 ? 0.0437 : i === 2 ? 0.0533 : i === 3 ? 0.0617 : i === 4 ? 0.0719 : i === 5 ? 0.0797 : i === 6 ? 0.0899 : 0.1013;
        // The lengths drift by a fraction of a millisecond, which keeps the tail from ringing on one tone.
        const delay = (seconds + 0.0004 * Math.sin(6.283185307 * (s.lfo + 0.125 * i))) * sr;
        let at = s.w - delay;
        if (at < 0) at += size;
        const a = Math.floor(at);
        const b = a + 1 < size ? a + 1 : 0;
        const v = s.lines[i * size + a] + (s.lines[i * size + b] - s.lines[i * size + a]) * (at - a);
        s.damp[i] += (v - s.damp[i]) * dark;
        s.out[i] = s.damp[i] * Math.pow(10, (-3 * seconds) / io.params.decay);
      }
      const dryL = io.inputs.left;
      const dryR = io.inputs.right;
      // Low notes stay out of the room, so chords do not turn to mud.
      const cut = 1 - Math.exp((-6.283185307 * 180) / sr);
      s.hpL += (dryL - s.hpL) * cut;
      s.hpR += (dryR - s.hpR) * cut;
      const inL = dryL - s.hpL;
      const inR = dryR - s.hpR;

      const a0 = s.out[0] + s.out[1];
      const a1 = s.out[0] - s.out[1];
      const a2 = s.out[2] + s.out[3];
      const a3 = s.out[2] - s.out[3];
      const a4 = s.out[4] + s.out[5];
      const a5 = s.out[4] - s.out[5];
      const a6 = s.out[6] + s.out[7];
      const a7 = s.out[6] - s.out[7];
      const b0 = a0 + a2;
      const b1 = a1 + a3;
      const b2 = a0 - a2;
      const b3 = a1 - a3;
      const b4 = a4 + a6;
      const b5 = a5 + a7;
      const b6 = a4 - a6;
      const b7 = a5 - a7;
      const n = 0.35355339;
      s.lines[s.w] = (b0 + b4) * n + inL;
      s.lines[size + s.w] = (b1 + b5) * n + inR;
      s.lines[2 * size + s.w] = (b2 + b6) * n + inL;
      s.lines[3 * size + s.w] = (b3 + b7) * n + inR;
      s.lines[4 * size + s.w] = (b0 - b4) * n - inL;
      s.lines[5 * size + s.w] = (b1 - b5) * n - inR;
      s.lines[6 * size + s.w] = (b2 - b6) * n - inL;
      s.lines[7 * size + s.w] = (b3 - b7) * n - inR;
      s.w = s.w + 1 < size ? s.w + 1 : 0;

      const wetL = (s.out[0] - s.out[2] + s.out[4] - s.out[6]) * 0.45;
      const wetR = (s.out[1] - s.out[3] + s.out[5] - s.out[7]) * 0.45;
      const mix = io.params.mix;
      const gain = Math.pow(10, io.params.volume / 20);
      // tanh only rounds off what would otherwise clip.
      io.outputs.outLeft = Math.tanh((dryL * (1 - 0.5 * mix) + wetL * mix) * gain);
      io.outputs.outRight = Math.tanh((dryR * (1 - 0.5 * mix) + wetR * mix) * gain);
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.tidewash",
  name: "Tidewash",
  description: "A warm, wide pad that keeps moving",
  version: "1.0.0",
  voices: 16,
  modules: { pad: PadVoice, mixLeft: VoiceMix, mixRight: VoiceMix, chorus: Chorus, space: Space },
  // Each side of a voice is already placed, so the two mixes only add the voices up.
  settings: { mixLeft: { spread: 0, level: 1 }, mixRight: { spread: 0, level: 1 } },
  cables: ({ keys, pad, mixLeft, mixRight, chorus, space, out }) => [
    [keys.pitch, pad.pitch],
    [keys.bend, pad.pitch],
    [keys.gate, pad.gate],
    [keys.velocity, pad.velocity],
    [keys.mod, pad.mod],
    [pad.left, mixLeft.in],
    [pad.right, mixRight.in],
    [mixLeft.left, chorus.left],
    [mixRight.left, chorus.right],
    [chorus, space],
    [space.outLeft, out.left],
    [space.outRight, out.right],
  ],
  params: {
    brightness: "pad.brightness",
    resonance: "pad.resonance",
    attack: "pad.attack",
    release: "pad.release",
    motion: "pad.motion",
    speed: "pad.speed",
    detune: "pad.detune",
    width: "pad.width",
    body: "pad.body",
    touch: "pad.touch",
    chorus: "chorus.mix",
    space: "space.mix",
    spaceLength: "space.decay",
    volume: "space.volume",
  },
});
