export const OPEN: readonly number[];
export const FRETS: number;
export const GHOST: number;
export const LEVEL: number;
export function mtof(midi: number): number;
export function nextFinger(last: { finger: 0 | 1; string: number } | null, string: number, gap: number): 0 | 1;
export class BassStrings {
  constructor(sampleRate: number);
  readonly s: readonly { active: boolean; hold: boolean; midi: number; f: number; finger: number; ghost: boolean }[];
  readonly sounding: number;
  setTone(tone: number): void;
  setBlend(blend: number): void;
  control(string: number, gate: number, midi: number, velocity: number, short?: boolean): void;
  pluck(string: number, midi: number, velocity: number, short?: boolean): void;
  legato(string: number, midi: number): void;
  release(string: number): void;
  sample(): number;
}
