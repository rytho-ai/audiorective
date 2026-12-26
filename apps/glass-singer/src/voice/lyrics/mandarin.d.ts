export interface Lexicon {
  chars: Map<string, string>;
  phrases: Map<string, string[]>;
  longest: number;
  /** traditional character to simplified, and the phrases by their simplified spelling */
  simplified?: Map<string, string>;
  folded?: Map<string, string[]>;
}
export function parseLexicon(text: string): Lexicon;
export function withTraditional(lexicon: Lexicon, text: string): Lexicon;
