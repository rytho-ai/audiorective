// state/album.ts: the first 60 seconds of the eleven songs of THE BEST HIPHOP ALBUM (public/album, FLAC cut from the mixdowns), in album
// order. album.json holds what the analysis would find, so a song has its BPM and key and can SYNC as soon as it loads: the songs were made
// on a fixed tempo grid that starts at 0, which gives exact beats; the key is S-KEY's reading of the whole song, the tags and chords are the
// excerpt's.
import type { CachedAnalysis } from "../engine/analysis";
import album from "./album.json";
import type { TrackEntry } from "./tracks";

const seconds = 60;
const id = (file: string) => `album:${file.replace(".flac", "")}`;
const analyses = new Map(
  album.songs.map(({ file, bpm, firstBar, key, tags, chords }) => {
    const beats = Array.from({ length: Math.ceil((seconds * bpm) / 60) }, (_, n) => (60 * n) / bpm);
    const raw = { beats, bpm, downbeats: beats.filter((_, n) => n % 4 === firstBar), tempoCandidates: [{ bpm, weight: 1 }] };
    return [id(file), { raw, key, tags, chords, ms: 0 } as unknown as CachedAnalysis];
  }),
);

/** what the decks hold when the app opens, A then B: 99.1% and Who's That share a tempo and a key */
export const openingTracks = ["album:02", "album:03"] as const;

export function albumEntries(now: number): TrackEntry[] {
  return album.songs.map((s, i) => ({
    id: id(s.file),
    title: s.title,
    artist: s.artist,
    // newest first is the library's own order, and the album comes before the other demo tracks
    added: now + (album.songs.length - i) * 1000,
    url: `album/${s.file}`,
    crates: ["album"],
    duration: seconds,
    credit: { source: "THE BEST HIPHOP ALBUM", license: "THE BEST HIPHOP ALBUM, first 60 seconds. Not covered by the MIT license of this app." },
  }));
}

/** the shipped analysis, while the analyzers in Settings are the ones that made it; with others chosen the song is analysed like any track */
export function albumAnalysis(trackId: string, variant: string): CachedAnalysis | undefined {
  return variant === album.variant ? analyses.get(trackId) : undefined;
}
