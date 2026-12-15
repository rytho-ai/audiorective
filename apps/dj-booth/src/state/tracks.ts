// state/tracks.ts: what a library row is, how its audio is fetched, and the demo seed. The library feature (features/library, P1c) owns
// persistence and import; it replaces `App.importer` and fills `App.library` from its store. A track's audio lives in `url` (a served
// file) or `file` (a File the user dropped or picked); the bytes are decoded only when a deck loads it.
export interface TrackEntry {
  id: string;
  title: string;
  artist: string;
  /** epoch ms when it joined the library */
  added: number;
  /** seconds, known after a decode (or from a header probe) */
  duration?: number;
  url?: string;
  file?: File;
  /** shown with the demo credits */
  credit?: { source: string; license: string };
  /** crate ids this track belongs to; "demo" and "test" are built in */
  crates: string[];
  /** saved per-track state the library restores on load (grid fix, hot cues); filled by P1c */
  fix?: { scale?: 1 | 2 | 0.5; nudge?: number; barOffset?: number | null };
  hotcues?: (number | null)[];
  /** the bpm the decoded file's tag or the test set claims; for comparing with the analysis, never shown as the grid */
  truthBpm?: number | null;
}

export async function decodeTrack(ctx: BaseAudioContext, e: TrackEntry): Promise<AudioBuffer> {
  let bytes: ArrayBuffer;
  if (e.file) bytes = await e.file.arrayBuffer();
  else if (e.url) {
    const res = await fetch(e.url);
    if (!res.ok) throw new Error(`could not fetch ${e.url} (${res.status})`);
    bytes = await res.arrayBuffer();
  } else throw new Error("this track has no audio source");
  try {
    return await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error(`"${e.title}" could not be decoded as audio`);
  }
}

interface DemoIndexRow {
  file: string;
  title: string;
  truthBpm: number | null;
}

/**
 * The demo library: the five Creative Commons tracks (public/tracks/index.json rows whose title reads "Artist - Title") and the
 * GiantSteps previews, which are test data and sit in their own "test" crate. Nothing is stored: the list is rebuilt on every start.
 */
/**
 * The one track that ships with the app (public/demo/): a mix of the stems the audiorective site already uses, so a fresh visit has
 * something to play before any file is added. It is always first in the library and is loaded on deck A at the first start.
 */
export const BUILTIN_TRACK: TrackEntry = {
  id: "builtin:stems-groove",
  title: "Stems Groove",
  artist: "audiorective",
  added: 0,
  url: "demo/stems-groove.mp3",
  crates: [], // not one of the Creative Commons demo tracks: it lists under All tracks only
  truthBpm: null,
  credit: { source: "the audiorective site's demo stems", license: "bundled with the repository" },
};

export async function loadDemoTracks(): Promise<TrackEntry[]> {
  let rows: DemoIndexRow[] = [];
  try {
    const res = await fetch("tracks/index.json");
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) rows = (await res.json()) as DemoIndexRow[];
  } catch {
    /* no demo folder: an empty library, which the UI handles */
  }
  const day = 86_400_000;
  const now = Date.now();
  return [
    { ...BUILTIN_TRACK, added: now },
    ...rows.map((r, i) => {
      const cc = r.title.includes(" - ");
      const [artist, title] = cc ? r.title.split(" - ", 2) : ["GiantSteps preview", r.title];
      return {
        id: `demo:${r.file}`,
        title: title!,
        artist: artist!,
        added: now - (cc ? 0 : day) - i * 1000,
        url: `tracks/${r.file}`,
        crates: cc ? ["demo"] : ["test"],
        truthBpm: r.truthBpm,
        credit: cc ? { source: "tracks/CREDITS.md", license: "Creative Commons Attribution" } : { source: "GiantSteps", license: "test data" },
      } satisfies TrackEntry;
    }),
  ];
}
