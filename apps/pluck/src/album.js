import album from "../../dj-booth/src/state/album.json";
const files = import.meta.glob("../../dj-booth/public/album/*.flac", { query: "?url", import: "default", eager: true });

// Seconds into each DJ Booth excerpt, just before a vocal phrase.
const vocalCues = {
  "01.flac": 28,
  "02.flac": 22.25,
  "03.flac": 13.1,
  "04.flac": 12.5,
  "05.flac": 23.5,
  "06.flac": 4.75,
  "07.flac": 56.55,
  "08.flac": 14.75,
  "09.flac": 10.3,
  "10.flac": 14.55,
  "11.flac": 11.15,
};

export const tracks = album.songs.map(({ title, artist, file }) => ({
  title,
  artist,
  cue: vocalCues[file],
  file: files["../../dj-booth/public/album/" + file],
}));
