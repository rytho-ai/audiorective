import type { SoundFactory } from "@audiorective/core";

/** MIDI note number to Hz. */
export const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/** Pitch reference of the bass lanes: a step's `pitch` is semitones above this note (A2). */
export const BASS_ROOT = 45;

/** Fast attack, exponential release: the shape every voice here uses. `peak` is reached after `attack`, silence after `decay`. */
function envelope(gain: GainNode, when: number, attack: number, peak: number, decay: number) {
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(peak, when + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
}

/** A resonant lowpassed saw; `hit.pitch` is semitones above `BASS_ROOT`. */
export const sawBass: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context, { type: "sawtooth", frequency: hz(BASS_ROOT + hit.pitch) });
  const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: 700, Q: 4 });
  const out = new GainNode(context, { gain: 0 });
  osc.connect(filter).connect(out);
  envelope(out, hit.when, 0.005, 0.3, 0.25);
  return { output: out, sources: [osc], duration: 0.3 };
};

/** A long sine for the sub clip. */
export const subBass: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context, { type: "sine", frequency: hz(BASS_ROOT + hit.pitch) });
  const out = new GainNode(context, { gain: 0 });
  osc.connect(out);
  envelope(out, hit.when, 0.005, 0.5, 1.8);
  return { output: out, sources: [osc], duration: 1.9 };
};

export type ChordShape = "chord" | "stab" | "pad";

/** One chord of detuned saw pairs through a lowpass; the shape sets its attack, cutoff and length. */
export function chordVoice(notes: readonly number[], shape: ChordShape): SoundFactory {
  const pad = shape === "pad";
  const length = shape === "stab" ? 0.25 : pad ? 4 : 1;
  return (context, hit) => {
    const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: pad ? 1400 : 2600 });
    const out = new GainNode(context, { gain: 0 });
    filter.connect(out);
    envelope(out, hit.when, pad ? 0.4 : 0.01, pad ? 0.07 : 0.08, length);
    const sources = notes.flatMap((note) =>
      [-7, 7].map((detune) => {
        const osc = new OscillatorNode(context, { type: "sawtooth", frequency: hz(note), detune });
        osc.connect(filter);
        return osc;
      }),
    );
    return { output: out, sources, duration: length + 0.1 };
  };
}
