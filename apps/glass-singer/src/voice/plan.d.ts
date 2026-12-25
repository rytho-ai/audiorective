import type { Body, Gesture, VoicePlan } from "./singer.js";

export interface Syllable {
  onset?: string[];
  nucleus: string;
  coda?: string[];
}

export interface Note {
  /** 0 is a rest */
  midi: number;
  beats: number;
  /** left out: the vowel before is carried on to this note */
  syllable?: Syllable | null;
}

export interface SungNote {
  midi: number;
  beats: number;
  /** the beat the vowel lands on, seconds of song time */
  t: number;
  dur: number;
  /** where its vowel ends */
  vowelEnd: number;
  syllable: Syllable | null;
}

export interface Phrase {
  start: number;
  end: number;
  f0: number;
  gestures: Gesture[];
  /** indices into `notes` */
  from: number;
  to: number;
}

export interface SongPlan {
  bpm: number;
  body: Body;
  t0: number;
  /** seconds up to the end of the last note or rest, t0 included */
  duration: number;
  end: number;
  f0: number;
  pressure: number;
  tension: number;
  notes: SungNote[];
  phrases: Phrase[];
  segments: { ipa: string; t0: number; t1: number; kind: string }[];
  gestures: Gesture[];
}

export interface PhrasePlan extends VoicePlan {
  body: Body;
  /** where the rendered buffer begins, seconds of song time */
  start: number;
  seconds: number;
}

export const CONSONANTS: Record<string, unknown>;
export function isVowel(ipa: string): boolean;
export function planSong(notes: Note[], options: { bpm: number; body?: Body; t0?: number; vibrato?: number }): SongPlan;
export function phrasePlan(plan: SongPlan, i: number): PhrasePlan;
