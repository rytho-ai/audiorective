/** Songs written as ordinary words on a melody. The front ends that read them, and their dictionaries, load when the first one is sung. */
import type { LyricSyllable } from "./voice/lyrics/index.js";
import type { Song, Sung } from "./songs";
import type { Body } from "./voice/singer.js";

export interface TypedPart {
  /** One syllable for each sounding note; "~" holds the vowel before. */
  lyrics: string;
  /** MIDI pitch (0 rests) and beats. */
  notes: readonly (readonly [midi: number, beats: number])[];
  /** What the screen shows for a syllable, by its number, where writing and sound differ: the Japanese particle は is sung わ. */
  shown?: Readonly<Record<string, string>>;
}
export interface TypedSong extends Omit<Song, "parts"> {
  typed: Record<Body, TypedPart>;
}

/** Puts the syllables on the sounding notes, with the words as the screen shows them. */
export function onNotes(syllables: readonly LyricSyllable[], notes: TypedPart["notes"], as: TypedPart["shown"] = {}): Sung[] {
  const shown: string[] = [];
  syllables.forEach((s, i) => {
    // a hold shows nothing; a word's last syllable may be one, and then the word ends before it
    if (s.text === "~") {
      const last = shown.findLastIndex(Boolean);
      if (s.wordEnd && last >= 0) shown[last] = shown[last]!.replace(/-$/, "");
      shown.push("");
    } else shown.push((as[i] ?? s.text) + (s.wordEnd ? "" : "-"));
  });
  let k = 0;
  return notes.map(([midi, beats]): Sung => (midi ? [midi, beats, shown[k], syllables[k++]] : [0, beats]));
}

export const isTyped = (song: Song | TypedSong): song is TypedSong => "typed" in song;

/** Reads the words of both singers. */
export async function readTyped({ typed, ...song }: TypedSong, load?: (url: string) => Promise<string>): Promise<Song> {
  const { loadData, readLyrics } = await import("./voice/lyrics/index.js");
  const data = await loadData(typed.man.lyrics + typed.woman.lyrics, undefined, load);
  const sing = ({ lyrics, notes, shown }: TypedPart) => {
    const syllables = readLyrics(lyrics, data), sounding = notes.filter((n) => n[0]).length; // prettier-ignore
    if (syllables.length !== sounding) throw new Error(`${song.id}: ${syllables.length} syllables for ${sounding} notes`);
    return onNotes(syllables, notes, shown);
  };
  return { ...song, parts: { man: sing(typed.man), woman: sing(typed.woman) } };
}
