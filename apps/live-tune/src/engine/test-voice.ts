// A deterministic, slightly out-of-tune synthesized sung phrase with known pitches (the "test voice" input).
// Pure JS synthesis into an AudioBuffer: no randomness, so every run renders the same samples.
import { midiToHz } from "./pitch-math";

/** [midi, cents off the note]: each note is sung a little sharp or flat. */
const PHRASE: ReadonlyArray<readonly [number, number]> = [
  [60, +30],
  [62, -25],
  [64, +18],
  [65, -35],
  [67, +12],
  [65, -20],
  [64, +28],
  [62, -15],
  [60, +22],
  [67, -30],
  [64, +8],
  [60, -18],
];
const NOTE_SEC = 0.55;
const GAP_SEC = 0.12; // a short rest between notes: unvoiced

export interface TruthNote {
  start: number;
  end: number;
  hz: number;
  midi: number;
  centsOff: number;
}

export interface TestVoice {
  buffer: AudioBuffer;
  duration: number;
  /** The sung notes with their true frequency; the steady part of each is [start + 0.08, end - 0.04]. */
  notes: TruthNote[];
  /** True Hz at a phrase time (seconds, looped), or null in a rest and in the attack/release of a note. */
  truthHz(t: number): number | null;
}

export function renderTestVoice(sampleRate: number): TestVoice {
  const slot = NOTE_SEC + GAP_SEC;
  const duration = PHRASE.length * slot + GAP_SEC;
  const length = Math.round(duration * sampleRate);
  const buffer = new AudioBuffer({ length, sampleRate, numberOfChannels: 1 });
  const data = buffer.getChannelData(0);
  const notes: TruthNote[] = [];
  let phase = 0;
  PHRASE.forEach(([midi, centsOff], i) => {
    const hz = midiToHz(midi + centsOff / 100);
    const start = GAP_SEC + i * slot;
    const end = start + NOTE_SEC;
    notes.push({ start, end, hz, midi, centsOff });
    const a = Math.round(start * sampleRate);
    const b = Math.round(end * sampleRate);
    const harmonics = Math.min(24, Math.floor((sampleRate / 2 - 500) / hz));
    for (let n = a; n < b; n++) {
      const t = (n - a) / sampleRate;
      const env = Math.min(1, t / 0.03) * Math.min(1, (NOTE_SEC - t) / 0.04); // 30 ms attack, 40 ms release
      let s = 0;
      for (let h = 1; h <= harmonics; h++) {
        // a vowel-ish spectrum: 1/h roll-off with a bump around the 3rd-4th harmonic
        s += Math.sin(h * phase) * (1 / h) * (1 + 1.5 * Math.exp(-(((h - 3.5) / 1.5) ** 2)));
      }
      data[n] = 0.28 * env * s;
      phase += (2 * Math.PI * hz) / sampleRate;
    }
    phase = 0; // each note starts at phase 0
  });
  return {
    buffer,
    duration,
    notes,
    truthHz(t) {
      const x = ((t % duration) + duration) % duration;
      for (const n of notes) if (x >= n.start + 0.08 && x <= n.end - 0.04) return n.hz;
      return null;
    },
  };
}
