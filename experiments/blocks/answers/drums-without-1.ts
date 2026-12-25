// A three-piece synthesized drum kit: kick (key 36), snare (38), closed hi-hat (42).
//
// `Pads` runs per voice and only turns a note into "this drum was hit this hard". The hits are summed and
// played by `Kit`, one module with one of each drum, so which voice a note lands on never cuts a tail off.
import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

const Pads = defineModule({
  type: "drum-pads",
  title: "Pads",
  description: "Sends a hit on the output of the drum whose key was struck.",
  params: {},
  jacks: {
    pitch: jack.controlIn({ kind: "pitch", voices: true }),
    trig: jack.controlIn({ kind: "gate", voices: true }),
    velocity: jack.controlIn({ voices: true }),
    kick: jack.audioOut({ voices: true }),
    snare: jack.audioOut({ voices: true }),
    hat: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    sample({ inputs, outputs }) {
      const key = Math.round(inputs.pitch * 12) + 60;
      const hit = inputs.trig > 0.5 ? inputs.velocity : 0;
      outputs.kick = key === 36 ? hit : 0;
      outputs.snare = key === 38 ? hit : 0;
      outputs.hat = key === 42 ? hit : 0;
    },
  }),
});

const level = (label: string, value: number) => param.number({ label, default: value, min: 0, max: 1, smoothing: 0.01 });
const amount = (label: string, value: number) => param.number({ label, default: value, min: 0, max: 1 });

