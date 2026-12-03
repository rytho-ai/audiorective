// features/library/credits.ts: where each demo track came from. public/tracks/CREDITS.md (local, not committed) is a Markdown table with one
// row per file and its source URL; the library shows that link and the licence next to the track. Without the file the tracks still
// load, they just lack the link.
const URL_RE = /https:\/\/www\.youtube\.com\/watch\?v=[\w-]+/;

/** file name (e.g. "BqFrF-zBlng.mp3") -> source URL */
export async function loadCredits(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const res = await fetch("tracks/CREDITS.md");
    if (!res.ok) return out;
    const text = await res.text();
    for (const line of text.split("\n")) {
      const m = /^\|\s*([^|\s]+\.mp3)\s*\|/.exec(line);
      const url = URL_RE.exec(line)?.[0];
      if (m && url) out.set(m[1]!, url);
    }
  } catch {
    /* offline or no demo folder */
  }
  return out;
}
