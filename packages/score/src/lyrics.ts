/**
 * Lyrics as a note mark, and the rules of typing them in. Pure: no DOM, no Project.
 *
 * A note's `lyric` mark holds its syllables by verse: `lines[0]` is verse 1, and `null` leaves a verse empty on that note.
 * A syllable says whether it is a whole word (`single`) or where it sits in a longer one (`begin`, `middle`, `end`);
 * the drawing puts a hyphen after `begin` and `middle`. Lyrics have no sound.
 *
 * Typing follows MuseScore: Space ends a syllable and moves to the next note, `-` ends it and says the word goes on,
 * Enter and the down arrow move to the next verse on the same note, the up arrow to the previous one. `lyricStep` is
 * the whole decision for one key, so a test can drive the entry without a page.
 */
import { defineMark, type MarkDefinition } from "./marks";

export type Syllabic = "single" | "begin" | "middle" | "end";
export type LyricLine = Readonly<{ text: string; syllabic?: Syllabic }> | null;
export type LyricData = Readonly<{ lines: readonly LyricLine[] }>;

/** The ID of the built-in note mark that holds a note's lyric verses. */
export const LYRIC_MARK = "lyric";
const SYLLABIC: readonly Syllabic[] = ["single", "begin", "middle", "end"];
/** Verses a note can carry. */
export const MAX_VERSES = 8;
/** Longest syllable. */
export const MAX_SYLLABLE = 40;

/** Why `data` is not a lyric, or null. */
export function checkLyric(data: LyricData): string | null {
  const { lines } = data;
  if (!Array.isArray(lines)) return '"lines" must be an array';
  if (lines.length > MAX_VERSES) return `at most ${MAX_VERSES} verses`;
  for (const [i, line] of lines.entries()) {
    if (line === null) continue;
    if (typeof line !== "object" || typeof line.text !== "string") return `verse ${i + 1} must be null or { text, syllabic? }`;
    if (!line.text.trim() || line.text.length > MAX_SYLLABLE) return `verse ${i + 1}: the text must be 1 to ${MAX_SYLLABLE} characters`;
    if (line.syllabic !== undefined && !SYLLABIC.includes(line.syllabic)) return `verse ${i + 1}: "syllabic" must be one of ${SYLLABIC.join(", ")}`;
    for (const key of Object.keys(line)) if (key !== "text" && key !== "syllabic") return `verse ${i + 1}: unknown property "${key}"`;
  }
  return null;
}

/** A syllable as it is written: `glo-` for the start or middle of a word. */
export const syllableText = (line: NonNullable<LyricLine>): string =>
  line.text + (line.syllabic === "begin" || line.syllabic === "middle" ? "-" : "");

export const lyricMark: MarkDefinition<LyricData> = defineMark<LyricData>({
  id: LYRIC_MARK,
  attachTo: "note",
  data: {
    type: "object",
    properties: { lines: { type: "array", description: "Syllables by verse, verse 1 first: { text, syllabic? } or null for none." } },
    required: ["lines"],
  },
  check: checkLyric,
  describe: (d) => {
    const shown = d.lines.flatMap((line, i) => (line ? [`${i + 1} "${syllableText(line)}"`] : []));
    return shown.length ? `lyric ${shown.join(" ")}` : "lyric";
  },
});

/** The verse of a note's lyric, or null. */
export const lineOf = (data: LyricData | undefined, verse: number): LyricLine => data?.lines[verse] ?? null;

/** The lyric with `line` set (or cleared, with null) in `verse`. Null when no verse is left, so the mark can go. */
export function withLine(data: LyricData | null | undefined, verse: number, line: LyricLine): LyricData | null {
  if (!Number.isInteger(verse) || verse < 0 || verse >= MAX_VERSES) throw new RangeError(`Verse ${verse + 1} is outside 1 to ${MAX_VERSES}.`);
  const lines: LyricLine[] = [...(data?.lines ?? [])];
  while (lines.length <= verse) lines.push(null);
  lines[verse] = line;
  while (lines.length && lines[lines.length - 1] === null) lines.pop();
  return lines.length ? { lines } : null;
}

/** How many verses a lyric shows: the position of its last syllable. */
export const verseCount = (data: LyricData | undefined): number => data?.lines.length ?? 0;

/**
 * The syllabic a syllable gets from the key that ended it and the syllable before it. After a word that is still open
 * (`begin` or `middle`) the next syllable continues it: `middle` when the hyphen goes on, `end` when it stops.
 */
export function syllabicFor(previous: Syllabic | undefined, hyphen: boolean): Syllabic {
  const open = previous === "begin" || previous === "middle";
  return open ? (hyphen ? "middle" : "end") : hyphen ? "begin" : "single";
}

