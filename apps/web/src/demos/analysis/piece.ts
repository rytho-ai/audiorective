import { renderOffline } from "@audiorective/core";

/** The built-in piece: sixteen bars of C Am F G at 120 BPM, rendered offline with the Web Audio graph below. No sample, no third-party material. */
export const PIECE = { bpm: 120, bars: 16, chords: ["C", "Am", "F", "G"], seconds: 32 } as const;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
/** Voicings (MIDI) and bass roots of C, Am, F and G. */
const VOICINGS = [
  [60, 64, 67],
  [57, 60, 64],
  [57, 60, 65],
  [55, 59, 62],
];
const BASS = [36, 33, 29, 31];

export function renderPiece(sampleRate = 44100): Promise<AudioBuffer> {
  const beat = 60 / PIECE.bpm;
  return renderOffline({ seconds: PIECE.seconds, channels: 2, sampleRate }, (ctx) => {
    const master = new DynamicsCompressorNode(ctx, { threshold: -10, ratio: 6 });
    const out = new GainNode(ctx, { gain: 0.55 });
    master.connect(out).connect(ctx.destination);

    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    let seed = 7;
    noise.getChannelData(0).forEach((_, i, a) => (a[i] = (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1) * 0.9));

    const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    };
    const tone = (type: OscillatorType, freq: number, t: number, length: number, peak: number, attack: number, dest: AudioNode, detune = 0) => {
      const osc = new OscillatorNode(ctx, { type, frequency: freq, detune });
      const g = new GainNode(ctx);
      env(g, t, peak, attack, length);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + attack + length + 0.05);
    };
    const hit = (t: number, filterType: BiquadFilterType, freq: number, length: number, peak: number) => {
      const src = new AudioBufferSourceNode(ctx, { buffer: noise });
      const f = new BiquadFilterNode(ctx, { type: filterType, frequency: freq });
      const g = new GainNode(ctx);
      env(g, t, peak, 0.001, length);
      src.connect(f).connect(g).connect(master);
      src.start(t);
      src.stop(t + length + 0.05);
    };
    const kick = (t: number) => {
      const osc = new OscillatorNode(ctx, { frequency: 140 });
      const g = new GainNode(ctx);
      osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      env(g, t, 1, 0.002, 0.28);
      osc.connect(g).connect(master);
      osc.start(t);
      osc.stop(t + 0.35);
    };

    for (let bar = 0; bar < PIECE.bars; bar++) {
      const chord = bar % 4;
      const t0 = bar * 4 * beat;
      // pad: three detuned saws per note through a low-pass
      const padFilter = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 1600 });
      const pad = new GainNode(ctx, { gain: 0.5 });
      padFilter.connect(pad).connect(master);
      for (const note of VOICINGS[chord]!) for (const d of [-9, 0, 9]) tone("sawtooth", hz(note), t0, 4 * beat - 0.1, 0.05, 0.08, padFilter, d);
      for (let step = 0; step < 8; step++) {
        const t = t0 + step * beat * 0.5;
        // bass on every eighth: the root, then its octave on the off-beats
        tone("triangle", hz(BASS[chord]! + (step % 2 ? 12 : 0)), t, beat * 0.45, 0.32, 0.005, master);
        // pluck arpeggio of the chord, an octave up
        tone("square", hz(VOICINGS[chord]![step % 3]! + 12), t, beat * 0.25, 0.05, 0.002, master);
        hit(t, "highpass", 7000, step % 2 ? 0.07 : 0.035, step % 2 ? 0.1 : 0.16);
      }
      for (const b of [0, 1, 2, 3]) {
        const t = t0 + b * beat;
        if (b % 2 === 0) kick(t);
        else {
          hit(t, "bandpass", 1800, 0.18, 0.5);
          tone("triangle", 190, t, 0.09, 0.3, 0.001, master);
        }
      }
      kick(t0 + 2.5 * beat);
    }
  });
}
