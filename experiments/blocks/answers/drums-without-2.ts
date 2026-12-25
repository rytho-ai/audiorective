import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

// Notes are handed to whichever voice is free, so the voices only notice hits.
// Each drum is one mono module of its own: a hit on one never cuts another's tail.

/** Per voice: turns a new note into a one-sample pulse, as high as the velocity, on the jack of its drum. */
const Hits = defineModule({
  type: "hits",
  title: "Hits",
  params: {},
  jacks: {
    pitch: jack.audioIn({ voices: true }),
    trig: jack.audioIn({ voices: true }),
    velocity: jack.audioIn({ voices: true }),
    kick: jack.audioOut({ voices: true }),
    snare: jack.audioOut({ voices: true }),
    hat: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({ high: 0, note: -1 }),
    sample({ inputs, outputs, state: s }) {
      const note = Math.round(inputs.pitch * 12 + 60);
      const high = inputs.trig > 0.5 ? 1 : 0;
      // the trigger can still be high when a voice is taken again, so a new note counts too
      const hit = high === 1 && (s.high === 0 || note !== s.note) ? inputs.velocity : 0;
      s.high = high;
      s.note = note;
      outputs.kick = note === 36 ? hit : 0;
      outputs.snare = note === 38 ? hit : 0;
      outputs.hat = note === 42 ? hit : 0;
    },
  }),
});

