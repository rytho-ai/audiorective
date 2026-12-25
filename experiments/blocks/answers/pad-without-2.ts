// Driftwood: a warm, wide, slowly moving pad.
import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
import { createEnv } from "@audiorective/synth";

const Env = createEnv({
  params: {
    attack: { default: 1.2, min: 0.01, max: 8 },
    decay: { default: 1.5 },
    sustain: { default: 1 },
    release: { default: 3.5, min: 0.05, max: 12 },
  },
});

/** One note: four drifting oscillators spread over two sides, a sine an octave down, and a low-pass per side. */
const PadVoice = defineModule({
  type: "pad-voice",
  title: "Pad voice",
  params: {
    bright: param.number({ label: "Brightness", default: 1100, min: 150, max: 9000, unit: "Hz", scale: "log" }),
    resonance: param.number({ label: "Resonance", default: 0.15, min: 0, max: 0.85 }),
    motion: param.number({ label: "Motion", default: 0.5, min: 0, max: 1 }),
    speed: param.number({ label: "Motion Speed", default: 0.18, min: 0.02, max: 2, unit: "Hz", scale: "log" }),
    detune: param.number({ label: "Detune", default: 11, min: 0, max: 35, unit: "ct" }),
    shape: param.number({ label: "Saw to Pulse", default: 0.3, min: 0, max: 1 }),
    sub: param.number({ label: "Sub", default: 0.25, min: 0, max: 1 }),
    width: param.number({ label: "Width", default: 0.8, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    amp: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    wheel: jack.controlIn({ voices: true }),
    left: jack.audioOut({ voices: true }),
    right: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
      // the step of a saw, rounded off so that high notes do not alias
      function saw(t, dt) {
        let y = 2 * t - 1;
        if (t < dt) { const x = t / dt; y -= x + x - x * x - 1; }
        else if (t > 1 - dt) { const x = (t - 1) / dt; y -= x * x + x + x + 1; }
        return y;
      }
      const SPREAD = [-1, -0.34, 0.39, 0.93];
      const PAN = [-1, 0.6, -0.6, 1];
      const RATE = [1, 1.37, 0.73, 1.91];
    `,
    state: () => ({
      started: false,
      phase: new Float64Array(4),
      drift: new Float64Array(4),
      inc: new Float64Array(4),
      pw: new Float64Array(4),
      gainL: new Float64Array(4),
      gainR: new Float64Array(4),
      sweepA: 0,
      sweepB: 0,
      subPhase: 0,
      subInc: 0,
      tick: 0,
      vel: 0,
      cut: 0,
      a1: 0,
      a2: 0,
      a3: 0,
      l1: 0,
      l2: 0,
      r1: 0,
      r2: 0,
    }),
    sample({ inputs, outputs, params, state, voice, sampleRate }) {
      if (!state.started) {
        state.started = true;
        // every voice and oscillator begins somewhere else, so a chord does not move in step
        for (let i = 0; i < 4; i++) {
          const n = voice * 4 + i + 1;
          state.phase[i] = (n * 0.61803398875) % 1;
          state.drift[i] = (n * 0.41421356237) % 1;
        }
        state.sweepA = (voice * 0.7548776662) % 1;
        state.sweepB = (voice * 0.5698402911) % 1;
      }
      const amp = inputs.amp;
      if (amp < 0.00002) {
        outputs.left = 0;
        outputs.right = 0;
        state.tick = 0;
        state.cut = 0;
        state.l1 = 0;
        state.l2 = 0;
        state.r1 = 0;
        state.r2 = 0;
        return;
      }
      if (state.tick <= 0) {
        // slow things are worked out every 16 samples
        const dt = 16 / sampleRate;
        const motion = params.motion;
        const freq = 261.6255653 * Math.pow(2, inputs.pitch);
        for (let i = 0; i < 4; i++) {
          state.drift[i] = (state.drift[i] + params.speed * RATE[i] * dt) % 1;
          const wave = Math.sin(2 * Math.PI * state.drift[i]);
          const cents = params.detune * SPREAD[i] + motion * 7 * wave;
          state.inc[i] = Math.min(0.45, (freq * Math.pow(2, cents / 1200)) / sampleRate);
          state.pw[i] = 0.5 + 0.38 * motion * Math.sin(2 * Math.PI * state.drift[(i + 1) % 4]);
          const pan = Math.max(-1, Math.min(1, params.width * (PAN[i] + 0.3 * motion * wave)));
          state.gainL[i] = Math.sqrt(0.5 * (1 - pan));
          state.gainR[i] = Math.sqrt(0.5 * (1 + pan));
        }
        state.sweepA = (state.sweepA + params.speed * 0.61 * dt) % 1;
        state.sweepB = (state.sweepB + params.speed * 0.23 * dt) % 1;
        const sweep = Math.sin(2 * Math.PI * state.sweepA) * 0.6 + Math.sin(2 * Math.PI * state.sweepB) * 0.4;
        const octaves = motion * 1.1 * sweep + 2.5 * inputs.wheel + 0.8 * (state.vel - 0.6) + 0.4 * inputs.pitch + 0.8 * (amp - 1);
        const target = Math.max(60, Math.min(0.4 * sampleRate, params.bright * Math.pow(2, octaves)));
        state.cut = state.cut > 0 ? state.cut + (target - state.cut) * 0.08 : target;
        const g = Math.tan((Math.PI * state.cut) / sampleRate);
        const k = 1.6 - 1.45 * params.resonance;
        state.a1 = 1 / (1 + g * (g + k));
        state.a2 = g * state.a1;
        state.a3 = g * state.a2;
        state.subInc = (freq * 0.5) / sampleRate;
        state.tick = 16;
      }
      state.tick -= 1;
      state.vel = state.vel + (inputs.velocity - state.vel) * 0.002;

      let left = 0;
      let right = 0;
      const shape = params.shape;
      for (let i = 0; i < 4; i++) {
        const inc = state.inc[i];
        let t = state.phase[i] + inc;
        if (t >= 1) t -= 1;
        state.phase[i] = t;
        const first = saw(t, inc);
        const second = saw((t + state.pw[i]) % 1, inc);
        const x = first - shape * second;
        left += x * state.gainL[i];
        right += x * state.gainR[i];
      }
      state.subPhase = (state.subPhase + state.subInc) % 1;
      const low = Math.sin(2 * Math.PI * state.subPhase) * params.sub * 1.6;
      left = left * 0.5 + low;
      right = right * 0.5 + low;

      const l3 = left - state.l2;
      const lBand = state.a1 * state.l1 + state.a2 * l3;
      const lLow = state.l2 + state.a2 * state.l1 + state.a3 * l3;
      state.l1 = 2 * lBand - state.l1;
      state.l2 = 2 * lLow - state.l2;
      const r3 = right - state.r2;
      const rBand = state.a1 * state.r1 + state.a2 * r3;
      const rLow = state.r2 + state.a2 * state.r1 + state.a3 * r3;
      state.r1 = 2 * rBand - state.r1;
      state.r2 = 2 * rLow - state.r2;

      const level = amp * (0.5 + 0.5 * state.vel) * 0.11;
      outputs.left = lLow * level;
      outputs.right = rLow * level;
    },
  }),
});

/** What the whole chord goes through: a chorus, a long reverb and the volume. */
const PadSpace = defineModule({
  type: "pad-space",
  title: "Pad space",
  params: {
    chorus: param.number({ label: "Chorus", default: 0.5, min: 0, max: 1 }),
    reverb: param.number({ label: "Reverb", default: 0.35, min: 0, max: 1 }),
    size: param.number({ label: "Reverb Length", default: 5, min: 0.5, max: 20, unit: "s", scale: "log" }),
    volume: param.number({ label: "Volume", default: 0, min: -36, max: 12, unit: "dB" }),
  },
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  dsp: dsp({
    prelude: `
      const CSIZE = Math.ceil(sampleRate * 0.03);
      const RSIZE = Math.ceil(sampleRate * 0.11);
      const TIMES = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617, 0.0719, 0.0833];
      // a sample some way back in a ring that starts at 'base', between two samples
      function tap(line, base, size, write, back) {
        let at = write - back;
        if (at < 0) at += size;
        const i = Math.floor(at);
        const f = at - i;
        const j = i + 1 >= size ? 0 : i + 1;
        return line[base + i] * (1 - f) + line[base + j] * f;
      }
      // untouched up to 0.7, then bent so that nothing passes 1
      function soft(x) {
        const a = Math.abs(x);
        if (a <= 0.7) return x;
        return Math.sign(x) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
      }
    `,
    state: () => ({
      chorusL: new Float32Array(CSIZE),
      chorusR: new Float32Array(CSIZE),
      cw: 0,
      slow: 0,
      fast: 0,
      lines: new Float32Array(RSIZE * 8),
      damp: new Float64Array(8),
      out: new Float64Array(8),
      rw: 0,
      wobble: 0,
      chorus: -1,
      reverb: 0,
      gain: 0,
    }),
    sample({ inputs, outputs, params, state, sampleRate }) {
      const gainTarget = Math.pow(10, params.volume / 20);
      if (state.chorus < 0) {
        state.chorus = params.chorus;
        state.reverb = params.reverb;
        state.gain = gainTarget;
      }
      state.chorus += (params.chorus - state.chorus) * 0.001;
      state.reverb += (params.reverb - state.reverb) * 0.001;
      state.gain += (gainTarget - state.gain) * 0.001;

      // chorus: each side reads its own line at a slowly swinging distance
      state.chorusL[state.cw] = inputs.left;
      state.chorusR[state.cw] = inputs.right;
      state.slow = (state.slow + 0.31 / sampleRate) % 1;
      state.fast = (state.fast + 0.83 / sampleRate) % 1;
      const a = 2 * Math.PI * state.slow;
      const b = 2 * Math.PI * state.fast;
      const backL = (0.012 + 0.0035 * Math.sin(a) + 0.0006 * Math.sin(b)) * sampleRate;
      const backR = (0.012 + 0.0035 * Math.sin(a + 2.1) + 0.0006 * Math.sin(b + 2.1)) * sampleRate;
      const wetL = tap(state.chorusL, 0, CSIZE, state.cw, backL);
      const wetR = tap(state.chorusR, 0, CSIZE, state.cw, backR);
      state.cw = state.cw + 1 >= CSIZE ? 0 : state.cw + 1;
      const amount = state.chorus * 0.75;
      const dryL = (inputs.left + wetL * amount) / (1 + 0.4 * amount);
      const dryR = (inputs.right + wetR * amount) / (1 + 0.4 * amount);

      // reverb: eight echoes that feed each other
      state.wobble = (state.wobble + 0.19 / sampleRate) % 1;
      let sum = 0;
      for (let i = 0; i < 8; i++) {
        const swing = 0.0004 * Math.sin(2 * Math.PI * (state.wobble + i * 0.125));
        const x = tap(state.lines, i * RSIZE, RSIZE, state.rw, (TIMES[i] + swing) * sampleRate);
        state.damp[i] = state.damp[i] + (x - state.damp[i]) * 0.45;
        state.out[i] = state.damp[i] * Math.pow(0.001, TIMES[i] / params.size);
        sum += state.out[i];
      }
      let tailL = 0;
      let tailR = 0;
      for (let i = 0; i < 8; i++) {
        const odd = i % 2;
        state.lines[i * RSIZE + state.rw] = state.out[i] - sum * 0.25 + (odd ? dryR : dryL) * 0.5;
        const sign = i % 4 < 2 ? 1 : -1;
        if (odd) tailR += state.out[i] * sign;
        else tailL += state.out[i] * sign;
      }
      state.rw = state.rw + 1 >= RSIZE ? 0 : state.rw + 1;

      const wet = state.reverb;
      outputs.outLeft = soft((dryL * (1 - 0.5 * wet) + tailL * wet * 0.8) * state.gain);
      outputs.outRight = soft((dryR * (1 - 0.5 * wet) + tailR * wet * 0.8) * state.gain);
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.driftwood",
  name: "Driftwood",
  description: "A warm, wide pad that keeps moving.",
  version: "1.0.0",
  voices: 16,
  modules: { env: Env, voice: PadVoice, mixL: VoiceMix, mixR: VoiceMix, space: PadSpace },
  cables: ({ keys, env, voice, mixL, mixR, space, out }) => [
    [keys.pitch, voice.pitch],
    [keys.bend, voice.pitch],
    [keys.gate, env.gate],
    [keys.velocity, voice.velocity],
    [keys.mod, voice.wheel],
    [env.env, voice.amp],
    [voice.left, mixL.in],
    [voice.right, mixR.in],
    [mixL.left, space.left],
    [mixR.right, space.right],
    [space.outLeft, out.left],
    [space.outRight, out.right],
  ],
  params: {
    attack: "env.attack",
    release: "env.release",
    brightness: "voice.bright",
    resonance: "voice.resonance",
    motion: "voice.motion",
    speed: "voice.speed",
    detune: "voice.detune",
    shape: "voice.shape",
    sub: "voice.sub",
    width: "voice.width",
    chorus: "space.chorus",
    reverb: "space.reverb",
    length: "space.size",
    volume: "space.volume",
  },
});
