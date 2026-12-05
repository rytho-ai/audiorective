import type { PCMData } from "@audiorective/core";

/** Frequency of a MIDI note. */
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A chord: its bass note and the notes above it, as MIDI numbers. */
export interface Voicing {
  readonly bass: number;
  readonly notes: readonly number[];
}

/** Root-position triads in a pad register, with the root an octave lower as the bass. */
export const TRIADS = {
  "C:maj": { bass: 36, notes: [48, 52, 55] },
  "A:min": { bass: 45, notes: [57, 60, 64] },
  "F:maj": { bass: 41, notes: [53, 57, 60] },
  "G:maj": { bass: 43, notes: [55, 59, 62] },
} as const satisfies Record<string, Voicing>;

/**
 * Renders chords one after the other, `seconds` each, offline at `sampleRate`: sawtooth pad notes with a lowpass and a plucked bass note on each chord's
 * first beat, so the harmony is the only thing that changes. Deterministic across runs of one browser.
 */
export async function progression(chords: readonly Voicing[], seconds: number, sampleRate = 22050): Promise<PCMData> {
  const total = chords.length * seconds;
  const context = new OfflineAudioContext(1, Math.round(sampleRate * total), sampleRate);
  const master = context.createGain();
  master.gain.value = 0.25;
  master.connect(context.destination);
  chords.forEach((chord, index) => {
    const at = index * seconds;
    const pad = context.createGain();
    pad.gain.setValueAtTime(0, at);
    pad.gain.linearRampToValueAtTime(1, at + 0.03);
    pad.gain.setValueAtTime(1, at + seconds - 0.05);
    pad.gain.linearRampToValueAtTime(0, at + seconds);
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 2400;
    filter.connect(pad).connect(master);
    for (const note of chord.notes) {
      const osc = context.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.value = hz(note);
      osc.connect(filter);
      osc.start(at);
      osc.stop(at + seconds);
    }
    const bass = context.createOscillator();
    bass.type = "triangle";
    bass.frequency.value = hz(chord.bass);
    const bassGain = context.createGain();
    bassGain.gain.setValueAtTime(1.2, at);
    bassGain.gain.exponentialRampToValueAtTime(0.4, at + seconds);
    bass.connect(bassGain).connect(master);
    bass.start(at);
    bass.stop(at + seconds);
  });
  const rendered = await context.startRendering();
  return { sampleRate, channels: [rendered.getChannelData(0)] };
}
