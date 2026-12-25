// Slow Tide: a warm, wide, slowly moving pad.
// Each note is five detuned, drifting oscillators spread across the stereo field into their own low-pass;
// all notes then share a chorus and a long reverb.
import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
import { createEnv } from "@audiorective/synth";

/** The library's envelope, with times long enough for a pad. */
const SlowEnv = createEnv({
  params: {
    attack: { min: 0.01, max: 10, default: 1.2 },
    decay: { min: 0.05, max: 10, default: 4 },
    sustain: { default: 0.85 },
    release: { min: 0.05, max: 15, default: 3.5 },
  },
});

const PadVoice = defineModule({
  type: "tide-voice",
  title: "Pad voice",
  params: {
    detune: param.number({ label: "Detune", default: 11, min: 0, max: 35, unit: "cent" }),
    hollow: param.number({ label: "Hollow", default: 0.35, min: 0, max: 1 }),
    body: param.number({ label: "Body", default: 0.45, min: 0, max: 1 }),
    cutoff: param.number({ label: "Brightness", default: 1300, min: 100, max: 12000, unit: "Hz", scale: "log" }),
    resonance: param.number({ label: "Resonance", default: 0.15, min: 0, max: 0.85 }),
    bloom: param.number({ label: "Bloom", default: 1.4, min: 0, max: 4, unit: "oct" }),
    motion: param.number({ label: "Motion", default: 0.5, min: 0, max: 1 }),
    speed: param.number({ label: "Motion speed", default: 0.13, min: 0.02, max: 2, unit: "Hz", scale: "log" }),
    width: param.number({ label: "Width", default: 0.85, min: 0, max: 1 }),
    touch: param.number({ label: "Touch", default: 0.4, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    env: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    wheel: jack.controlIn(),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
const TAU = 6.283185307179586;
const PAN = [-1, 1, -0.5, 0.5, 0];
const SPREAD = [-1, 0.93, 0.41, -0.47, 0.03];
function saw(p, dt) {
  let y = 2 * p - 1;
  if (p < dt) { const a = p / dt; y -= a + a - a * a - 1; }
  else if (p > 1 - dt) { const a = (p - 1) / dt; y -= a * a + a + a + 1; }
  return y;
}
`,
    state: () => ({
      started: false,
      tick: 0,
      time: 0,
      phase: new Float64Array(5),
      inc: new Float64Array(5),
      gainL: new Float64Array(5),
      gainR: new Float64Array(5),
      sub: 0,
      subInc: 0,
      pulse: 0.5,
      gL: 0.1,
      gR: 0.1,
      a1: 0,
      a2: 0,
      b1: 0,
      b2: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate, voice }) {
      if (!s.started) {
        for (let k = 0; k < 5; k++) {
          const x = (voice + 1) * 0.6180339887 + k * 0.3819660113 + k * k * 0.137;
          s.phase[k] = x - Math.floor(x);
        }
        s.time = voice * 1.7;
        s.started = true;
      }
      const env = inputs.env;
      // the slow movement runs on every voice, sounding or not, so that no two notes are in step
      const update = s.tick <= 0;
      if (update) {
        s.tick = 16;
        s.time += (16 * params.speed) / sampleRate;
      }
      s.tick -= 1;
      if (env <= 0) {
        s.a1 = 0;
        s.a2 = 0;
        s.b1 = 0;
        s.b2 = 0;
        s.tick = 0;
        outputs.left = 0;
        outputs.right = 0;
        return;
      }
      if (update) {
        const t = s.time;
        const motion = params.motion;
        const f = 261.6255653005986 * Math.pow(2, inputs.pitch);
        for (let k = 0; k < 5; k++) {
          const drift = motion * 5 * Math.sin(TAU * (t * (1 + 0.29 * k) + voice * 0.37 + k * 0.61));
          const cents = params.detune * SPREAD[k] + drift;
          const inc = (f * Math.pow(2, cents / 1200)) / sampleRate;
          s.inc[k] = inc > 0.45 ? 0.45 : inc;
          // each oscillator wanders a little from side to side
          let pan = params.width * (PAN[k] + 0.3 * motion * Math.sin(TAU * (t * 0.53 + k * 0.23 + voice * 0.19)));
          pan = pan > 1 ? 1 : pan < -1 ? -1 : pan;
          s.gainL[k] = Math.sqrt(0.5 * (1 - pan));
          s.gainR[k] = Math.sqrt(0.5 * (1 + pan));
        }
        s.subInc = (f * 0.5) / sampleRate;
        s.pulse = 0.5 + 0.32 * motion * Math.sin(TAU * (t * 0.81 + voice * 0.29));
        const base = 0.4 * inputs.pitch + params.bloom * (env - 0.7) + params.touch * 2 * (inputs.velocity - 0.7) + 2.5 * inputs.wheel;
        const top = sampleRate * 0.45;
        let fl = params.cutoff * Math.pow(2, base + motion * 1.1 * Math.sin(TAU * (t * 0.71 + voice * 0.13)));
        let fr = params.cutoff * Math.pow(2, base + motion * 1.1 * Math.sin(TAU * (t * 0.71 + voice * 0.13 + 0.3)));
        fl = fl > top ? top : fl < 30 ? 30 : fl;
        fr = fr > top ? top : fr < 30 ? 30 : fr;
        s.gL = Math.tan((3.141592653589793 * fl) / sampleRate);
        s.gR = Math.tan((3.141592653589793 * fr) / sampleRate);
      }
      let left = 0;
      let right = 0;
      const hollow = params.hollow;
      const pulse = s.pulse;
      for (let k = 0; k < 5; k++) {
        const p = s.phase[k];
        const dt = s.inc[k];
        let q = p + pulse;
        if (q >= 1) q -= 1;
        const x = saw(p, dt) - hollow * saw(q, dt);
        left += x * s.gainL[k];
        right += x * s.gainR[k];
        const next = p + dt;
        s.phase[k] = next >= 1 ? next - 1 : next;
      }
      // two state-variable low-passes, one per side
      const damp = 2 - 1.9 * params.resonance;
      const gl = s.gL;
      const hl = 1 / (1 + gl * (gl + damp));
      const vl = hl * (s.a1 + gl * (left - s.a2));
      const yl = s.a2 + gl * vl;
      s.a1 = 2 * vl - s.a1;
      s.a2 = 2 * yl - s.a2;
      const gr = s.gR;
      const hr = 1 / (1 + gr * (gr + damp));
      const vr = hr * (s.b1 + gr * (right - s.b2));
      const yr = s.b2 + gr * vr;
      s.b1 = 2 * vr - s.b1;
      s.b2 = 2 * yr - s.b2;
      // a sine an octave under each note, in the middle and outside the filter
      const low = params.body * 0.9 * Math.sin(TAU * s.sub);
      s.sub += s.subInc;
      if (s.sub >= 1) s.sub -= 1;
      const amp = 0.062 * env * (1 - params.touch * 0.7 * (1 - inputs.velocity));
      outputs.left = (yl + low) * amp;
      outputs.right = (yr + low) * amp;
    },
  }),
});

const Chorus = defineModule({
  type: "tide-chorus",
  title: "Chorus",
  params: {
    amount: param.number({ label: "Chorus", default: 0.6, min: 0, max: 1 }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
const TAU = 6.283185307179586;
function read(line, at) {
  const n = line.length;
  let p = at;
  if (p < 0) p += n;
  const i = Math.floor(p);
  const j = i + 1 >= n ? 0 : i + 1;
  return line[i] + (line[j] - line[i]) * (p - i);
}
`,
    state: () => ({
      l: new Float32Array(Math.ceil(sampleRate * 0.04)),
      r: new Float32Array(Math.ceil(sampleRate * 0.04)),
      w: 0,
      slow: 0,
      fast: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const n = s.l.length;
      s.l[s.w] = inputs.left;
      s.r[s.w] = inputs.right;
      const ms = sampleRate / 1000;
      let wl = 0;
      let wr = 0;
      for (let k = 0; k < 3; k++) {
        const a = TAU * (s.slow + k / 3);
        const b = TAU * (s.fast + k / 3);
        wl += read(s.l, s.w - (13 + 4 * Math.sin(a) + 0.25 * Math.sin(b)) * ms);
        wr += read(s.r, s.w - (14 + 4 * Math.sin(a + 1.9) + 0.25 * Math.sin(b + 1.9)) * ms);
      }
      const amount = params.amount;
      outputs.outLeft = inputs.left * (1 - 0.45 * amount) + wl * 0.37 * amount;
      outputs.outRight = inputs.right * (1 - 0.45 * amount) + wr * 0.37 * amount;
      s.slow += 0.47 / sampleRate;
      if (s.slow >= 1) s.slow -= 1;
      s.fast += 5.3 / sampleRate;
      if (s.fast >= 1) s.fast -= 1;
      s.w = s.w + 1 >= n ? 0 : s.w + 1;
    },
  }),
});

const Space = defineModule({
  type: "tide-space",
  title: "Space",
  params: {
    mix: param.number({ label: "Space", default: 0.35, min: 0, max: 1 }),
    decay: param.number({ label: "Space length", default: 5, min: 0.5, max: 20, unit: "s", scale: "log" }),
    volume: param.number({ label: "Volume", default: 1, min: 0, max: 2 }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
const TIMES = [31.7, 37.1, 41.3, 43.9, 53.9, 61.3, 71.9, 83.3];
function soft(x) {
  const a = Math.abs(x);
  if (a <= 0.7) return x;
  const y = 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3);
  return x < 0 ? -y : y;
}
`,
    // eight delay lines side by side in one block, each `size` samples
    state: () => ({
      lines: new Float32Array(8 * Math.ceil(sampleRate * 0.09)),
      tone: new Float64Array(8),
      out: new Float64Array(8),
      gain: new Float64Array(8),
      len: new Float64Array(8),
      w: 0,
      wobble: 0,
      known: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const size = s.lines.length / 8;
      if (s.known !== params.decay) {
        s.known = params.decay;
        for (let k = 0; k < 8; k++) {
          s.len[k] = Math.floor((TIMES[k] * sampleRate) / 1000);
          s.gain[k] = Math.pow(10, (-3 * TIMES[k]) / (1000 * params.decay));
        }
      }
      const keep = 1 - Math.exp((-6.283185307179586 * 4500) / sampleRate);
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const sway = 0.0003 * sampleRate * Math.sin(6.283185307179586 * (s.wobble * (1 + (k % 3)) + k / 8));
        let at = s.w - s.len[k] + sway;
        if (at < 0) at += size;
        const i = Math.floor(at);
        const j = i + 1 >= size ? 0 : i + 1;
        const a = s.lines[k * size + i];
        const b = s.lines[k * size + j];
        s.tone[k] += keep * (a + (b - a) * (at - i) - s.tone[k]);
        s.out[k] = s.tone[k] * s.gain[k];
        sum += s.out[k];
      }
      let wetL = 0;
      let wetR = 0;
      for (let k = 0; k < 8; k++) {
        const side = k % 2 === 0 ? inputs.left : inputs.right;
        s.lines[k * size + s.w] = side * 0.5 + s.out[k] - 0.25 * sum;
        const sign = k % 4 < 2 ? 1 : -1;
        if (k % 2 === 0) wetL += sign * s.tone[k];
        else wetR += sign * s.tone[k];
      }
      s.wobble += 0.19 / sampleRate;
      if (s.wobble >= 1) s.wobble -= 1;
      s.w = s.w + 1 >= size ? 0 : s.w + 1;
      const mix = params.mix;
      const volume = params.volume;
      outputs.outLeft = soft((inputs.left * (1 - 0.6 * mix) + wetL * 0.8 * mix) * volume);
      outputs.outRight = soft((inputs.right * (1 - 0.6 * mix) + wetR * 0.8 * mix) * volume);
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.slowtide.pad",
  name: "Slow Tide",
  description: "A warm, wide pad that keeps moving.",
  version: "1.0.0",
  voices: 16,
  modules: { env: SlowEnv, voice: PadVoice, sumL: VoiceMix, sumR: VoiceMix, chorus: Chorus, space: Space },
  cables: ({ keys, env, voice, sumL, sumR, chorus, space, out }) => [
    [keys.gate, env.gate],
    [keys.trig, env.retrig],
    [keys.pitch, voice.pitch],
    [keys.bend, voice.pitch],
    [keys.velocity, voice.velocity],
    [keys.mod, voice.wheel],
    [env.env, voice.env],
    [voice.left, sumL.in],
    [voice.right, sumR.in],
    [sumL.left, chorus.left],
    [sumR.left, chorus.right],
    [chorus.outLeft, space.left],
    [chorus.outRight, space.right],
    [space.outLeft, out.left],
    [space.outRight, out.right],
  ],
  // Add new knobs at the end; projects remember these names.
  params: {
    brightness: "voice.cutoff",
    bloom: "voice.bloom",
    resonance: "voice.resonance",
    attack: "env.attack",
    release: "env.release",
    motion: "voice.motion",
    speed: "voice.speed",
    detune: "voice.detune",
    hollow: "voice.hollow",
    body: "voice.body",
    width: "voice.width",
    chorus: "chorus.amount",
    space: "space.mix",
    length: "space.decay",
    touch: "voice.touch",
    volume: "space.volume",
  },
});
