/** Pure mapping from canvas position to a pitch on a scale and a filter cutoff. */

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** A minor pentatonic, as semitones above the root. */
const PENTATONIC = [0, 3, 5, 7, 10];
/** MIDI note of the lowest scale note: A2. */
const ROOT_MIDI = 45;
const OCTAVES = 2;

export interface ScaleNote {
  midi: number;
  freq: number;
  name: string;
}

export const midiToFreq = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** A2 … A4 in A minor pentatonic: 11 notes, the top one closing the second octave. */
export const SCALE: readonly ScaleNote[] = (() => {
  const notes: ScaleNote[] = [];
  for (let o = 0; o < OCTAVES; o++) for (const s of PENTATONIC) notes.push(make(ROOT_MIDI + o * 12 + s));
  notes.push(make(ROOT_MIDI + OCTAVES * 12));
  return notes;
})();

function make(midi: number): ScaleNote {
  return { midi, freq: midiToFreq(midi), name: `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}` };
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Index of the scale note whose column contains normalised x (0..1). */
export function noteIndexAt(nx: number, count: number = SCALE.length): number {
  return Math.min(count - 1, Math.floor(clamp01(nx) * count));
}

/** Normalised x of a note column's centre; used to draw the scale lines. */
export function noteCenter(index: number, count: number = SCALE.length): number {
  return (index + 0.5) / count;
}

export const MIN_CUTOFF = 200;
export const MAX_CUTOFF = 7000;

/** Top of the canvas (ny = 0) is brightest. Exponential so the sweep feels even. */
export function cutoffAt(ny: number): number {
  return MIN_CUTOFF * (MAX_CUTOFF / MIN_CUTOFF) ** (1 - clamp01(ny));
}
