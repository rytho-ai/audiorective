import { VoiceMix, defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

/*
 * The whole kit is one module, and every voice carries its own kick, snare and hat.
 * A short drum hit is let go at once, so the next hit, of any drum, usually lands on
 * the same voice. With all three drums in each voice, that never cuts another's tail.
 */

const level = (label: string, value: number) => param.number({ label, default: value, min: 0, max: 1 });
const seconds = (label: string, value: number, min: number, max: number) =>
  param.number({ label, default: value, min, max, unit: "s", scale: "log" });
const hertz = (label: string, value: number, min: number, max: number) => param.number({ label, default: value, min, max, unit: "Hz", scale: "log" });

interface Voice {
  wasTrig: number;
  wasNote: number;
  seed: number;
  // Each drum: how loud it was struck, its envelope, and the fade of what a new hit interrupted.
  kVel: number;
  kAmp: number;
  kSweep: number;
  kClick: number;
  kPhase: number;
  kTime: number;
  kLast: number;
  kTail: number;
  sVel: number;
  sBody: number;
  sNoise: number;
  sPhase1: number;
  sPhase2: number;
  sTime: number;
  sLow: number;
  sBand: number;
  sLast: number;
  sTail: number;
  hVel: number;
  hAmp: number;
  hPhases: Float64Array;
  hTime: number;
  hLow: number;
  hBand: number;
  hLast: number;
  hTail: number;
}

const Drums = defineModule({
  type: "drums",
  title: "Drums",
  params: {
    kickTune: hertz("Kick tune", 50, 30, 100),
    kickDecay: seconds("Kick decay", 0.45, 0.08, 2),
    kickPunch: level("Kick punch", 0.5),
    kickClick: level("Kick click", 0.3),
    kickLevel: level("Kick level", 0.8),
    snareTune: hertz("Snare tune", 185, 100, 400),
    snareDecay: seconds("Snare decay", 0.22, 0.05, 1),
    snareSnap: level("Snare snappy", 0.6),
    snareTone: hertz("Snare tone", 1800, 500, 8000),
    snareLevel: level("Snare level", 0.6),
    hatDecay: seconds("Hat decay", 0.07, 0.02, 0.4),
    hatTone: hertz("Hat tone", 7500, 3000, 12000),
    hatMetal: level("Hat metal", 0.6),
    hatLevel: level("Hat level", 0.7),
  },
  jacks: {
    pitch: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp<Voice>({
    state: () => ({
      wasTrig: 0,
      wasNote: -1,
      seed: 1,
      kVel: 0,
      kAmp: 0,
      kSweep: 0,
      kClick: 0,
      kPhase: 0,
      kTime: 0,
      kLast: 0,
      kTail: 0,
      sVel: 0,
      sBody: 0,
      sNoise: 0,
      sPhase1: 0,
      sPhase2: 0,
      sTime: 0,
      sLow: 0,
      sBand: 0,
      sLast: 0,
      sTail: 0,
      hVel: 0,
      hAmp: 0,
      hPhases: new Float64Array(6),
      hTime: 0,
      hLow: 0,
      hBand: 0,
      hLast: 0,
      hTail: 0,
    }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      const note = Math.round(60 + 12 * inputs.pitch);
      const trig = inputs.trig > 0.5 ? 1 : 0;
      // A new hit: the trigger rises, or the note changes while it is still high.
      if (trig === 1 && (s.wasTrig === 0 || note !== s.wasNote)) {
        const vel = Math.pow(inputs.velocity, 1.5);
        if (note === 36) {
          s.kTail = s.kLast;
          s.kVel = vel;
          s.kAmp = 1;
          s.kSweep = 1;
          s.kClick = 1;
          s.kPhase = 0;
          s.kTime = 0;
        } else if (note === 38) {
          s.sTail = s.sLast;
          s.sVel = vel;
          s.sBody = 1;
          s.sNoise = 1;
          s.sPhase1 = 0;
          s.sPhase2 = 0;
          s.sTime = 0;
        } else if (note === 42) {
          s.hTail = s.hLast;
          s.hVel = vel;
          s.hAmp = 1;
          s.hTime = 0;
        }
      }
      s.wasTrig = trig;
      s.wasNote = note;

      s.seed = (s.seed * 16807) % 2147483647;
      const noise = s.seed / 1073741823.5 - 1;
      const fade = Math.exp(-1 / (0.002 * sampleRate));
      const rise = 1 / (0.0005 * sampleRate);

      // Kick: a sine that drops in pitch, with a short burst of noise on top.
      let kick = 0;
      if (s.kAmp > 0) {
        const freq = params.kickTune * (1 + 6 * params.kickPunch * s.kSweep);
        s.kPhase = (s.kPhase + freq / sampleRate) % 1;
        const body = Math.sin(2 * Math.PI * s.kPhase) * s.kAmp;
        const click = noise * s.kClick * params.kickClick * 0.6;
        kick = (body + click) * Math.min(1, s.kTime * rise) * s.kVel * params.kickLevel;
        s.kTime += 1;
        s.kAmp *= Math.exp(-6.9 / (params.kickDecay * sampleRate));
        s.kSweep *= Math.exp(-1 / (0.025 * sampleRate));
        s.kClick *= Math.exp(-1 / (0.002 * sampleRate));
        if (s.kAmp < 0.0001) s.kAmp = 0;
      }
      kick += s.kTail;
      s.kTail *= fade;
      s.kLast = kick;

      // Snare: two drum-head tones, and high-passed noise for the wires.
      let snare = 0;
      if (s.sNoise > 0) {
        s.sPhase1 = (s.sPhase1 + params.snareTune / sampleRate) % 1;
        s.sPhase2 = (s.sPhase2 + (params.snareTune * 1.78) / sampleRate) % 1;
        const head = (Math.sin(2 * Math.PI * s.sPhase1) * 0.7 + Math.sin(2 * Math.PI * s.sPhase2) * 0.3) * s.sBody;
        const g = Math.tan((Math.PI * Math.min(params.snareTone, 0.45 * sampleRate)) / sampleRate);
        const high = (noise - (1.2 + g) * s.sBand - s.sLow) / (1 + 1.2 * g + g * g);
        const band = g * high + s.sBand;
        const low = g * band + s.sLow;
        s.sBand = g * high + band;
        s.sLow = g * band + low;
        const wires = high * s.sNoise * 0.8;
        snare = (head * (1 - 0.6 * params.snareSnap) + wires * params.snareSnap) * Math.min(1, s.sTime * rise) * s.sVel * params.snareLevel;
        s.sTime += 1;
        s.sBody *= Math.exp(-6.9 / (0.6 * params.snareDecay * sampleRate));
        s.sNoise *= Math.exp(-6.9 / (params.snareDecay * sampleRate));
        if (s.sNoise < 0.0001) s.sNoise = 0;
      }
      snare += s.sTail;
      s.sTail *= fade;
      s.sLast = snare;

      // Closed hat: six square waves out of tune with each other, and noise, high-passed.
      let hat = 0;
      if (s.hAmp > 0) {
        let metal = 0;
        for (let i = 0; i < 6; i++) {
          const freq = i === 0 ? 205.3 : i === 1 ? 304.4 : i === 2 ? 369.6 : i === 3 ? 522.7 : i === 4 ? 540 : 800;
          s.hPhases[i] = (s.hPhases[i] + (freq * 1.7) / sampleRate) % 1;
          metal += s.hPhases[i] < 0.5 ? 1 : -1;
        }
        const source = (metal / 3) * params.hatMetal + noise * (1 - params.hatMetal);
        const g = Math.tan((Math.PI * Math.min(params.hatTone, 0.45 * sampleRate)) / sampleRate);
        const high = (source - (1 + g) * s.hBand - s.hLow) / (1 + g + g * g);
        const band = g * high + s.hBand;
        const low = g * band + s.hLow;
        s.hBand = g * high + band;
        s.hLow = g * band + low;
        hat = high * s.hAmp * Math.min(1, s.hTime * rise) * s.hVel * params.hatLevel;
        s.hTime += 1;
        s.hAmp *= Math.exp(-6.9 / (params.hatDecay * sampleRate));
        if (s.hAmp < 0.0001) s.hAmp = 0;
      }
      hat += s.hTail;
      s.hTail *= fade;
      s.hLast = hat;

      outputs.out = kick + snare + hat;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.drumkit",
  name: "Drum Kit",
  description: "Synthesized kick (key 36), snare (38) and closed hi-hat (42).",
  version: "1.0.0",
  voices: 8,
  modules: { drums: Drums, mix: VoiceMix },
  settings: { mix: { level: 0.55, spread: 0 } },
  cables: ({ keys, drums, mix, out }) => [
    [keys.pitch, drums.pitch],
    [keys.trig, drums.trig],
    [keys.velocity, drums.velocity],
    [drums.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    kickTune: "drums.kickTune",
    kickDecay: "drums.kickDecay",
    kickPunch: "drums.kickPunch",
    kickClick: "drums.kickClick",
    kickLevel: "drums.kickLevel",
    snareTune: "drums.snareTune",
    snareDecay: "drums.snareDecay",
    snareSnap: "drums.snareSnap",
    snareTone: "drums.snareTone",
    snareLevel: "drums.snareLevel",
    hatDecay: "drums.hatDecay",
    hatTone: "drums.hatTone",
    hatMetal: "drums.hatMetal",
    hatLevel: "drums.hatLevel",
    volume: { param: "mix.level", label: "Volume" },
  },
});
