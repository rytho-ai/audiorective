import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

/*
 * Kick (key 36), snare (38) and closed hi-hat (42), all synthesized.
 *
 * A voice is free for the next note as soon as its key is let go, and drum notes are short. So every voice carries
 * all three drums: a hit starts one of them and leaves the others ringing.
 */
const Kit = defineModule({
  type: "drum-kit",
  title: "Drum Kit",
  description: "A synthesized kick, snare and closed hi-hat.",
  params: {
    kickTune: param.number({ label: "Kick Tune", default: 50, min: 35, max: 90, unit: "Hz", scale: "log" }),
    kickDecay: param.number({ label: "Kick Decay", default: 0.45, min: 0.08, max: 1.5, unit: "s", scale: "log" }),
    kickPunch: param.number({ label: "Kick Punch", default: 0.5, min: 0, max: 1 }),
    kickLevel: param.number({ label: "Kick Level", default: 0.8, min: 0, max: 1 }),
    snareTune: param.number({ label: "Snare Tune", default: 185, min: 120, max: 320, unit: "Hz", scale: "log" }),
    snareDecay: param.number({ label: "Snare Decay", default: 0.22, min: 0.06, max: 0.8, unit: "s", scale: "log" }),
    snareSnap: param.number({ label: "Snare Snappy", default: 0.6, min: 0, max: 1 }),
    snareLevel: param.number({ label: "Snare Level", default: 0.7, min: 0, max: 1 }),
    hatTone: param.number({ label: "Hat Tone", default: 7500, min: 3000, max: 12000, unit: "Hz", scale: "log" }),
    hatDecay: param.number({ label: "Hat Decay", default: 0.07, min: 0.02, max: 0.4, unit: "s", scale: "log" }),
    hatLevel: param.number({ label: "Hat Level", default: 0.7, min: 0, max: 1 }),
  },
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    prelude: `
// the step of a square wave, smoothed so that it does not alias
function blep(t, dt) {
  if (t < dt) { const a = t / dt; return a + a - a * a - 1; }
  if (t > 1 - dt) { const a = (t - 1) / dt; return a * a + a + a + 1; }
  return 0;
}
function square(p, dt) {
  let h = p + 0.5;
  if (h >= 1) h -= 1;
  return (p < 0.5 ? 1 : -1) + blep(p, dt) - blep(h, dt);
}
`,
    state: () => ({
      gate: 0,
      trig: 0,
      seed: 0,
      // kick
      kOn: 0,
      kT: 0,
      kVel: 0,
      kPhase: 0,
      kLast: 0,
      kTail: 0,
      // snare
      sOn: 0,
      sT: 0,
      sVel: 0,
      sPhase1: 0,
      sPhase2: 0,
      sLow: 0,
      sBand: 0,
      sLast: 0,
      sTail: 0,
      // hat
      hOn: 0,
      hT: 0,
      hVel: 0,
      hPhase: new Float64Array(6),
      hLow: 0,
      hBand: 0,
      hLast: 0,
      hTail: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate, voice }) {
      const dt = 1 / sampleRate;
      const gate = inputs.gate > 0.5 ? 1 : 0;
      const trig = inputs.trig > 0.5 ? 1 : 0;
      // the gate catches a key struck again while held, the trigger one struck on the very frame another is let go
      if ((gate === 1 && s.gate === 0) || (trig === 1 && s.trig === 0)) {
        const note = Math.round(inputs.pitch * 12) + 60;
        const vel = 0.15 + 0.85 * inputs.velocity * inputs.velocity;
        // what a drum was still sounding fades over a few milliseconds instead of stopping with a click
        if (note === 36) {
          s.kTail = s.kLast;
          s.kOn = 1;
          s.kT = 0;
          s.kVel = vel;
          s.kPhase = 0;
        } else if (note === 38) {
          s.sTail = s.sLast;
          s.sOn = 1;
          s.sT = 0;
          s.sVel = vel;
          s.sPhase1 = 0;
          s.sPhase2 = 0;
        } else if (note === 42) {
          s.hTail = s.hLast;
          s.hOn = 1;
          s.hT = 0;
          s.hVel = vel;
        }
      }
      s.gate = gate;
      s.trig = trig;

      if (s.seed === 0) s.seed = 12345 + voice * 7919;
      s.seed = (s.seed * 16807) % 2147483647;
      const noise = (s.seed / 2147483647) * 2 - 1;
      const fade = Math.exp(-dt / 0.001);

      let kick = 0;
      if (s.kOn === 1) {
        const t = s.kT;
        // the pitch falls onto the tuned note: that fall is the thump
        const f = params.kickTune * (1 + (1 + 5 * params.kickPunch) * Math.exp(-t / 0.028) + 4 * params.kickPunch * Math.exp(-t / 0.004));
        const env = Math.exp((-6.9 * t) / params.kickDecay) * Math.min(1, t / 0.001);
        const body = Math.tanh(1.6 * Math.sin(6.283185307179586 * s.kPhase)) / Math.tanh(1.6);
        const click = noise * params.kickPunch * 0.25 * Math.exp(-t / 0.0015);
        kick = (body * env + click) * s.kVel * params.kickLevel;
        s.kPhase = (s.kPhase + f * dt) % 1;
        s.kT = t + dt;
        if (t > params.kickDecay * 1.5) s.kOn = 0;
      }
      s.kLast = kick + s.kTail;
      s.kTail *= fade;

      let snare = 0;
      if (s.sOn === 1) {
        const t = s.sT;
        // the drum head: two tones that drop a little at the start
        const bend = 1 + 0.3 * Math.exp(-t / 0.012);
        const head =
          (0.7 * Math.sin(6.283185307179586 * s.sPhase1) + 0.4 * Math.sin(6.283185307179586 * s.sPhase2)) *
          Math.exp((-6.9 * t) / (params.snareDecay * 0.6));
        s.sPhase1 = (s.sPhase1 + params.snareTune * bend * dt) % 1;
        s.sPhase2 = (s.sPhase2 + params.snareTune * 1.79 * bend * dt) % 1;
        // the wires: noise above 1.5 kHz
        const g = Math.tan((3.141592653589793 * 1500) / sampleRate);
        const hp = (noise - (1.2 + g) * s.sBand - s.sLow) / (1 + 1.2 * g + g * g);
        const v1 = g * hp;
        const band = v1 + s.sBand;
        s.sBand = band + v1;
        const v2 = g * band;
        s.sLow = s.sLow + 2 * v2;
        const wires = hp * Math.exp((-6.9 * t) / params.snareDecay);
        const snap = params.snareSnap;
        snare = (head * (1 - 0.55 * snap) + wires * snap * 0.8) * Math.min(1, t / 0.0005) * s.sVel * params.snareLevel;
        s.sT = t + dt;
        if (t > params.snareDecay * 1.5) s.sOn = 0;
      }
      s.sLast = snare + s.sTail;
      s.sTail *= fade;

      let hat = 0;
      if (s.hOn === 1) {
        const t = s.hT;
        // six square waves out of tune with each other make the metal
        let metal = 0;
        for (let i = 0; i < 6; i++) {
          const f = i === 0 ? 205.3 : i === 1 ? 304.4 : i === 2 ? 369.6 : i === 3 ? 522.7 : i === 4 ? 540 : 800;
          const step = f * 1.7 * dt;
          metal += square(s.hPhase[i], step);
          s.hPhase[i] = (s.hPhase[i] + step) % 1;
        }
        const src = metal * 0.22 + noise * 0.5;
        const g = Math.tan(3.141592653589793 * Math.min(params.hatTone / sampleRate, 0.45));
        const hp = (src - (0.9 + g) * s.hBand - s.hLow) / (1 + 0.9 * g + g * g);
        const v1 = g * hp;
        const band = v1 + s.hBand;
        s.hBand = band + v1;
        const v2 = g * band;
        s.hLow = s.hLow + 2 * v2;
        hat = hp * Math.exp((-6.9 * t) / params.hatDecay) * Math.min(1, t / 0.0005) * s.hVel * params.hatLevel;
        s.hT = t + dt;
        if (t > params.hatDecay * 1.5) s.hOn = 0;
      }
      s.hLast = hat + s.hTail;
      s.hTail *= fade;

      outputs.out = s.kLast + s.sLast + s.hLast;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.synthkit",
  name: "Synth Kit",
  description: "Synthesized kick (key 36), snare (38) and closed hi-hat (42).",
  voices: 8,
  modules: { kit: Kit, mix: VoiceMix },
  settings: { mix: { level: 0.55, spread: 0 } },
  cables: ({ keys, kit, mix, out }) => [
    [keys.pitch, kit.pitch],
    [keys.gate, kit.gate],
    [keys.trig, kit.trig],
    [keys.velocity, kit.velocity],
    [kit.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    kickTune: "kit.kickTune",
    kickDecay: "kit.kickDecay",
    kickPunch: "kit.kickPunch",
    kickLevel: "kit.kickLevel",
    snareTune: "kit.snareTune",
    snareDecay: "kit.snareDecay",
    snareSnap: "kit.snareSnap",
    snareLevel: "kit.snareLevel",
    hatTone: "kit.hatTone",
    hatDecay: "kit.hatDecay",
    hatLevel: "kit.hatLevel",
    volume: { param: "mix.level", label: "Volume" },
  },
});
