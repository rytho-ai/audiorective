import type { Syllable } from "../plan.js";
import type { Lexicon } from "./mandarin.js";

/** One sung note's syllable as a front end reads it. */
export interface LyricSyllable extends Syllable {
  /** what is written on the note; "~" holds the vowel before */
  text: string;
  wordEnd: boolean;
  phraseEnd: boolean;
}
export interface LyricData {
  dictionary?: Map<string, string>;
  lexicon?: Lexicon;
}
export interface Report {
  /** letters, digits and spoken signs (& % @ $) nothing sang */
  unread?: { index: number; char: string }[];
}
export function readLyrics(text: string, data?: LyricData, report?: Report): LyricSyllable[];
export function needs(text: string): ("lexicon" | "dictionary")[];
export function loadData(text: string, base?: string, read?: (url: string) => Promise<string>): Promise<LyricData>;
