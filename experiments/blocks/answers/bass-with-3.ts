import { defineModule, dsp, jack, param, VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";

// Played from E0 (20.6 Hz) to E3 (165 Hz). The bottom of that range is below most speakers,
// so the drive and the saw put harmonics above the sine for the ear to find the note by.
const Bass = defineModule({
  type: "bass-voice",
  title: "Bass voice",
  params: {
    bite: param.number({ label: "Bite", default: 0.65, min: 0, max: 1 }),
    snap: param.number({ label: "Bite length", default: 0.07, min: 0.015, max: 0.4, unit: "s", scale: "log" }),
    tone: param.number({ label: "Tone", default: 240, min: 60, max: 2000, unit: "Hz", scale: "log" }),
    body: param.number({ label: "Body", default: 0.6, min: 0, max: 1 }),
    drive: param.number({ label: "Drive", default: 0.3, min: 0, max: 1 }),
    decay: param.number({ label: "Decay", default: 0.8, min: 0.05, max: 6, unit: "s", scale: "log" }),
    sustain: param.number({ label: "Sustain", default: 0.7, min: 0, max: 1 }),
    release: param.number({ label: "Release", default: 0.12, min: 0.02, max: 2, unit: "s", scale: "log" }),
    touch: param.number({ label: "Velocity", default: 0.6, min: 0, max: 1 }),
    level: param.number({ label: "Level", default: 0.7, min: 0, max: 1, smoothing: 0.02 }),
  },
  jacks: {
    pitch: jack.controlIn({ voices: true }),
    gate: jack.controlIn({ voices: true }),
    trig: jack.controlIn({ voices: true }),
    velocity: jack.controlIn({ voices: true }),
    mod: jack.controlIn(),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({
      phase: 0,
      amp: 0,
      attacking: 0,
      hit: 0,
      edge: 0,
      vel: 0,
      lastTrig: 0,
      a1: 0,
      a2: 0,
      b1: 0,
      b2: 0,
      dcIn: 0,
      dcOut: 0,
      knock: 0,
      tap: 0,
      k1: 0,
      k2: 0,
    }),
    sample(io) {
      const s = io.state;
      const p = io.params;
      const sr = io.sampleRate;
      const gate = io.inputs.gate > 0.5;
      const trig = io.inputs.trig > 0.5 ? 1 : 0;

      if (trig === 1 && s.lastTrig === 0) {
        // From silence every note starts at the same point of the wave, so every attack sounds alike.
        if (s.amp < 0.001) {
          s.phase = 0;
          s.a1 = 0;
          s.a2 = 0;
          s.b1 = 0;
          s.b2 = 0;
          s.dcIn = 0;
          s.dcOut = 0;
        }
        s.attacking = 1;
        s.hit = 1;
        s.knock = 1;
        s.k1 = 0;
        s.k2 = 0;
        s.vel = io.inputs.velocity;
      }
      s.lastTrig = trig;

      // Amplitude: 3 ms up, down to the sustain level, then the release.
      if (!gate) {
        s.attacking = 0;
        s.amp *= Math.exp(-4.6 / (p.release * sr));
      } else if (s.attacking === 1) {
        s.amp += 1 / (0.003 * sr);
        if (s.amp >= 1) {
          s.amp = 1;
          s.attacking = 0;
        }
      } else {
        s.amp += (p.sustain - s.amp) * (1 - Math.exp(-4.6 / (p.decay * sr)));
      }
      if (s.amp < 0.000001) s.amp = 0;

      // The bite: a burst that falls away. "edge" follows it with a short rise so it does not tick.
      s.hit *= Math.exp(-4.6 / (p.snap * sr));
      if (s.hit < 0.000001) s.hit = 0;
      s.edge += (s.hit - s.edge) * (1 - Math.exp(-1 / (0.0006 * sr)));

      // The knock: a few milliseconds of clank at the very start. The lowest notes need it, because one
      // cycle of E0 lasts 48 ms and its saw has no edge in that time for the filter to open on.
      s.knock *= Math.exp(-4.6 / (0.03 * sr));
      if (s.knock < 0.000001) s.knock = 0;
      s.tap += (s.knock - s.tap) * (1 - Math.exp(-1 / (0.0005 * sr)));

      const hz = 261.6256 * Math.pow(2, io.inputs.pitch);
      const step = Math.min(hz / sr, 0.25);
      s.phase += step;
      if (s.phase >= 1) s.phase -= 1;

      // A falling saw, smoothed at its jump. Its fundamental is in phase with the sine.
      let saw = 1 - 2 * s.phase;
      if (s.phase < step) {
        const t = s.phase / step;
        saw += t + t - t * t - 1;
      } else if (s.phase > 1 - step) {
        const t = (s.phase - 1) / step;
        saw += t * t + t + t + 1;
      }
      const sine = Math.sin(6.283185307179586 * s.phase);

      // Two low-pass stages. The cutoff follows the note, opens with the bite and with the mod wheel.
      const strength = 1 - p.touch * (1 - s.vel);
      const bite = p.bite * strength;
      const open = 6 * bite * s.edge + 3 * io.inputs.mod;
      const cutoff = Math.min((p.tone + 1.5 * hz) * Math.pow(2, open), 0.4 * sr);
      const g = Math.tan((3.141592653589793 * cutoff) / sr);

      // First stage resonant, for the bite's snarl.
      const k1 = 1.4 - 1.1 * bite;
      const d1 = 1 / (1 + g * (g + k1));
      const v1 = d1 * (s.a1 + g * (saw - s.a2));
      const low1 = s.a2 + g * v1;
      s.a1 = 2 * v1 - s.a1;
      s.a2 = 2 * low1 - s.a2;

      const k2 = 1.6;
      const d2 = 1 / (1 + g * (g + k2));
      const w1 = d2 * (s.b1 + g * (low1 - s.b2));
      const low2 = s.b2 + g * w1;
      s.b1 = 2 * w1 - s.b1;
      s.b2 = 2 * low2 - s.b2;

      // Sine for depth, filtered saw for body, and during the bite a brighter copy of the saw on top.
      const snarl = bite * s.edge;
      const mix = 0.7 * sine + 1.3 * p.body * low2 + 1.2 * snarl * low1;
      s.k1 += (620 + 4 * hz) / sr;
      if (s.k1 >= 1) s.k1 -= 1;
      s.k2 += (1010 + 4 * hz) / sr;
      if (s.k2 >= 1) s.k2 -= 1;
      const knock = bite * s.tap * Math.sin(6.283185307179586 * s.k1 + 2 * Math.sin(6.283185307179586 * s.k2));

      // A soft clipper, off centre so that it makes even harmonics too, working harder during the bite.
      const push = 0.9 + 3 * p.drive + 1.5 * snarl;
      const lean = 0.35;
      const shaped = (Math.tanh(push * mix + lean) - Math.tanh(lean)) / Math.tanh(0.6 * push + 0.4);

      // Takes out the offset the leaning clipper leaves.
      // The knock goes in after the clipper, which would otherwise flatten it.
      const out = shaped + 0.45 * knock;
      s.dcOut = out - s.dcIn + (1 - 37.7 / sr) * s.dcOut;
      s.dcIn = out;

      io.outputs.out = s.dcOut * s.amp * strength * p.level * 0.55;
    },
  }),
});

export default definePlugin({
  kind: "instrument",
  id: "com.example.roundbite",
  name: "Roundbite Bass",
  description: "A deep, round one-note-at-a-time bass with a bite on each note",
  voices: 1,
  modules: { bass: Bass, mix: VoiceMix },
  cables: ({ keys, bass, mix, out }) => [
    [keys.pitch, bass.pitch],
    [keys.bend, bass.pitch],
    [keys.gate, bass.gate],
    [keys.trig, bass.trig],
    [keys.velocity, bass.velocity],
    [keys.mod, bass.mod],
    [bass.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: {
    bite: "bass.bite",
    snap: "bass.snap",
    tone: "bass.tone",
    body: "bass.body",
    drive: "bass.drive",
    decay: "bass.decay",
    sustain: "bass.sustain",
    release: "bass.release",
    velocity: "bass.touch",
    glide: { param: "keys.glide", label: "Glide" },
    bendRange: { param: "keys.bend", label: "Bend range" },
    level: "bass.level",
  },
});
