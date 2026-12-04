// state/history.ts: the tracks played in the set. A track counts as played once it has been on air (its deck playing, channel fader
// and crossfader letting it through) for PLAYED_AFTER seconds of one load; a track only cued in the headphones does not count.
// The list is kept in localStorage (small: a few hundred rows), so a reload in the middle of a set keeps it. "The set" is the last
// SET_WINDOW hours: the History crate and the played mark in the library read that window.
import { cell } from "@audiorective/core";

export const PLAYED_AFTER = 30;
const SET_WINDOW_MS = 12 * 3600 * 1000;
const KEY = "dj-booth.history";
const MAX_ROWS = 500;

export interface PlayedRow {
  trackId: string;
  title: string;
  artist: string;
  deck: "A" | "B";
  /** epoch ms when it went on air (when the PLAYED_AFTER seconds began) */
  at: number;
  /** grid BPM at original speed, when known */
  bpm: number | null;
}

export class PlayHistory {
  readonly rows = cell<PlayedRow[]>(load());

  add(row: PlayedRow) {
    this.rows.value = [...this.rows.value, row].slice(-MAX_ROWS);
    save(this.rows.value);
  }
  clear() {
    this.rows.value = [];
    save([]);
  }
  /** rows of the current set (the last 12 hours), oldest first */
  set(now = Date.now()): PlayedRow[] {
    return this.rows.value.filter((r) => now - r.at < SET_WINDOW_MS);
  }
  /** track id -> when it was last played in the set */
  playedInSet(now = Date.now()): Map<string, number> {
    return new Map(this.set(now).map((r) => [r.trackId, r.at]));
  }
  /** "21:04  Artist - Title" lines of the set, for pasting a tracklist */
  tracklist(now = Date.now()): string {
    return this.set(now)
      .map((r) => {
        const d = new Date(r.at);
        const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        return `${hm}  ${r.artist ? `${r.artist} - ` : ""}${r.title}`;
      })
      .join("\n");
  }
}

function load(): PlayedRow[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as PlayedRow[]).filter((r) => r && typeof r.trackId === "string" && typeof r.at === "number") : [];
  } catch {
    return [];
  }
}
function save(rows: PlayedRow[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(rows));
  } catch {
    /* storage full or blocked: the list still works for this page */
  }
}
