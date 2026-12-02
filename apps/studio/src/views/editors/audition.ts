import type { App } from "../../app";

/**
 * Note audition for the editors: a note is a live note of the track (`workspace.playNote`), so it sounds on whatever the
 * track plays and passes the track's strip (inserts, pan, sends, mute, solo) and its saved sampler's choke group.
 */
type Live = ReturnType<App["ws"]["playNote"]>;

/** Start a live note on `trackId`; null when the track cannot sound one (no instrument, not a MIDI track). */
export function playLive(app: App, trackId: string, pitch: number, velocity = 0.8): Live | null {
  if (app.ctx.state !== "running") void app.ctx.resume();
  try {
    return app.ws.playNote(trackId, { pitch, velocity });
  } catch {
    return null;
  }
}

/** Sound `pitch` on the track for `seconds` (a gate for pitched sounds; drum hits ignore it). */
export function auditionNote(app: App, trackId: string, pitch: number, velocity = 0.8, seconds = 0.35): void {
  playLive(app, trackId, pitch, velocity)?.noteOff(app.ctx.currentTime + seconds);
}

/** Start a held note (key press); returns the release function. */
export function holdNote(app: App, trackId: string, pitch: number, velocity = 0.8): () => void {
  const note = playLive(app, trackId, pitch, velocity);
  return () => note?.noteOff();
}
