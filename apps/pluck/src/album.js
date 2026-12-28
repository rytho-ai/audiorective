import album from "../../dj-booth/src/state/album.json";
const files = import.meta.glob("../../dj-booth/public/album/{0[1-9],10}.flac", { query: "?url", import: "default", eager: true });
export const tracks = album.songs
  .slice(0, 10)
  .map(({ title, artist, file }) => ({ title, artist, file: files["../../dj-booth/public/album/" + file] }));