const Kit = defineModule({
  type: "drum-kit",
  title: "Kit",
  description: "One synthesized kick, snare and closed hi-hat.",
  params: {
    kickLevel: level("Kick Level", 0.8),
    kickTune: param.number({ label: "Kick Tune", default: 50, min: 30, max: 100, unit: "Hz", scale: "log" }),
    kickDecay: param.number({ label: "Kick Decay", default: 0.45, min: 0.08, max: 2, unit: "s", scale: "log" }),
    kickPunch: amount("Kick Punch", 0.5),
    kickClick: amount("Kick Click", 0.3),
    snareLevel: level("Snare Level", 0.7),
    snareTune: param.number({ label: "Snare Tune", default: 185, min: 120, max: 320, unit: "Hz", scale: "log" }),
    snareDecay: param.number({ label: "Snare Decay", default: 0.22, min: 0.05, max: 0.8, unit: "s", scale: "log" }),
    snareSnap: amount("Snare Snap", 0.6),
    snareTone: param.number({ label: "Snare Tone", default: 4000, min: 1200, max: 9000, unit: "Hz", scale: "log" }),
    hatLevel: level("Hat Level", 0.6),
    hatDecay: param.number({ label: "Hat Decay", default: 0.07, min: 0.02, max: 0.5, unit: "s", scale: "log" }),
    hatTone: param.number({ label: "Hat Tone", default: 7500, min: 3000, max: 12000, unit: "Hz", scale: "log" }),
    hatMetal: amount("Hat Metal", 0.6),
    volume: level("Volume", 0.8),
  },
  jacks: {
    kick: jack.audioIn({}),
    snare: jack.audioIn({}),
    hat: jack.audioIn({}),
    out: jack.audioOut({}),
  },
  dsp: dsp({
    // The six square waves of the hat's metallic part, in Hz.
    prelude: "const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];",
    state: () => ({
      seed: 22222,
      // kick: last trigger input, loudness, time since the hit, phase, velocity, last output, fading remainder of a cut hit
      kIn: 0,
      kEnv: 0,
      kTime: 0,
      kPhase: 0,
      kVel: 0,
      kLast: 0,
      kTail: 0,
      // snare: two body tones, noise and its two filter memories
      sIn: 0,
      sBody: 0,
      sNoise: 0,
      sPhaseA: 0,
      sPhaseB: 0,
      sVel: 0,
      s1: 0,
      s2: 0,
      sLast: 0,
      sTail: 0,
      // hat
      hIn: 0,
      hEnv: 0,
      hVel: 0,
      h1: 0,
      h2: 0,
      hLast: 0,
      hTail: 0,
      metal: new Float64Array(6),
    }),
    sample({ inputs, outputs, params, state: s, sampleRate: fs }) {
      // What is left of a drum that is struck again fades over a few ms, so the cut does not click.
      const fade = Math.exp(-1 / (0.002 * fs));
      // -60 dB after the decay time.
      const sixty = -6.9078;

      s.seed = (s.seed * 16807) % 2147483647;
      const noise = s.seed / 1073741823.5 - 1;

      // Kick: a sine that falls onto its pitch, with a short noise click.
      const kIn = inputs.kick;
      if (kIn > 0 && s.kIn <= 0) {
        s.kVel = Math.min(1, kIn);
        s.kTail = s.kLast;
        s.kEnv = 1;
        s.kTime = 0;
        s.kPhase = 0;
      }
      s.kIn = kIn;
      const sweep = 1 + params.kickPunch * (1 + 5 * s.kVel) * Math.exp(-s.kTime / 0.022);
      s.kPhase += (params.kickTune * sweep) / fs;
      s.kPhase -= Math.floor(s.kPhase);
      const click = noise * params.kickClick * 0.6 * Math.exp(-s.kTime / 0.0025);
      const thump = Math.sin(2 * Math.PI * s.kPhase);
      const kick = (thump + click) * s.kEnv * s.kVel * Math.sqrt(s.kVel) * params.kickLevel * 0.9;
      s.kEnv *= Math.exp(sixty / (params.kickDecay * fs));
      if (s.kEnv < 1e-5) s.kEnv = 0;
      s.kTime += 1 / fs;
      s.kTail *= fade;
      s.kLast = kick + s.kTail;

      // Snare: two tones for the drum head, band-passed noise for the wires.
      const sIn = inputs.snare;
      if (sIn > 0 && s.sIn <= 0) {
        s.sVel = Math.min(1, sIn);
        s.sTail = s.sLast;
        s.sBody = 1;
        s.sNoise = 1;
        s.sPhaseA = 0;
        s.sPhaseB = 0;
      }
      s.sIn = sIn;
      const bend = 1 + 0.4 * s.sBody * s.sBody * s.sBody * s.sBody;
      s.sPhaseA += (params.snareTune * bend) / fs;
      s.sPhaseA -= Math.floor(s.sPhaseA);
      s.sPhaseB += (params.snareTune * 1.78 * bend) / fs;
      s.sPhaseB -= Math.floor(s.sPhaseB);
      const head = (Math.sin(2 * Math.PI * s.sPhaseA) + 0.6 * Math.sin(2 * Math.PI * s.sPhaseB)) * 0.6 * s.sBody;
      const sg = Math.tan((Math.PI * Math.min(params.snareTone, 0.45 * fs)) / fs);
      const sk = 1.2;
      const sa = 1 / (1 + sg * (sg + sk));
      const sv1 = sa * (s.s1 + sg * (noise - s.s2));
      const sv2 = s.s2 + sg * sv1;
      s.s1 = 2 * sv1 - s.s1;
      s.s2 = 2 * sv2 - s.s2;
      const wires = sv1 * 1.6 * s.sNoise;
      // A harder hit brings out more of the wires.
      const snap = params.snareSnap * (0.7 + 0.3 * s.sVel);
      const snare = (head * (1 - snap) + wires * snap) * s.sVel * Math.sqrt(s.sVel) * params.snareLevel * 1.05;
      s.sBody *= Math.exp(sixty / (params.snareDecay * 0.6 * fs));
      s.sNoise *= Math.exp(sixty / (params.snareDecay * fs));
      if (s.sBody < 1e-5) s.sBody = 0;
      if (s.sNoise < 1e-5) s.sNoise = 0;
      s.sTail *= fade;
      s.sLast = snare + s.sTail;

      // Closed hi-hat: square waves and noise through a high-pass.
      const hIn = inputs.hat;
      if (hIn > 0 && s.hIn <= 0) {
        s.hVel = Math.min(1, hIn);
        s.hTail = s.hLast;
        s.hEnv = 1;
      }
      s.hIn = hIn;
      let ring = 0;
      for (let i = 0; i < 6; i++) {
        s.metal[i] += (METAL[i] * 1.6) / fs;
        s.metal[i] -= Math.floor(s.metal[i]);
        ring += s.metal[i] < 0.5 ? 1 : -1;
      }
      const source = (ring / 3) * params.hatMetal + noise * (1 - params.hatMetal);
      const hg = Math.tan((Math.PI * Math.min(params.hatTone, 0.45 * fs)) / fs);
      const hk = 1.1;
      const ha = 1 / (1 + hg * (hg + hk));
      const hv1 = ha * (s.h1 + hg * (source - s.h2));
      const hv2 = s.h2 + hg * hv1;
      s.h1 = 2 * hv1 - s.h1;
      s.h2 = 2 * hv2 - s.h2;
      const high = source - hk * hv1 - hv2;
      const hat = high * s.hEnv * s.hVel * Math.sqrt(s.hVel) * params.hatLevel * 0.8;
      s.hEnv *= Math.exp(sixty / (params.hatDecay * fs));
      if (s.hEnv < 1e-5) s.hEnv = 0;
      s.hTail *= fade;
      s.hLast = hat + s.hTail;

      outputs.out = (s.kLast + s.sLast + s.hLast) * params.volume;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.synthdrums",
  name: "Synth Drums",
  description: "Kick (36), snare (38) and closed hi-hat (42), all synthesized.",
  voices: 16,
  modules: { pads: Pads, kickSum: VoiceMix, snareSum: VoiceMix, hatSum: VoiceMix, kit: Kit },
  cables: ({ keys, pads, kickSum, snareSum, hatSum, kit, out }) => [
    [keys.pitch, pads.pitch],
    [keys.trig, pads.trig],
    [keys.velocity, pads.velocity],
    [pads.kick, kickSum.in],
    [pads.snare, snareSum.in],
    [pads.hat, hatSum.in],
    [kickSum.left, kit.kick],
    [snareSum.left, kit.snare],
    [hatSum.left, kit.hat],
    [kit.out, out.left],
    [kit.out, out.right],
  ],
  params: {
    kickLevel: "kit.kickLevel",
    kickTune: "kit.kickTune",
    kickDecay: "kit.kickDecay",
    kickPunch: "kit.kickPunch",
    kickClick: "kit.kickClick",
    snareLevel: "kit.snareLevel",
    snareTune: "kit.snareTune",
    snareDecay: "kit.snareDecay",
    snareSnap: "kit.snareSnap",
    snareTone: "kit.snareTone",
    hatLevel: "kit.hatLevel",
    hatDecay: "kit.hatDecay",
    hatTone: "kit.hatTone",
    hatMetal: "kit.hatMetal",
    volume: "kit.volume",
  },
});
