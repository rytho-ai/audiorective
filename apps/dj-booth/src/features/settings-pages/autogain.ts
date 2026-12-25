// Auto gain (Settings -> Mixer): when a track loads on a deck, measure its integrated loudness with `measureLoudness` (in a Worker)
// and set that deck's TRIM so the track plays at TARGET_LUFS. TRIM spans -12..+12 dB, so a very quiet or loud track is brought as
// close as that allows. A trim the user moved afterwards is theirs: turning auto gain off only undoes a trim it set itself.
import type { App } from "../../core/app";
import type { DeckCtl } from "../../state/deckctl";
import type { LoudnessReply, LoudnessRequest } from "./loudness.worker";

export const TARGET_LUFS = -14;
export const TRIM_RANGE_DB = 12;

export interface AutoGainEntry {
  deck: string;
  trackId: string;
  lufs: number | null;
  /** the trim auto gain set, dB; null when it did not (off, silent track, measurement failed) */
  appliedDb: number | null;
  /** the measured value as a short line for the log: "ok", or why not */
  note: string;
}

type Log = Record<string, AutoGainEntry>;
/** the TRIM of `c` belongs to the track on it: auto gain has measured that track, or is not running at all */
export function levelSettled(app: App, c: DeckCtl): boolean {
  const log = (app as unknown as { autoGainLog?: Log }).autoGainLog;
  return !log || log[c.id]?.trackId === c.track.value?.id;
}

export function installAutoGain(app: App): () => void {
  const worker = new Worker(new URL("./loudness.worker.ts", import.meta.url), { type: "module" });
  let nextId = 1;
  const waiting = new Map<number, (r: LoudnessReply) => void>();
  worker.onmessage = (e: MessageEvent<LoudnessReply>) => {
    waiting.get(e.data.id)?.(e.data);
    waiting.delete(e.data.id);
  };
  const lufsCache = new Map<string, number | null>();
  const measured = new Map<DeckCtl, AudioBuffer>();
  const applied = new Map<DeckCtl, number>();
  /** last result per deck, readable from outside (checks, MCP state) */
  const last: Log = {};
  (app as unknown as { autoGainLog: typeof last }).autoGainLog = last;

  const measure = (b: AudioBuffer): Promise<LoudnessReply> =>
    new Promise((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      // copies: the buffer stays usable by the deck, the copies move to the worker
      const channels = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice());
      worker.postMessage(
        { id, channels, sampleRate: b.sampleRate } satisfies LoudnessRequest,
        channels.map((c) => c.buffer),
      );
    });

  const trimOf = (c: DeckCtl) => c.strip.params.trimDb;
  const release = (c: DeckCtl) => {
    const was = applied.get(c);
    if (was !== undefined && Math.abs(trimOf(c).value - was) < 1e-6) trimOf(c).value = 0;
    applied.delete(c);
  };

  async function run(c: DeckCtl) {
    const entry = c.track.value;
    const buffer = c.deck.buffer;
    if (!entry || !buffer) return;
    if (!app.settings.autoGain.value) {
      release(c);
      last[c.id] = { deck: c.id, trackId: entry.id, lufs: null, appliedDb: null, note: "auto gain is off" };
      return;
    }
    let lufs = lufsCache.get(entry.id);
    if (lufs === undefined) {
      const r = await measure(buffer);
      if (c.deck.buffer !== buffer) return; // another track arrived while measuring
      if ("error" in r) {
        release(c);
        last[c.id] = { deck: c.id, trackId: entry.id, lufs: null, appliedDb: null, note: `measure failed: ${r.error}` };
        return;
      }
      lufs = r.lufs;
      lufsCache.set(entry.id, lufs);
    }
    if (!app.settings.autoGain.value) return; // switched off while measuring
    release(c);
    if (lufs === null) {
      last[c.id] = { deck: c.id, trackId: entry.id, lufs, appliedDb: null, note: "silent: no loudness to match" };
      return;
    }
    const db = Math.max(-TRIM_RANGE_DB, Math.min(TRIM_RANGE_DB, TARGET_LUFS - lufs));
    trimOf(c).value = db;
    applied.set(c, db);
    last[c.id] = { deck: c.id, trackId: entry.id, lufs, appliedDb: db, note: "ok" };
  }

  const stops: (() => void)[] = [];
  for (const c of app.decks) {
    // `revision` bumps once the deck holds the new audio; the buffer identity says whether this is a new track
    stops.push(
      c.revision.subscribe(
        () => {
          const b = c.deck.buffer;
          if (!b) {
            measured.delete(c);
            return;
          }
          if (measured.get(c) === b) return;
          measured.set(c, b);
          void run(c);
        },
        { immediate: false },
      ),
    );
  }
  stops.push(
    app.settings.autoGain.subscribe(
      () => {
        for (const c of app.decks) if (c.deck.buffer) void run(c);
      },
      { immediate: false },
    ),
  );
  return () => {
    stops.forEach((s) => s());
    worker.terminate();
  };
}