/** Split a line of lyrics into syllables: words by spaces, syllables by hyphens (`"Morn-ing light"` gives Morn begin, ing end, light single). */
export function syllablesOf(text: string): { text: string; syllabic: Syllabic }[] {
  const out: { text: string; syllabic: Syllabic }[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const parts = word.split("-").filter(Boolean);
    parts.forEach((part, i) =>
      out.push({ text: part, syllabic: parts.length === 1 ? "single" : i === 0 ? "begin" : i === parts.length - 1 ? "end" : "middle" }),
    );
  }
  return out;
}

// ---------------------------------------------------------------- where syllables go

type Placed = Readonly<{ id: string; pitch: number; start: number }>;

/**
 * The notes of a part that can take a syllable, in time order: one per start, the highest note of a chord. A rest has no
 * note, so it is skipped; a note tied across a bar is one note, so its continuation takes no syllable.
 * `targetOf` maps every note ID to the note that carries its lyric.
 */
export function lyricTargets(notes: readonly Placed[]): { order: string[]; targetOf: Map<string, string> } {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  const order: string[] = [];
  const targetOf = new Map<string, string>();
  let at = Number.NaN;
  let head = "";
  for (const note of sorted) {
    if (Number.isNaN(at) || Math.abs(note.start - at) > 1e-9) {
      at = note.start;
      head = note.id;
      order.push(note.id);
    }
    targetOf.set(note.id, head);
  }
  return { order, targetOf };
}

// ---------------------------------------------------------------- one key of the entry

export type LyricKey = "space" | "hyphen" | "enter" | "down" | "up" | "left" | "right" | "escape";
export type LyricCursor = Readonly<{ noteId: string; verse: number }>;
export type LyricStep = Readonly<{
  /** The syllable to store: `undefined` leaves the note as it is. A null line clears the verse. */
  write?: Readonly<{ noteId: string; verse: number; line: LyricLine }>;
  /** Where the entry goes next; null ends it. */
  next: LyricCursor | null;
}>;

/**
 * What one key does while a syllable is being typed: the syllable to store and where the cursor goes.
 *
 * - Space ends the syllable (a whole word, or the end of one that was open) and moves to the next note; `-` ends it with
 *   the word going on. Both always set the syllabic from the key; the text is trimmed, and empty text clears the verse.
 * - Enter and down store what is typed and go to the next verse on the same note, up to the previous verse (not before
 *   verse 1); left and right store it and go to the previous or next note, Escape stores it and ends the entry. When the
 *   text is the same as before these keep the syllabic that was there; otherwise it is `single` or `end` as for Space.
 * - Space, `-` and right at the last note end the entry. A `-` with no text does nothing.
 *
 * `order` is `lyricTargets(...).order`; `lyric(noteId)` reads a note's stored lyric.
 */
export function lyricStep(
  order: readonly string[],
  lyric: (noteId: string) => LyricData | undefined,
  cursor: LyricCursor,
  text: string,
  key: LyricKey,
): LyricStep {
  const { noteId, verse } = cursor;
  const at = order.indexOf(noteId);
  if (at < 0) return { next: null };
  const word = text.trim();
  const before = lineOf(lyric(noteId), verse);
  const previous = lineOf(lyric(order[at - 1] ?? ""), verse)?.syllabic;
  const hyphen = key === "hyphen";
  if (hyphen && !word) return { next: cursor };

  let write: LyricStep["write"];
  if (!word) write = before ? { noteId, verse, line: null } : undefined;
  else {
    const typed = key === "space" || hyphen;
    const keep = !typed && before?.text === word;
    const line: LyricLine = keep ? before : { text: word, syllabic: syllabicFor(previous, hyphen) };
    const same = before !== null && before.text === line!.text && before.syllabic === line!.syllabic;
    write = same ? undefined : { noteId, verse, line };
  }
  const note = (offset: number) => order[at + offset];
  switch (key) {
    case "space":
    case "hyphen":
    case "right":
      return { ...(write ? { write } : {}), next: note(1) ? { noteId: note(1), verse } : null };
    case "left":
      return { ...(write ? { write } : {}), next: note(-1) ? { noteId: note(-1), verse } : cursor };
    case "enter":
    case "down":
      return { ...(write ? { write } : {}), next: verse + 1 < MAX_VERSES ? { noteId, verse: verse + 1 } : cursor };
    case "up":
      return { ...(write ? { write } : {}), next: verse > 0 ? { noteId, verse: verse - 1 } : cursor };
    case "escape":
      return { ...(write ? { write } : {}), next: null };
  }
}
