export type Body = "man" | "woman";
export type Vowel = "a" | "e" | "i" | "o" | "u" | "ɑ" | "ɛ" | "ɔ" | "ə";

export interface Gesture {
  t0: number;
  t1: number;
  rampIn: number;
  rampOut: number;
  strength: number;
  speed?: number;
  hold?: number;
  tag?: number;
  label?: string;
  /** [key index, value, key index, value, ...], see KEYS */
  to: number[];
}

export interface VoicePlan {
  gestures: Gesture[];
  f0: number;
  pressure?: number;
  tension?: number;
  /** subtracted from every gesture time */
  origin?: number;
}

export const KEYS: string[];
export const K: Record<string, number>;
export const BODIES: Record<Body, { scale: number; pharynx: number }>;
export const LIVE_VOWELS: Record<Body, Record<Vowel, (number | null)[]>>;
export function midiToHz(midi: number): number;
export function packPlan(plan: VoicePlan, length: number): Float32Array;
export function unpackPlan(read: (i: number) => number): VoicePlan;

export class Singer {
  constructor(sampleRate: number, body?: Body);
  /** true while there is nothing to compute */
  idle: boolean;
  /** seconds since setScore, or since the voice was built */
  clock: number;
  live: { vowel: Vowel; vibrato: number };
  setScore(plan: VoicePlan): void;
  noteOn(note: { midi: number; velocity?: number; vowel?: Vowel }): void;
  noteOff(): void;
  vowel(name: Vowel): void;
  process(out: Float32Array, from: number, to: number): void;
}
