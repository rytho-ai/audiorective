import type { Body, Gesture, VoicePlan } from "./singer.js";

/** A sound in IPA, with what its front end says about it (lyrics/). */
export type Sound = string | { ipa: string; dur?: number; aspirated?: boolean; vot?: number; palatalized?: boolean; stress?: number };

export interface Syllable {
  onset?: Sound[];
  nucleus: Sound;
  coda?: Sound[];
  /** the vowel before, held on: no onset of its own */
  melisma?: boolean;
  wordEnd?: boolean;
  /** a breath follows */
  phraseEnd?: boolean;
  nasalLead?: number;
  closing?: number;
  voiceLag?: number;
  onsetShare?: number;
  offglideShare?: number;
  text?: string;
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

export const CONSONANTS: Record<string, { manner: string; dur: number }>;
export function isVowel(ipa: string): boolean;
export function isRising(ipa: string): boolean;
export function onglide(ipa: string): string | null;
export function offglide(ipa: string): string | null;
export function heldVowel(ipa: string): string;
export function planSong(notes: Note[], options: { bpm: number; body?: Body; t0?: number; vibrato?: number }): SongPlan;
export function phrasePlan(plan: SongPlan, i: number): PhrasePlan;
