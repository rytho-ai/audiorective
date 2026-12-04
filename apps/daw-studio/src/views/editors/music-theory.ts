import { t, type MsgId } from "../../i18n";
/** Scales for the piano roll's Scale picker and Fit to scale. Pitch classes are 0..11 from C. */
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export const SCALES: ReadonlyArray<{ id: string; steps: readonly number[] }> = [
  { id: "major", steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: "minor", steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: "dorian", steps: [0, 2, 3, 5, 7, 9, 10] },
  { id: "phrygian", steps: [0, 1, 3, 5, 7, 8, 10] },
  { id: "lydian", steps: [0, 2, 4, 6, 7, 9, 11] },
  { id: "mixolydian", steps: [0, 2, 4, 5, 7, 9, 10] },
  { id: "harmonic-minor", steps: [0, 2, 3, 5, 7, 8, 11] },
  { id: "pent-major", steps: [0, 2, 4, 7, 9] },
  { id: "pent-minor", steps: [0, 3, 5, 7, 10] },
  { id: "blues", steps: [0, 3, 5, 6, 7, 10] },
  { id: "chromatic", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

/** The scale's name in the current language. */
export const scaleName = (id: string): string => t(`editors.scale.${id}` as MsgId);

/** A snap choice's label in the current language. */
export const snapLabel = (s: { label: string | null }): string => s.label ?? t("editors.snap.off");

export interface ScaleChoice {
  root: number;
  scale: string;
}

export function scaleSteps(choice: ScaleChoice): readonly number[] {
  return (SCALES.find((s) => s.id === choice.scale) ?? SCALES[0]!).steps;
}

export function scaleLabel(choice: ScaleChoice): string {
  const s = SCALES.find((x) => x.id === choice.scale) ?? SCALES[0]!;
  return `${NOTE_NAMES[choice.root]} ${scaleName(s.id)}`;
}

export function inScale(pitch: number, choice: ScaleChoice): boolean {
  const pc = (((pitch - choice.root) % 12) + 12) % 12;
  return scaleSteps(choice).includes(pc);
}

/** The nearest in-scale pitch to `pitch` (a tie goes down), kept within 0..127. */
export function nearestInScale(pitch: number, choice: ScaleChoice): number {
  for (let d = 0; d <= 6; d++) {
    if (pitch - d >= 0 && inScale(pitch - d, choice)) return pitch - d;
    if (pitch + d <= 127 && inScale(pitch + d, choice)) return pitch + d;
  }
  return pitch;
}

export const noteName = (pitch: number): string => `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;

/** Piano-roll snap choices in beats (quarter notes); 0 = off. */
/** label null = off (named lazily, see snapLabel). */
export const PR_SNAPS: ReadonlyArray<{ label: string | null; beats: number }> = [
  { label: "1/4", beats: 1 },
  { label: "1/8", beats: 0.5 },
  { label: "1/16", beats: 0.25 },
  { label: "1/32", beats: 0.125 },
  { label: null, beats: 0 },
];