/** A sine that falls in pitch, with a short click on top. */
const Kick = defineModule({
  type: "kick",
  title: "Kick",
  params: {
    level: param.number({ label: "Kick level", default: 0.55, min: 0, max: 1 }),
    tune: param.number({ label: "Kick tune", default: 50, min: 30, max: 100, unit: "Hz", scale: "log" }),
    decay: param.number({ label: "Kick decay", default: 0.45, min: 0.08, max: 1.5, unit: "s", scale: "log" }),
    punch: param.number({ label: "Kick punch", default: 0.5, min: 0, max: 1 }),
    click: param.number({ label: "Kick click", default: 0.25, min: 0, max: 1 }),
  },
  jacks: { hit: jack.audioIn({}), out: jack.audioOut({}) },
  dsp: dsp({
    state: () => ({ on: 0, t: 0, amp: 0, phase: 0, velocity: 0, last: 0, tail: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (inputs.hit > 0) {
        s.on = 1;
        s.t = 0;
        s.amp = 1;
        s.phase = 0;
        s.velocity = Math.min(1, inputs.hit);
        s.tail = s.last; // what was sounding fades out over a few ms instead of clicking
      }
      let y = 0;
      if (s.on === 1) {
        const sweep = 1 + 6 * params.punch * Math.exp(-s.t / 0.025) + 0.6 * Math.exp(-s.t / 0.09);
        s.phase = (s.phase + (params.tune * sweep) / sampleRate) % 1;
        const body = Math.sin(2 * Math.PI * s.phase) * s.amp;
        const click = params.click * Math.sin(2 * Math.PI * 1800 * s.t) * Math.exp(-s.t / 0.002);
        y = (body + click) * s.velocity * Math.sqrt(s.velocity);
        s.amp *= Math.exp(-6.9 / (params.decay * sampleRate));
        s.t += 1 / sampleRate;
        if (s.amp < 0.0001) s.on = 0;
      }
      s.tail *= Math.exp(-1 / (0.0015 * sampleRate));
      s.last = y + s.tail;
      outputs.out = s.last * params.level;
    },
  }),
});

/** Two tones for the drum head, filtered noise for the wires. */
const Snare = defineModule({
  type: "snare",
  title: "Snare",
  params: {
    level: param.number({ label: "Snare level", default: 0.42, min: 0, max: 1 }),
    tune: param.number({ label: "Snare tune", default: 185, min: 120, max: 320, unit: "Hz", scale: "log" }),
    decay: param.number({ label: "Snare decay", default: 0.22, min: 0.05, max: 0.8, unit: "s", scale: "log" }),
    snappy: param.number({ label: "Snare snappy", default: 0.6, min: 0, max: 1 }),
    tone: param.number({ label: "Snare tone", default: 4500, min: 1500, max: 9000, unit: "Hz", scale: "log" }),
  },
  jacks: { hit: jack.audioIn({}), out: jack.audioOut({}) },
  dsp: dsp({
    state: () => ({ on: 0, t: 0, body: 0, wires: 0, low: 0, high: 0, seed: 22222, ic1: 0, ic2: 0, velocity: 0, last: 0, tail: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (inputs.hit > 0) {
        s.on = 1;
        s.t = 0;
        s.body = 1;
        s.wires = 1;
        s.low = 0;
        s.high = 0;
        s.velocity = Math.min(1, inputs.hit);
        s.tail = s.last;
      }
      s.seed = (s.seed * 16807) % 2147483647;
      const noise = s.seed / 1073741823.5 - 1;
      // a band-pass on the noise, run all the time so it is settled when a hit comes
      const g = Math.tan((Math.PI * Math.min(params.tone, sampleRate * 0.45)) / sampleRate);
      const k = 1.1;
      const v1 = (s.ic1 + g * (noise - s.ic2)) / (1 + g * (g + k));
      const v2 = s.ic2 + g * v1;
      s.ic1 = 2 * v1 - s.ic1;
      s.ic2 = 2 * v2 - s.ic2;
      let y = 0;
      if (s.on === 1) {
        const bend = 1 + 0.5 * Math.exp(-s.t / 0.012);
        s.low = (s.low + (params.tune * bend) / sampleRate) % 1;
        s.high = (s.high + (params.tune * 1.78 * bend) / sampleRate) % 1;
        const tone = (Math.sin(2 * Math.PI * s.low) + 0.5 * Math.sin(2 * Math.PI * s.high)) * 0.7 * s.body;
        const wires = v1 * 1.6 * s.wires;
        y = (tone * (1 - 0.7 * params.snappy) + wires * params.snappy) * s.velocity * Math.sqrt(s.velocity);
        s.body *= Math.exp(-6.9 / (params.decay * 0.6 * sampleRate));
        s.wires *= Math.exp(-6.9 / (params.decay * sampleRate));
        s.t += 1 / sampleRate;
        if (s.wires < 0.0001) s.on = 0;
      }
      s.tail *= Math.exp(-1 / (0.0015 * sampleRate));
      s.last = y + s.tail;
      outputs.out = s.last * params.level;
    },
  }),
});

/** Six square waves at unrelated pitches, high-passed: the metallic sound of the classic drum machines. */
const Hat = defineModule({
  type: "hat",
  title: "Closed hat",
  params: {
    level: param.number({ label: "Hat level", default: 0.3, min: 0, max: 1 }),
    decay: param.number({ label: "Hat decay", default: 0.07, min: 0.02, max: 0.4, unit: "s", scale: "log" }),
    tone: param.number({ label: "Hat tone", default: 7500, min: 3000, max: 12000, unit: "Hz", scale: "log" }),
    metal: param.number({ label: "Hat metal", default: 0.7, min: 0, max: 1 }),
  },
  jacks: { hit: jack.audioIn({}), out: jack.audioOut({}) },
  dsp: dsp({
    state: () => ({ amp: 0, a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, seed: 12345, ic1: 0, ic2: 0, velocity: 0, last: 0, tail: 0 }),
    sample({ inputs, outputs, params, state: s, sampleRate }) {
      if (inputs.hit > 0) {
        s.amp = 1;
        s.velocity = Math.min(1, inputs.hit);
        s.tail = s.last;
      }
      s.a = (s.a + 205.3 / sampleRate) % 1;
      s.b = (s.b + 304.4 / sampleRate) % 1;
      s.c = (s.c + 369.6 / sampleRate) % 1;
      s.d = (s.d + 522.7 / sampleRate) % 1;
      s.e = (s.e + 540 / sampleRate) % 1;
      s.f = (s.f + 800 / sampleRate) % 1;
      const squares =
        ((s.a < 0.5 ? 1 : -1) + (s.b < 0.5 ? 1 : -1) + (s.c < 0.5 ? 1 : -1) + (s.d < 0.5 ? 1 : -1) + (s.e < 0.5 ? 1 : -1) + (s.f < 0.5 ? 1 : -1)) / 3;
      s.seed = (s.seed * 16807) % 2147483647;
      const noise = s.seed / 1073741823.5 - 1;
      const x = squares * params.metal + noise * (1 - params.metal);
      // high-pass
      const g = Math.tan((Math.PI * Math.min(params.tone, sampleRate * 0.45)) / sampleRate);
      const k = 1.1;
      const v1 = (s.ic1 + g * (x - s.ic2)) / (1 + g * (g + k));
      const v2 = s.ic2 + g * v1;
      s.ic1 = 2 * v1 - s.ic1;
      s.ic2 = 2 * v2 - s.ic2;
      const y = (x - k * v1 - v2) * s.amp * s.velocity * Math.sqrt(s.velocity);
      s.amp *= Math.exp(-6.9 / (params.decay * sampleRate));
      if (s.amp < 0.0001) s.amp = 0;
      s.tail *= Math.exp(-1 / (0.0015 * sampleRate));
      s.last = y + s.tail;
      outputs.out = s.last * params.level;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.drumkit",
  name: "Drum Kit",
  description: "Synthesized kick (key 36), snare (38) and closed hi-hat (42).",
  voices: 16,
  modules: { hits: Hits, kicks: VoiceMix, snares: VoiceMix, hats: VoiceMix, kick: Kick, snare: Snare, hat: Hat },
  cables: ({ keys, hits, kicks, snares, hats, kick, snare, hat, out }) => [
    [keys.pitch, hits.pitch],
    [keys.trig, hits.trig],
    [keys.velocity, hits.velocity],
    [hits.kick, kicks.in],
    [hits.snare, snares.in],
    [hits.hat, hats.in],
    [kicks.left, kick.hit],
    [snares.left, snare.hit],
    [hats.left, hat.hit],
    [kick.out, out.left],
    [kick.out, out.right],
    [snare.out, out.left],
    [snare.out, out.right],
    [hat.out, out.left],
    [hat.out, out.right],
  ],
  params: {
    kickLevel: "kick.level",
    kickTune: "kick.tune",
    kickDecay: "kick.decay",
    kickPunch: "kick.punch",
    kickClick: "kick.click",
    snareLevel: "snare.level",
    snareTune: "snare.tune",
    snareDecay: "snare.decay",
    snareSnappy: "snare.snappy",
    snareTone: "snare.tone",
    hatLevel: "hat.level",
    hatDecay: "hat.decay",
    hatTone: "hat.tone",
    hatMetal: "hat.metal",
  },
});
