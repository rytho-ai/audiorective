/**
 * Marks the app defines itself, outside `score/`, through the same socket as the built-in ones.
 * A chord symbol sits above a note. It has no sound and no drawing of its own: the default text rendering
 * shows it and `score.read` lists it.
 */
import { builtinRegistry } from "./score/builtin";
import { defineMark, type MarkRegistry } from "./score/marks";

export const CHORD_MARK = "app.chord";

export const chordMark = defineMark<{ symbol: string }>({
  id: CHORD_MARK,
  attachTo: "note",
  data: {
    type: "object",
    properties: { symbol: { type: "string", maxLength: 12, description: "A chord symbol such as C, Am7 or F#dim." } },
    required: ["symbol"],
  },
  describe: (d) => `chord ${d.symbol}`,
});

/** The marks this app's songs may use: the built-in ones and the chord symbol. */
export const appRegistry = (): MarkRegistry => builtinRegistry().with(chordMark);
