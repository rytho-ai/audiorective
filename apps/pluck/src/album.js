import album from "../../dj-booth/src/state/album.json";
const files = import.meta.glob("../../dj-booth/public/album/*.flac", { query: "?url", import: "default", eager: true });
export const tracks = album.songs.map(({ title, artist, file }) => ({ title, artist, file: files["../../dj-booth/public/album/" + file] }));
