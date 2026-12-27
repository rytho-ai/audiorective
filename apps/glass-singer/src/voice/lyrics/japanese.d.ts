import type { Syllable } from "../plan.js";

/** One word of kana to its sung syllables. */
export function kanaSyllables(word: string): (Syllable & { text: string })[];
